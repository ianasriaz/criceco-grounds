import { Inject, Injectable } from '@nestjs/common';
import { ApplicationStatus, CreateGroundApplicationInput } from '@criceco/shared';
import {
  EntityNotFoundError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { generateApplicationTrackingCode } from '../../../domain/value-objects/tracking-code.vo';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { MailerPort } from '../../ports/mailer.port';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';

@Injectable()
export class OnboardingUseCase {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
    @Inject(PORT_TOKENS.MAILER) private readonly mailer: MailerPort,
  ) {}

  async presignDocumentUpload(contentType: string) {
    return this.storage.createPresignedUpload({
      bucket: 'private-docs',
      folder: 'applications/kyc',
      contentType,
      maxBytes: 10 * 1024 * 1024,
    });
  }

  async submitApplication(input: CreateGroundApplicationInput) {
    const email = input.email.trim().toLowerCase();

    const city = await this.prisma.city.findUnique({ where: { id: input.cityId } });
    if (!city) {
      throw new ValidationDomainError('Selected city does not exist.');
    }

    const existingPending = await this.prisma.groundOwnerApplication.findFirst({
      where: { email, status: ApplicationStatus.PENDING },
    });
    if (existingPending) {
      throw new ValidationDomainError(
        `An application for ${email} is already pending review (Tracking Code: ${existingPending.trackingCode}).`,
      );
    }

    const trackingCode = generateApplicationTrackingCode();
    const created = await this.prisma.groundOwnerApplication.create({
      data: {
        trackingCode,
        applicantName: input.applicantName.trim(),
        email,
        phone: input.phone.trim(),
        cnicNumber: input.cnicNumber.trim(),
        groundName: input.groundName.trim(),
        cityId: city.id,
        address: input.address.trim(),
        documentS3Key: input.documentS3Key ?? null,
        status: ApplicationStatus.PENDING,
      },
      include: { city: true },
    });

    await this.mailer
      .send({
        to: email,
        subject: `CricEco Grounds Application Received (${trackingCode})`,
        text: [
          `Assalam-o-Alaikum ${created.applicantName},`,
          '',
          `Thank you for applying to list "${created.groundName}" (${created.city.name}) on CricEco Grounds.`,
          `Your application tracking code is: ${trackingCode}`,
          '',
          'Our verification team will review your submitted documents and email your Ground Owner Portal login credentials once approved.',
          '',
          'Regards,',
          'CricEco Ground Operations',
        ].join('\n'),
      })
      .catch(() => {
        // Non-blocking notification failure; application is already persisted
      });

    return {
      id: created.id,
      trackingCode: created.trackingCode,
      status: created.status,
      groundName: created.groundName,
      cityName: created.city.name,
      province: created.city.province,
      createdAt: created.createdAt,
    };
  }

  async getStatusByTrackingCode(trackingCode: string) {
    const normalized = trackingCode.trim().toUpperCase();
    const app = await this.prisma.groundOwnerApplication.findUnique({
      where: { trackingCode: normalized },
      include: { city: true },
    });

    if (!app) {
      throw new EntityNotFoundError(`No application found for tracking code "${normalized}".`);
    }

    return {
      trackingCode: app.trackingCode,
      applicantName: app.applicantName,
      groundName: app.groundName,
      cityName: app.city.name,
      province: app.city.province,
      status: app.status,
      reviewNotes: app.reviewNotes,
      reviewedAt: app.reviewedAt,
      createdAt: app.createdAt,
    };
  }
}
