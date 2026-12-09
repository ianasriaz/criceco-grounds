import { Inject, Injectable } from '@nestjs/common';
import {
  ApplicationStatus,
  BookingStatus,
  CommissionSettlementStatus,
  GroundStatus,
  OwnerStatus,
} from '@criceco/shared';
import {
  EntityNotFoundError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { AuthProviderPort } from '../../ports/auth.port';
import { MailerPort } from '../../ports/mailer.port';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';

@Injectable()
export class AdminUseCase {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.AUTH_PROVIDER) private readonly authProvider: AuthProviderPort,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
    @Inject(PORT_TOKENS.MAILER) private readonly mailer: MailerPort,
  ) {}

  async getOverview() {
    const now = new Date();
    const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    const [
      pendingApplications,
      verifiedOwners,
      activeGrounds,
      draftGrounds,
      suspendedGrounds,
      distinctActiveCities,
      confirmedBookingsCount,
      monthlyCommissionAgg,
      unbilledCommissionAgg,
    ] = await Promise.all([
      this.prisma.groundOwnerApplication.count({ where: { status: ApplicationStatus.PENDING } }),
      this.prisma.groundOwner.count({ where: { status: OwnerStatus.ACTIVE } }),
      this.prisma.ground.count({ where: { status: GroundStatus.ACTIVE } }),
      this.prisma.ground.count({ where: { status: GroundStatus.DRAFT } }),
      this.prisma.ground.count({ where: { status: GroundStatus.SUSPENDED } }),
      this.prisma.ground.findMany({
        where: { status: GroundStatus.ACTIVE },
        select: { cityId: true },
        distinct: ['cityId'],
      }),
      this.prisma.booking.count({
        where: { status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] } },
      }),
      this.prisma.commissionLedger.aggregate({
        where: { statementMonth: currentMonth },
        _sum: { grossAmountPkr: true, commissionAmountPkr: true },
      }),
      this.prisma.commissionLedger.aggregate({
        where: { settlementStatus: CommissionSettlementStatus.UNBILLED },
        _sum: { commissionAmountPkr: true },
      }),
    ]);

    return {
      pendingApplications,
      verifiedOwners,
      activeGrounds,
      draftGrounds,
      suspendedGrounds,
      citiesCovered: distinctActiveCities.length,
      confirmedBookingsCount,
      statementMonth: currentMonth,
      monthlyGmvPkr: monthlyCommissionAgg._sum.grossAmountPkr ?? 0,
      monthlyCommissionPkr: monthlyCommissionAgg._sum.commissionAmountPkr ?? 0,
      unbilledCommissionPkr: unbilledCommissionAgg._sum.commissionAmountPkr ?? 0,
    };
  }

  async listApplications(status?: ApplicationStatus) {
    const rows = await this.prisma.groundOwnerApplication.findMany({
      where: status ? { status } : undefined,
      include: { city: true },
      orderBy: [{ createdAt: 'desc' }],
    });

    const items = await Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        trackingCode: row.trackingCode,
        applicantName: row.applicantName,
        email: row.email,
        phone: row.phone,
        cnicNumber: row.cnicNumber,
        groundName: row.groundName,
        city: {
          id: row.city.id,
          name: row.city.name,
          province: row.city.province,
        },
        address: row.address,
        documentS3Key: row.documentS3Key,
        documentPreviewUrl: row.documentS3Key
          ? await this.storage.getReadableUrl('private-docs', row.documentS3Key)
          : null,
        status: row.status,
        reviewNotes: row.reviewNotes,
        reviewedBySub: row.reviewedBySub,
        reviewedAt: row.reviewedAt,
        createdAt: row.createdAt,
      })),
    );

    return { items, count: items.length };
  }

  async approveApplication(applicationId: string, adminSub: string) {
    const app = await this.prisma.groundOwnerApplication.findUnique({
      where: { id: applicationId },
      include: { city: true },
    });
    if (!app) {
      throw new EntityNotFoundError('Application not found.');
    }
    if (app.status !== ApplicationStatus.PENDING) {
      throw new ValidationDomainError(`Application is already "${app.status}".`);
    }

    const provisioned = await this.authProvider.provisionGroundOwner({
      email: app.email,
      fullName: app.applicantName,
      phone: app.phone,
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedApp = await tx.groundOwnerApplication.update({
        where: { id: app.id },
        data: {
          status: ApplicationStatus.APPROVED,
          reviewedBySub: adminSub,
          reviewedAt: new Date(),
          reviewNotes: null,
        },
      });

      const owner = await tx.groundOwner.upsert({
        where: { email: app.email },
        update: {
          cognitoSub: provisioned.sub,
          fullName: app.applicantName,
          phone: app.phone,
          status: OwnerStatus.ACTIVE,
        },
        create: {
          cognitoSub: provisioned.sub,
          applicationId: app.id,
          fullName: app.applicantName,
          email: app.email,
          phone: app.phone,
          status: OwnerStatus.ACTIVE,
          paymentAccounts: [],
        },
      });

      return { updatedApp, owner };
    });

    const credentialLines = provisioned.temporaryPassword
      ? [
          `Portal Email: ${app.email}`,
          `Temporary Password: ${provisioned.temporaryPassword}`,
          'You will be asked to choose a permanent password on your first sign-in.',
        ]
      : [
          `Portal Email: ${app.email}`,
          'Sign in with your existing CricEco Ground Owner credentials.',
        ];

    await this.mailer
      .send({
        to: app.email,
        subject: `Welcome to CricEco Grounds - Application Approved (${app.trackingCode})`,
        text: [
          `Assalam-o-Alaikum ${app.applicantName},`,
          '',
          `Your application to list "${app.groundName}" (${app.city.name}) on CricEco Grounds has been approved!`,
          '',
          ...credentialLines,
          '',
          'Next steps after signing in:',
          '1. Add your JazzCash, EasyPaisa, Raast, or Bank IBAN payout details in Payment Settings.',
          '2. Create your cricket ground listing, upload venue photos, and set your weekly slots and pricing.',
          '',
          'Regards,',
          'CricEco Ground Operations',
        ].join('\n'),
      })
      .catch(() => {
        // Approval already persisted; email failure is logged by mailer adapter
      });

    return {
      application: {
        id: result.updatedApp.id,
        trackingCode: result.updatedApp.trackingCode,
        status: result.updatedApp.status,
        reviewedAt: result.updatedApp.reviewedAt,
      },
      owner: {
        id: result.owner.id,
        email: result.owner.email,
        fullName: result.owner.fullName,
        status: result.owner.status,
      },
      temporaryPassword: provisioned.temporaryPassword ?? null,
    };
  }

  async rejectApplication(applicationId: string, adminSub: string, reason: string) {
    const app = await this.prisma.groundOwnerApplication.findUnique({
      where: { id: applicationId },
    });
    if (!app) {
      throw new EntityNotFoundError('Application not found.');
    }
    if (app.status !== ApplicationStatus.PENDING) {
      throw new ValidationDomainError(`Application is already "${app.status}".`);
    }

    const updated = await this.prisma.groundOwnerApplication.update({
      where: { id: app.id },
      data: {
        status: ApplicationStatus.REJECTED,
        reviewNotes: reason.trim(),
        reviewedBySub: adminSub,
        reviewedAt: new Date(),
      },
    });

    await this.mailer
      .send({
        to: app.email,
        subject: `Update on Your CricEco Grounds Application (${app.trackingCode})`,
        text: [
          `Assalam-o-Alaikum ${app.applicantName},`,
          '',
          `We were unable to approve your application for "${app.groundName}" at this time.`,
          `Reason: ${updated.reviewNotes}`,
          '',
          'You may address the note above and submit a new application anytime.',
          '',
          'Regards,',
          'CricEco Ground Operations',
        ].join('\n'),
      })
      .catch(() => {
        // Non-blocking notification failure
      });

    return {
      id: updated.id,
      trackingCode: updated.trackingCode,
      status: updated.status,
      reviewNotes: updated.reviewNotes,
      reviewedAt: updated.reviewedAt,
    };
  }

  async listGrounds(status?: GroundStatus) {
    const rows = await this.prisma.ground.findMany({
      where: status ? { status } : undefined,
      include: {
        city: true,
        owner: { select: { id: true, fullName: true, email: true, phone: true } },
        photos: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1 },
        _count: { select: { slotTemplates: true, bookings: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    const items = await Promise.all(
      rows.map(async (g) => ({
        id: g.id,
        name: g.name,
        city: { id: g.city.id, name: g.city.name, province: g.city.province },
        area: g.area,
        pitchType: g.pitchType,
        paymentPolicy: g.paymentPolicy,
        advancePercent: g.advancePercent,
        defaultHourlyRatePkr: g.defaultHourlyRatePkr,
        status: g.status,
        owner: g.owner,
        coverPhotoUrl: g.photos[0]
          ? await this.storage.getReadableUrl('public-media', g.photos[0].s3Key)
          : null,
        slotTemplateCount: g._count.slotTemplates,
        bookingCount: g._count.bookings,
        createdAt: g.createdAt,
      })),
    );

    return { items, count: items.length };
  }

  async updateGroundStatus(groundId: string, status: GroundStatus) {
    const existing = await this.prisma.ground.findUnique({ where: { id: groundId } });
    if (!existing) {
      throw new EntityNotFoundError('Ground not found.');
    }

    const updated = await this.prisma.ground.update({
      where: { id: groundId },
      data: { status },
    });

    return {
      id: updated.id,
      name: updated.name,
      status: updated.status,
      updatedAt: updated.updatedAt,
    };
  }
}
