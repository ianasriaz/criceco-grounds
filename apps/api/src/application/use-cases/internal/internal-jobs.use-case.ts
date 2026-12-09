import { Inject, Injectable, Logger } from '@nestjs/common';
import { BookingStatus, PaymentStatus } from '@criceco/shared';
import { signWebhookPayload } from '../../../domain/policies/webhook-hmac.policy';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { MailerPort } from '../../ports/mailer.port';
import { PORT_TOKENS } from '../../ports/tokens';

const MAX_OUTBOX_ATTEMPTS = 5;

@Injectable()
export class InternalJobsUseCase {
  private readonly logger = new Logger(InternalJobsUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.MAILER) private readonly mailer: MailerPort,
  ) {}

  /**
   * Releases expired 30-min slot holds and rejects overdue unreviewed owner approvals.
   * Triggered every 1 minute by EventBridge Scheduler.
   */
  async expireStaleBookings() {
    const now = new Date();

    const expiredHolds = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.HELD,
        holdExpiresAt: { lt: now },
      },
      select: { id: true, bookingCode: true, apiClientId: true, externalRefId: true },
    });

    if (expiredHolds.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.booking.updateMany({
          where: { id: { in: expiredHolds.map((b) => b.id) } },
          data: { status: BookingStatus.EXPIRED, holdExpiresAt: null },
        });

        for (const b of expiredHolds) {
          if (b.apiClientId) {
            await tx.outboxEvent.create({
              data: {
                eventType: 'booking.expired',
                targetType: 'webhook',
                apiClientId: b.apiClientId,
                payloadJson: {
                  event: 'booking.expired',
                  bookingId: b.id,
                  bookingCode: b.bookingCode,
                  externalRefId: b.externalRefId,
                  status: BookingStatus.EXPIRED,
                  timestamp: now.toISOString(),
                },
              },
            });
          }
        }
      });
    }

    const overdueApprovals = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.PENDING_OWNER_APPROVAL,
        approvalDeadline: { lt: now },
      },
      select: { id: true, bookingCode: true, apiClientId: true, externalRefId: true },
    });

    if (overdueApprovals.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.booking.updateMany({
          where: { id: { in: overdueApprovals.map((b) => b.id) } },
          data: {
            status: BookingStatus.REJECTED,
            paymentStatus: PaymentStatus.REJECTED,
            rejectionReason: 'Owner verification window expired automatically.',
            approvalDeadline: null,
          },
        });

        for (const b of overdueApprovals) {
          if (b.apiClientId) {
            await tx.outboxEvent.create({
              data: {
                eventType: 'booking.rejected',
                targetType: 'webhook',
                apiClientId: b.apiClientId,
                payloadJson: {
                  event: 'booking.rejected',
                  bookingId: b.id,
                  bookingCode: b.bookingCode,
                  externalRefId: b.externalRefId,
                  status: BookingStatus.REJECTED,
                  rejectionReason: 'Owner verification window expired automatically.',
                  timestamp: now.toISOString(),
                },
              },
            });
          }
        }
      });
    }

    return {
      expiredHoldsCount: expiredHolds.length,
      timedOutApprovalsCount: overdueApprovals.length,
      executedAt: now.toISOString(),
    };
  }

  /**
   * Dispatches pending transactional emails and HMAC-SHA256 partner webhooks with backoff retries.
   */
  async dispatchOutbox(limit = 25) {
    const now = new Date();
    const events = await this.prisma.outboxEvent.findMany({
      where: {
        status: 'pending',
        nextRetryAt: { lte: now },
      },
      include: { apiClient: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    let delivered = 0;
    let failed = 0;

    for (const evt of events) {
      try {
        if (evt.targetType === 'email') {
          const payload = evt.payloadJson as {
            to: string;
            subject: string;
            text: string;
            html?: string;
          };
          await this.mailer.send(payload);
        } else if (evt.targetType === 'webhook') {
          const webhookUrl = evt.apiClient?.webhookUrl;
          const webhookSecret = evt.apiClient?.webhookSecretEnc;
          if (!webhookUrl) {
            // Partner has no webhook URL configured; mark delivered cleanly
            await this.prisma.outboxEvent.update({
              where: { id: evt.id },
              data: { status: 'delivered', deliveredAt: new Date(), lastError: 'No webhookUrl configured' },
            });
            delivered++;
            continue;
          }

          const rawBody = JSON.stringify(evt.payloadJson);
          const timestampSec = Math.floor(Date.now() / 1000);
          const signature = webhookSecret
            ? signWebhookPayload(webhookSecret, timestampSec, rawBody)
            : '';

          const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CricEco-Event': evt.eventType,
              'X-CricEco-Delivery-Id': evt.id,
              'X-CricEco-Timestamp': String(timestampSec),
              ...(signature ? { 'X-CricEco-Signature': signature } : {}),
            },
            body: rawBody,
            signal: AbortSignal.timeout(10_000),
          });

          if (!res.ok) {
            throw new Error(`Partner webhook responded HTTP ${res.status}`);
          }
        }

        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: {
            status: 'delivered',
            attempts: evt.attempts + 1,
            deliveredAt: new Date(),
            lastError: null,
          },
        });
        delivered++;
      } catch (err) {
        const nextAttempts = evt.attempts + 1;
        const exhausted = nextAttempts >= MAX_OUTBOX_ATTEMPTS;
        const backoffMinutes = Math.pow(2, nextAttempts);
        const errMessage = err instanceof Error ? err.message : String(err);

        this.logger.warn(`Outbox ${evt.id} attempt ${nextAttempts} failed: ${errMessage}`);

        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: {
            status: exhausted ? 'failed' : 'pending',
            attempts: nextAttempts,
            lastError: errMessage.slice(0, 500),
            nextRetryAt: new Date(Date.now() + backoffMinutes * 60_000),
          },
        });
        failed++;
      }
    }

    return { processed: events.length, delivered, failed };
  }
}
