import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  PaymentMethod,
  PaymentStatus,
  ProofVerificationStatus,
  RefundStatus,
} from '@criceco/shared';
import { signWebhookPayload } from '../../../domain/policies/webhook-hmac.policy';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { decryptWebhookSecret } from '../../../infrastructure/security/webhook-secret-crypto';
import { MailerPort } from '../../ports/mailer.port';
import { PORT_TOKENS } from '../../ports/tokens';

const MAX_OUTBOX_ATTEMPTS = 5;

@Injectable()
export class InternalJobsUseCase {
  private readonly logger = new Logger(InternalJobsUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(PORT_TOKENS.MAILER) private readonly mailer: MailerPort,
  ) {}

  private getWebhookEncryptionKey(): string {
    return (
      this.config.get<string>('WEBHOOK_ENCRYPTION_KEY') ??
      this.config.get<string>('INTERNAL_JOB_SECRET') ??
      'dev-webhook-enc-key'
    );
  }

  /**
   * Releases expired 30-min slot holds and rejects overdue unreviewed owner approvals.
   * Uses atomic conditional transitions (WHERE id = ? AND status = ?) so concurrent
   * payment submissions or owner approvals can never be overwritten.
   */
  async expireStaleBookings() {
    const now = new Date();
    let expiredHoldsCount = 0;
    let timedOutApprovalsCount = 0;

    const candidateHolds = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.HELD,
        holdExpiresAt: { lt: now },
      },
      include: {
        paymentProofs: {
          where: { verificationStatus: ProofVerificationStatus.PENDING },
        },
      },
    });

    for (const b of candidateHolds) {
      const transitioned = await this.prisma.$transaction(async (tx) => {
        const res = await tx.booking.updateMany({
          where: {
            id: b.id,
            status: BookingStatus.HELD,
            holdExpiresAt: { lt: now },
          },
          data: { status: BookingStatus.EXPIRED, holdExpiresAt: null },
        });
        if (res.count === 0) return false;

        // Release any pending proofs from partial 2-club payments and track refunds
        if (b.paymentProofs.length > 0) {
          await tx.bookingPaymentProof.updateMany({
            where: { bookingId: b.id, verificationStatus: ProofVerificationStatus.PENDING },
            data: {
              verificationStatus: ProofVerificationStatus.VOIDED,
              notes: 'Hold expired before all required payments were submitted.',
            },
          });

          for (const proof of b.paymentProofs) {
            if (
              proof.claimedAmountPkr > 0 &&
              proof.paymentMethod !== PaymentMethod.CASH_AT_GROUND
            ) {
              await tx.bookingRefund.create({
                data: {
                  bookingId: b.id,
                  proofId: proof.id,
                  payerRef: proof.payerRef,
                  payerClubName: proof.payerClubName,
                  amountPkr: proof.claimedAmountPkr,
                  cancellationFeePkr: 0,
                  netRefundPkr: proof.claimedAmountPkr,
                  status: RefundStatus.PENDING,
                  reason: 'Hold expired before all required club payments were submitted.',
                },
              });
            }
          }
        }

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
        return true;
      });
      if (transitioned) expiredHoldsCount++;
    }

    const candidateApprovals = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.PENDING_OWNER_APPROVAL,
        approvalDeadline: { lt: now },
      },
      include: {
        paymentProofs: {
          where: {
            verificationStatus: {
              in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
            },
          },
        },
      },
    });

    for (const b of candidateApprovals) {
      const transitioned = await this.prisma.$transaction(async (tx) => {
        const res = await tx.booking.updateMany({
          where: {
            id: b.id,
            status: BookingStatus.PENDING_OWNER_APPROVAL,
            approvalDeadline: { lt: now },
          },
          data: {
            status: BookingStatus.REJECTED,
            paymentStatus: PaymentStatus.REJECTED,
            rejectionReason: 'Owner verification window expired automatically.',
            approvalDeadline: null,
          },
        });
        if (res.count === 0) return false;

        // Free up Transaction IDs on pending proofs so payers are not locked out on re-booking
        await tx.bookingPaymentProof.updateMany({
          where: { bookingId: b.id, verificationStatus: ProofVerificationStatus.PENDING },
          data: {
            verificationStatus: ProofVerificationStatus.VOIDED,
            notes: 'Owner verification window expired automatically.',
          },
        });

        for (const proof of b.paymentProofs) {
          if (
            proof.claimedAmountPkr > 0 &&
            proof.paymentMethod !== PaymentMethod.CASH_AT_GROUND
          ) {
            await tx.bookingRefund.create({
              data: {
                bookingId: b.id,
                proofId: proof.id,
                payerRef: proof.payerRef,
                payerClubName: proof.payerClubName,
                amountPkr: proof.claimedAmountPkr,
                cancellationFeePkr: 0,
                netRefundPkr: proof.claimedAmountPkr,
                status: RefundStatus.PENDING,
                reason: 'Owner verification window expired automatically.',
              },
            });
          }
        }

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
        return true;
      });
      if (transitioned) timedOutApprovalsCount++;
    }

    // Opportunistic cleanup of expired idempotency keys
    await this.prisma.idempotencyKey
      .deleteMany({ where: { expiresAt: { lt: now } } })
      .catch(() => undefined);

    return {
      expiredHoldsCount,
      timedOutApprovalsCount,
      executedAt: now.toISOString(),
    };
  }

  /**
   * Atomically claims pending outbox rows using PostgreSQL FOR UPDATE SKIP LOCKED
   * so overlapping ticks or horizontal ECS replicas never dispatch duplicate webhooks.
   */
  async dispatchOutbox(limit = 25) {
    const claimedIds = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM outbox_events
        WHERE status = 'pending'
          AND next_retry_at <= NOW()
          AND (locked_until IS NULL OR locked_until < NOW())
        ORDER BY created_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `;
      if (rows.length === 0) return [] as string[];
      const ids = rows.map((r) => r.id);
      await tx.outboxEvent.updateMany({
        where: { id: { in: ids } },
        data: { lockedUntil: new Date(Date.now() + 60_000) },
      });
      return ids;
    });

    if (claimedIds.length === 0) {
      return { processed: 0, delivered: 0, failed: 0 };
    }

    const events = await this.prisma.outboxEvent.findMany({
      where: { id: { in: claimedIds } },
      include: { apiClient: true },
      orderBy: { createdAt: 'asc' },
    });

    const encKey = this.getWebhookEncryptionKey();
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
          const webhookSecret = decryptWebhookSecret(evt.apiClient?.webhookSecretEnc, encKey);
          if (!webhookUrl) {
            await this.prisma.outboxEvent.update({
              where: { id: evt.id },
              data: {
                status: 'delivered',
                deliveredAt: new Date(),
                lockedUntil: null,
                lastError: 'No webhookUrl configured',
              },
            });
            delivered++;
            continue;
          }

          if (!webhookSecret) {
            throw new Error(
              'Refusing to send unsigned webhook: partner client has no signing secret configured.',
            );
          }

          const rawBody = JSON.stringify(evt.payloadJson);
          const timestampSec = Math.floor(Date.now() / 1000);
          const signature = signWebhookPayload(webhookSecret, timestampSec, rawBody);

          const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CricEco-Event': evt.eventType,
              'X-CricEco-Delivery-Id': evt.id,
              'X-CricEco-Timestamp': String(timestampSec),
              'X-CricEco-Signature': signature,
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
            lockedUntil: null,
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
            lockedUntil: null,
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
