import * as crypto from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiClientStatus,
  BookingCancelledBy,
  BookingStatus,
  CommissionSettlementStatus,
  CreateApiClientInput,
  CustomerSnapshot,
  ProofVerificationStatus,
  RefundStatus,
  RotateApiClientInput,
  UpdateApiClientInput,
} from '@criceco/shared';
import {
  EntityNotFoundError,
  InvalidStateTransitionError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { assertBookingTransition } from '../../../domain/policies/booking-state.policy';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { encryptWebhookSecret } from '../../../infrastructure/security/webhook-secret-crypto';
import { AuthenticatedPrincipal } from '../../ports/auth.port';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

@Injectable()
export class AdminOperationsUseCase {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
  ) {}

  private getWebhookEncryptionKey(): string {
    return (
      this.config.get<string>('WEBHOOK_ENCRYPTION_KEY') ??
      this.config.get<string>('INTERNAL_JOB_SECRET') ??
      'dev-webhook-enc-key'
    );
  }

  async listAllBookings(status?: BookingStatus) {
    const rows = await this.prisma.booking.findMany({
      where: status ? { status } : undefined,
      include: {
        ground: { include: { city: true, owner: { select: { fullName: true, email: true } } } },
        paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });

    const items = await Promise.all(
      rows.map(async (b) => ({
        id: b.id,
        bookingCode: b.bookingCode,
        source: b.source,
        externalRefId: b.externalRefId,
        status: b.status,
        paymentStatus: b.paymentStatus,
        slotDate: b.slotDate.toISOString().slice(0, 10),
        slotStart: b.slotStart,
        slotEnd: b.slotEnd,
        totalPricePkr: b.totalPricePkr,
        verifiedPaidPkr: b.verifiedPaidPkr,
        balanceDuePkr: b.balanceDuePkr,
        customer: b.customerSnapshot as unknown as CustomerSnapshot,
        ground: {
          id: b.ground.id,
          name: b.ground.name,
          cityName: b.ground.city.name,
          ownerName: b.ground.owner.fullName,
        },
        latestProof: b.paymentProofs[0]
          ? {
              paymentMethod: b.paymentProofs[0].paymentMethod,
              transactionId: b.paymentProofs[0].transactionId,
              verificationStatus: b.paymentProofs[0].verificationStatus,
              receiptPreviewUrl: b.paymentProofs[0].receiptS3Key
                ? await this.storage.getReadableUrl('private-docs', b.paymentProofs[0].receiptS3Key)
                : null,
            }
          : null,
        createdAt: b.createdAt,
      })),
    );

    return { items, count: items.length };
  }

  async listApiClients() {
    const rows = await this.prisma.apiClient.findMany({
      include: { _count: { select: { bookings: true, outboxEvents: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: rows.map((c) => ({
        id: c.id,
        name: c.name,
        clientId: c.clientId,
        webhookUrl: c.webhookUrl,
        hasWebhookSecret: Boolean(c.webhookSecretEnc),
        status: c.status,
        bookingsCount: c._count.bookings,
        webhookEventsCount: c._count.outboxEvents,
        createdAt: c.createdAt,
        revokedAt: c.revokedAt,
      })),
      count: rows.length,
    };
  }

  async createApiClient(input: CreateApiClientInput) {
    const existing = await this.prisma.apiClient.findUnique({
      where: { clientId: input.clientId },
    });
    if (existing) {
      throw new ValidationDomainError(`Partner clientId "${input.clientId}" already exists.`);
    }

    const rawApiKey = `ce_live_${crypto.randomBytes(24).toString('hex')}`;
    const rawWebhookSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;

    const created = await this.prisma.apiClient.create({
      data: {
        name: input.name.trim(),
        clientId: input.clientId.trim(),
        apiKeyHash: hashApiKey(rawApiKey),
        webhookUrl: input.webhookUrl?.trim() || null,
        webhookSecretEnc: encryptWebhookSecret(rawWebhookSecret, this.getWebhookEncryptionKey()),
        status: ApiClientStatus.ACTIVE,
      },
    });

    // One-time reveal of rawApiKey & webhookSecret; API key is stored only as SHA-256 hash
    return {
      id: created.id,
      name: created.name,
      clientId: created.clientId,
      webhookUrl: created.webhookUrl,
      status: created.status,
      apiKey: rawApiKey,
      webhookSecret: rawWebhookSecret,
      createdAt: created.createdAt,
    };
  }

  async updateApiClient(id: string, input: UpdateApiClientInput) {
    const existing = await this.prisma.apiClient.findUnique({ where: { id } });
    if (!existing) throw new EntityNotFoundError('Partner API client not found.');

    const updated = await this.prisma.apiClient.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.webhookUrl !== undefined ? { webhookUrl: input.webhookUrl } : {}),
        ...(input.status !== undefined
          ? {
              status: input.status,
              revokedAt: input.status === ApiClientStatus.REVOKED ? new Date() : null,
            }
          : {}),
      },
    });

    return {
      id: updated.id,
      name: updated.name,
      clientId: updated.clientId,
      webhookUrl: updated.webhookUrl,
      status: updated.status,
      revokedAt: updated.revokedAt,
    };
  }

  async rotateApiClientCredentials(id: string, input: RotateApiClientInput) {
    const existing = await this.prisma.apiClient.findUnique({ where: { id } });
    if (!existing) throw new EntityNotFoundError('Partner API client not found.');

    const nextApiKey = input.rotateApiKey
      ? `ce_live_${crypto.randomBytes(24).toString('hex')}`
      : undefined;
    const nextWebhookSecret = input.rotateWebhookSecret
      ? `whsec_${crypto.randomBytes(24).toString('hex')}`
      : undefined;
    const encKey = this.getWebhookEncryptionKey();

    const updated = await this.prisma.apiClient.update({
      where: { id },
      data: {
        ...(nextApiKey
          ? {
              apiKeyHash: hashApiKey(nextApiKey),
              previousApiKeyHash: input.revokePreviousImmediately ? null : existing.apiKeyHash,
              keyRotatedAt: new Date(),
            }
          : {}),
        ...(nextWebhookSecret
          ? {
              webhookSecretEnc: encryptWebhookSecret(nextWebhookSecret, encKey),
              previousWebhookSecretEnc: input.revokePreviousImmediately
                ? null
                : existing.webhookSecretEnc,
            }
          : {}),
      },
    });

    return {
      id: updated.id,
      clientId: updated.clientId,
      name: updated.name,
      apiKey: nextApiKey ?? null,
      webhookSecret: nextWebhookSecret ?? null,
      previousKeyGraceHours: input.revokePreviousImmediately ? 0 : 24,
      keyRotatedAt: updated.keyRotatedAt,
    };
  }

  async cancelBookingAsAdmin(
    principal: AuthenticatedPrincipal,
    bookingId: string,
    reason: string,
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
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
    if (!booking) throw new EntityNotFoundError('Booking not found.');

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CANCELLED);

    const now = new Date();
    const actor = { name: principal.fullName ?? principal.email, role: 'platform_admin' };

    const updated = await this.prisma.$transaction(async (tx) => {
      const atomic = await tx.booking.updateMany({
        where: { id: booking.id, status: booking.status },
        data: {
          status: BookingStatus.CANCELLED,
          cancellationReason: reason.trim(),
          cancelledBy: BookingCancelledBy.ADMIN,
          cancelledByActorJson: actor,
          cancelledAt: now,
          holdExpiresAt: null,
          approvalDeadline: null,
        },
      });
      if (atomic.count === 0) {
        throw new InvalidStateTransitionError(booking.status, BookingStatus.CANCELLED);
      }

      // Void pending proofs so genuine Transaction IDs are freed immediately
      await tx.bookingPaymentProof.updateMany({
        where: { bookingId: booking.id, verificationStatus: ProofVerificationStatus.PENDING },
        data: { verificationStatus: ProofVerificationStatus.VOIDED, notes: `Admin cancelled: ${reason.trim()}` },
      });

      // Void commission ledger if confirmed booking was cancelled
      await tx.commissionLedger.updateMany({
        where: { bookingId: booking.id, settlementStatus: { not: CommissionSettlementStatus.PAID } },
        data: { settlementStatus: CommissionSettlementStatus.VOIDED },
      });

      // Create pending refund entries for any proof where money was submitted/verified (0 cancellation fee on admin cancel)
      for (const proof of booking.paymentProofs) {
        if (proof.claimedAmountPkr > 0 && proof.paymentMethod !== 'cash_at_ground') {
          await tx.bookingRefund.create({
            data: {
              bookingId: booking.id,
              proofId: proof.id,
              payerRef: proof.payerRef,
              payerClubName: proof.payerClubName,
              amountPkr: proof.claimedAmountPkr,
              cancellationFeePkr: 0,
              netRefundPkr: proof.claimedAmountPkr,
              status: RefundStatus.PENDING,
              reason: `Admin cancelled booking: ${reason.trim()}`,
            },
          });
        }
      }

      if (booking.apiClientId) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.cancelled',
            targetType: 'webhook',
            apiClientId: booking.apiClientId,
            payloadJson: {
              event: 'booking.cancelled',
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              externalRefId: booking.externalRefId,
              status: BookingStatus.CANCELLED,
              cancelledBy: BookingCancelledBy.ADMIN,
              cancelledByActor: actor,
              cancellationReason: reason.trim(),
              cancelledAt: now.toISOString(),
              timestamp: now.toISOString(),
            },
          },
        });
      }

      return tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      cancelledBy: updated.cancelledBy,
      cancelledByActor: actor,
      cancellationReason: updated.cancellationReason,
      cancelledAt: updated.cancelledAt,
    };
  }

  async listCommissions(month?: string, status?: CommissionSettlementStatus) {
    const rows = await this.prisma.commissionLedger.findMany({
      where: {
        ...(month ? { statementMonth: month } : {}),
        ...(status ? { settlementStatus: status } : {}),
      },
      include: {
        owner: { select: { id: true, fullName: true, email: true, phone: true } },
        booking: {
          select: {
            bookingCode: true,
            slotDate: true,
            source: true,
            ground: { select: { name: true } },
          },
        },
      },
      orderBy: [{ statementMonth: 'desc' }, { createdAt: 'desc' }],
    });

    const totalCommissionPkr = rows.reduce((sum, r) => sum + r.commissionAmountPkr, 0);
    const totalGrossPkr = rows.reduce((sum, r) => sum + r.grossAmountPkr, 0);

    return {
      summary: {
        totalEntries: rows.length,
        totalGrossPkr,
        totalCommissionPkr,
      },
      items: rows.map((r) => ({
        id: r.id,
        statementMonth: r.statementMonth,
        settlementStatus: r.settlementStatus,
        grossAmountPkr: r.grossAmountPkr,
        commissionRateBps: r.commissionRateBps,
        commissionAmountPkr: r.commissionAmountPkr,
        paidAt: r.paidAt,
        owner: r.owner,
        bookingCode: r.booking.bookingCode,
        groundName: r.booking.ground.name,
        slotDate: r.booking.slotDate.toISOString().slice(0, 10),
        source: r.booking.source,
      })),
    };
  }

  async updateCommissionStatus(id: string, settlementStatus: CommissionSettlementStatus) {
    const existing = await this.prisma.commissionLedger.findUnique({ where: { id } });
    if (!existing) throw new EntityNotFoundError('Commission ledger entry not found.');

    const updated = await this.prisma.commissionLedger.update({
      where: { id },
      data: {
        settlementStatus,
        paidAt: settlementStatus === CommissionSettlementStatus.PAID ? new Date() : null,
      },
    });

    return {
      id: updated.id,
      settlementStatus: updated.settlementStatus,
      paidAt: updated.paidAt,
    };
  }
}
