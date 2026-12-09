import { Inject, Injectable } from '@nestjs/common';
import {
  CreateGroundInput,
  CreateSlotOverrideInput,
  GroundStatus,
  OwnerPaymentAccount,
  OwnerStatus,
  PaymentPolicyType,
  SlotOverrideType,
  SlotTemplateInput,
  UpdateGroundInput,
} from '@criceco/shared';
import { Prisma } from '@prisma/client';
import {
  EntityNotFoundError,
  ForbiddenDomainError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { normalizePaymentPolicy } from '../../../domain/policies/payment-policy.policy';
import {
  timeToMinutes,
  validateSlotTemplates,
} from '../../../domain/policies/slot-availability.policy';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { AuthenticatedPrincipal } from '../../ports/auth.port';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';

@Injectable()
export class OwnerGroundsUseCase {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
  ) {}

  async resolveOwner(principal: AuthenticatedPrincipal) {
    let owner = await this.prisma.groundOwner.findUnique({
      where: { cognitoSub: principal.sub },
    });

    if (!owner && principal.email) {
      owner = await this.prisma.groundOwner.findUnique({
        where: { email: principal.email.toLowerCase() },
      });
      if (owner && owner.cognitoSub !== principal.sub) {
        owner = await this.prisma.groundOwner.update({
          where: { id: owner.id },
          data: { cognitoSub: principal.sub },
        });
      }
    }

    if (!owner) {
      throw new ForbiddenDomainError('Ground owner profile not found for this account.');
    }
    if (owner.status !== OwnerStatus.ACTIVE) {
      throw new ForbiddenDomainError('Your ground owner account is currently suspended.');
    }
    return owner;
  }

  private async assertOwnedGround(ownerId: string, groundId: string) {
    const ground = await this.prisma.ground.findUnique({
      where: { id: groundId },
      include: {
        city: true,
        photos: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }] },
      },
    });
    if (!ground) {
      throw new EntityNotFoundError('Ground not found.');
    }
    if (ground.ownerId !== ownerId) {
      throw new ForbiddenDomainError('You do not own this cricket ground.');
    }
    return ground;
  }

  async getPaymentAccounts(principal: AuthenticatedPrincipal) {
    const owner = await this.resolveOwner(principal);
    const accounts = Array.isArray(owner.paymentAccounts)
      ? (owner.paymentAccounts as unknown as OwnerPaymentAccount[])
      : [];
    return {
      owner: {
        id: owner.id,
        fullName: owner.fullName,
        email: owner.email,
        phone: owner.phone,
        status: owner.status,
      },
      paymentAccounts: accounts,
    };
  }

  async updatePaymentAccounts(
    principal: AuthenticatedPrincipal,
    accounts: OwnerPaymentAccount[],
  ) {
    const owner = await this.resolveOwner(principal);

    // Ensure at most one default account (first default wins, or first account if none flagged)
    let defaultAssigned = false;
    const normalized = accounts.map((acc, idx) => {
      const wantDefault = acc.isDefault && !defaultAssigned;
      if (wantDefault) defaultAssigned = true;
      return {
        ...acc,
        isDefault: wantDefault || (!defaultAssigned && idx === 0 && accounts.every((a) => !a.isDefault)),
      };
    });

    const updated = await this.prisma.groundOwner.update({
      where: { id: owner.id },
      data: {
        paymentAccounts: normalized as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      paymentAccounts: updated.paymentAccounts as unknown as OwnerPaymentAccount[],
    };
  }

  async listMyGrounds(principal: AuthenticatedPrincipal) {
    const owner = await this.resolveOwner(principal);
    const rows = await this.prisma.ground.findMany({
      where: { ownerId: owner.id },
      include: {
        city: true,
        photos: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1 },
        _count: { select: { slotTemplates: true, bookings: true, photos: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    const items = await Promise.all(
      rows.map(async (g) => ({
        id: g.id,
        name: g.name,
        city: { id: g.city.id, name: g.city.name, province: g.city.province },
        area: g.area,
        address: g.address,
        pitchType: g.pitchType,
        boundaryLength: g.boundaryLength,
        outfieldRadius: g.outfieldRadius,
        practiceNets: g.practiceNets,
        amenities: g.amenities,
        defaultHourlyRatePkr: g.defaultHourlyRatePkr,
        paymentPolicy: g.paymentPolicy,
        advancePercent: g.advancePercent,
        status: g.status,
        coverPhotoUrl: g.photos[0]
          ? await this.storage.getReadableUrl('public-media', g.photos[0].s3Key)
          : null,
        photoCount: g._count.photos,
        slotTemplateCount: g._count.slotTemplates,
        bookingCount: g._count.bookings,
        createdAt: g.createdAt,
      })),
    );

    return { items, count: items.length };
  }

  async getMyGround(principal: AuthenticatedPrincipal, groundId: string) {
    const owner = await this.resolveOwner(principal);
    const ground = await this.assertOwnedGround(owner.id, groundId);

    const [slotTemplates, slotOverrides, photosWithUrls] = await Promise.all([
      this.prisma.slotTemplate.findMany({
        where: { groundId: ground.id },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      }),
      this.prisma.slotOverride.findMany({
        where: { groundId: ground.id },
        orderBy: [{ slotDate: 'asc' }, { startTime: 'asc' }],
      }),
      Promise.all(
        ground.photos.map(async (p) => ({
          id: p.id,
          s3Key: p.s3Key,
          url: await this.storage.getReadableUrl('public-media', p.s3Key),
          isCover: p.isCover,
          sortOrder: p.sortOrder,
          createdAt: p.createdAt,
        })),
      ),
    ]);

    return {
      id: ground.id,
      name: ground.name,
      city: { id: ground.city.id, name: ground.city.name, province: ground.city.province },
      area: ground.area,
      address: ground.address,
      latitude: ground.latitude,
      longitude: ground.longitude,
      pitchType: ground.pitchType,
      boundaryLength: ground.boundaryLength,
      outfieldRadius: ground.outfieldRadius,
      practiceNets: ground.practiceNets,
      amenities: ground.amenities,
      defaultHourlyRatePkr: ground.defaultHourlyRatePkr,
      paymentPolicy: ground.paymentPolicy,
      advancePercent: ground.advancePercent,
      status: ground.status,
      photos: photosWithUrls,
      slotTemplates,
      slotOverrides: slotOverrides.map((o) => ({
        ...o,
        slotDate: o.slotDate.toISOString().slice(0, 10),
      })),
      createdAt: ground.createdAt,
      updatedAt: ground.updatedAt,
    };
  }

  async createGround(principal: AuthenticatedPrincipal, input: CreateGroundInput) {
    const owner = await this.resolveOwner(principal);
    const city = await this.prisma.city.findUnique({ where: { id: input.cityId } });
    if (!city) {
      throw new ValidationDomainError('Selected city does not exist.');
    }

    const normalizedPolicy = normalizePaymentPolicy(input.paymentPolicy, input.advancePercent);

    const created = await this.prisma.ground.create({
      data: {
        ownerId: owner.id,
        name: input.name.trim(),
        cityId: city.id,
        area: input.area.trim(),
        address: input.address.trim(),
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        pitchType: input.pitchType,
        boundaryLength: input.boundaryLength,
        outfieldRadius: input.outfieldRadius,
        practiceNets: input.practiceNets,
        amenities: input.amenities,
        defaultHourlyRatePkr: input.defaultHourlyRatePkr,
        paymentPolicy: normalizedPolicy.paymentPolicy,
        advancePercent: normalizedPolicy.advancePercent,
        status: GroundStatus.DRAFT,
      },
      include: { city: true },
    });

    return {
      id: created.id,
      name: created.name,
      city: { id: created.city.id, name: created.city.name, province: created.city.province },
      status: created.status,
      paymentPolicy: created.paymentPolicy,
      advancePercent: created.advancePercent,
      createdAt: created.createdAt,
    };
  }

  async updateGround(
    principal: AuthenticatedPrincipal,
    groundId: string,
    input: UpdateGroundInput,
  ) {
    const owner = await this.resolveOwner(principal);
    const existing = await this.assertOwnedGround(owner.id, groundId);

    if (existing.status === GroundStatus.SUSPENDED) {
      throw new ForbiddenDomainError('Suspended grounds can only be reactivated by CricEco Admin.');
    }

    if (input.cityId !== undefined) {
      const city = await this.prisma.city.findUnique({ where: { id: input.cityId } });
      if (!city) throw new ValidationDomainError('Selected city does not exist.');
    }

    const effectivePolicy =
      input.paymentPolicy ?? (existing.paymentPolicy as PaymentPolicyType);
    const effectiveAdvance =
      input.advancePercent ?? existing.advancePercent;
    const normalizedPolicy = normalizePaymentPolicy(effectivePolicy, effectiveAdvance);

    // Require at least 1 active slot template before publishing a ground live
    if (input.status === GroundStatus.ACTIVE) {
      const activeSlots = await this.prisma.slotTemplate.count({
        where: { groundId: existing.id, isActive: true },
      });
      if (activeSlots === 0) {
        throw new ValidationDomainError(
          'Add at least one active weekly slot template before publishing this ground live.',
        );
      }
      if (effectivePolicy !== PaymentPolicyType.PAY_AT_GROUND) {
        const accounts = Array.isArray(owner.paymentAccounts) ? owner.paymentAccounts : [];
        if (accounts.length === 0) {
          throw new ValidationDomainError(
            'Add a JazzCash, EasyPaisa, Raast, or Bank account in Payment Settings before publishing an advance-payment ground.',
          );
        }
      }
    }

    const updated = await this.prisma.ground.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.cityId !== undefined ? { cityId: input.cityId } : {}),
        ...(input.area !== undefined ? { area: input.area.trim() } : {}),
        ...(input.address !== undefined ? { address: input.address.trim() } : {}),
        ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
        ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
        ...(input.pitchType !== undefined ? { pitchType: input.pitchType } : {}),
        ...(input.boundaryLength !== undefined ? { boundaryLength: input.boundaryLength } : {}),
        ...(input.outfieldRadius !== undefined ? { outfieldRadius: input.outfieldRadius } : {}),
        ...(input.practiceNets !== undefined ? { practiceNets: input.practiceNets } : {}),
        ...(input.amenities !== undefined ? { amenities: input.amenities } : {}),
        ...(input.defaultHourlyRatePkr !== undefined
          ? { defaultHourlyRatePkr: input.defaultHourlyRatePkr }
          : {}),
        paymentPolicy: normalizedPolicy.paymentPolicy,
        advancePercent: normalizedPolicy.advancePercent,
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      include: { city: true },
    });

    return {
      id: updated.id,
      name: updated.name,
      status: updated.status,
      paymentPolicy: updated.paymentPolicy,
      advancePercent: updated.advancePercent,
      updatedAt: updated.updatedAt,
    };
  }

  async presignPhotoUpload(
    principal: AuthenticatedPrincipal,
    groundId: string,
    contentType: string,
  ) {
    const owner = await this.resolveOwner(principal);
    await this.assertOwnedGround(owner.id, groundId);
    if (!contentType.startsWith('image/')) {
      throw new ValidationDomainError('Ground photos must be JPEG, PNG, or WebP images.');
    }
    return this.storage.createPresignedUpload({
      bucket: 'public-media',
      folder: `grounds/${groundId}`,
      contentType,
      maxBytes: 8 * 1024 * 1024,
    });
  }

  async registerPhoto(
    principal: AuthenticatedPrincipal,
    groundId: string,
    s3Key: string,
    isCover?: boolean,
  ) {
    const owner = await this.resolveOwner(principal);
    const ground = await this.assertOwnedGround(owner.id, groundId);

    if (!s3Key.startsWith(`grounds/${ground.id}/`)) {
      throw new ValidationDomainError('Photo key does not belong to this ground.');
    }

    const existingCount = ground.photos.length;
    const makeCover = isCover === true || existingCount === 0;

    const photo = await this.prisma.$transaction(async (tx) => {
      if (makeCover) {
        await tx.groundPhoto.updateMany({
          where: { groundId: ground.id },
          data: { isCover: false },
        });
      }
      return tx.groundPhoto.create({
        data: {
          groundId: ground.id,
          s3Key,
          isCover: makeCover,
          sortOrder: existingCount,
        },
      });
    });

    return {
      id: photo.id,
      s3Key: photo.s3Key,
      url: await this.storage.getReadableUrl('public-media', photo.s3Key),
      isCover: photo.isCover,
      sortOrder: photo.sortOrder,
    };
  }

  async setCoverPhoto(principal: AuthenticatedPrincipal, groundId: string, photoId: string) {
    const owner = await this.resolveOwner(principal);
    const ground = await this.assertOwnedGround(owner.id, groundId);

    const target = ground.photos.find((p) => p.id === photoId);
    if (!target) {
      throw new EntityNotFoundError('Ground photo not found.');
    }

    await this.prisma.$transaction([
      this.prisma.groundPhoto.updateMany({
        where: { groundId: ground.id },
        data: { isCover: false },
      }),
      this.prisma.groundPhoto.update({
        where: { id: photoId },
        data: { isCover: true },
      }),
    ]);

    return { id: photoId, isCover: true };
  }

  async deletePhoto(principal: AuthenticatedPrincipal, groundId: string, photoId: string) {
    const owner = await this.resolveOwner(principal);
    const ground = await this.assertOwnedGround(owner.id, groundId);

    const target = ground.photos.find((p) => p.id === photoId);
    if (!target) {
      throw new EntityNotFoundError('Ground photo not found.');
    }

    await this.prisma.groundPhoto.delete({ where: { id: photoId } });
    await this.storage.deleteObject('public-media', target.s3Key).catch(() => {
      // S3 cleanup is best-effort after DB delete
    });

    if (target.isCover) {
      const next = await this.prisma.groundPhoto.findFirst({
        where: { groundId: ground.id },
        orderBy: { sortOrder: 'asc' },
      });
      if (next) {
        await this.prisma.groundPhoto.update({
          where: { id: next.id },
          data: { isCover: true },
        });
      }
    }

    return { deleted: true, id: photoId };
  }

  async getSlotTemplates(principal: AuthenticatedPrincipal, groundId: string) {
    const owner = await this.resolveOwner(principal);
    await this.assertOwnedGround(owner.id, groundId);

    const items = await this.prisma.slotTemplate.findMany({
      where: { groundId },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });
    return { items, count: items.length };
  }

  async replaceSlotTemplates(
    principal: AuthenticatedPrincipal,
    groundId: string,
    slots: SlotTemplateInput[],
  ) {
    const owner = await this.resolveOwner(principal);
    await this.assertOwnedGround(owner.id, groundId);

    validateSlotTemplates(slots);

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.slotTemplate.deleteMany({ where: { groundId } });
      if (slots.length > 0) {
        await tx.slotTemplate.createMany({
          data: slots.map((s) => ({
            groundId,
            dayOfWeek: s.dayOfWeek,
            startTime: s.startTime,
            endTime: s.endTime,
            pricePkr: s.pricePkr,
            label: s.label.trim(),
            isActive: s.isActive,
          })),
        });
      }
      return tx.slotTemplate.findMany({
        where: { groundId },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      });
    });

    return { items: created, count: created.length };
  }

  async listSlotOverrides(principal: AuthenticatedPrincipal, groundId: string) {
    const owner = await this.resolveOwner(principal);
    await this.assertOwnedGround(owner.id, groundId);

    const rows = await this.prisma.slotOverride.findMany({
      where: { groundId },
      orderBy: [{ slotDate: 'asc' }, { startTime: 'asc' }],
    });
    return {
      items: rows.map((o) => ({
        ...o,
        slotDate: o.slotDate.toISOString().slice(0, 10),
      })),
      count: rows.length,
    };
  }

  async createSlotOverride(
    principal: AuthenticatedPrincipal,
    groundId: string,
    input: CreateSlotOverrideInput,
  ) {
    const owner = await this.resolveOwner(principal);
    await this.assertOwnedGround(owner.id, groundId);

    if ((input.startTime && !input.endTime) || (!input.startTime && input.endTime)) {
      throw new ValidationDomainError(
        'Provide both startTime and endTime for a partial-day override, or omit both for a full-day override.',
      );
    }
    if (input.startTime && input.endTime) {
      if (timeToMinutes(input.endTime) <= timeToMinutes(input.startTime)) {
        throw new ValidationDomainError('Override endTime must be after startTime.');
      }
    }
    if (
      input.overrideType === SlotOverrideType.SPECIAL_PRICE &&
      (!input.overridePricePkr || input.overridePricePkr < 500)
    ) {
      throw new ValidationDomainError(
        'Special price override requires overridePricePkr of at least PKR 500.',
      );
    }

    const created = await this.prisma.slotOverride.create({
      data: {
        groundId,
        slotDate: new Date(`${input.slotDate}T00:00:00.000Z`),
        startTime: input.startTime ?? '00:00',
        endTime: input.endTime ?? '23:59',
        overrideType: input.overrideType,
        overridePricePkr:
          input.overrideType === SlotOverrideType.SPECIAL_PRICE
            ? input.overridePricePkr ?? null
            : null,
        reason: input.reason?.trim() ?? null,
      },
    });

    return {
      ...created,
      slotDate: created.slotDate.toISOString().slice(0, 10),
    };
  }

  async deleteSlotOverride(
    principal: AuthenticatedPrincipal,
    groundId: string,
    overrideId: string,
  ) {
    const owner = await this.resolveOwner(principal);
    await this.assertOwnedGround(owner.id, groundId);

    const existing = await this.prisma.slotOverride.findFirst({
      where: { id: overrideId, groundId },
    });
    if (!existing) {
      throw new EntityNotFoundError('Slot override not found.');
    }

    await this.prisma.slotOverride.delete({ where: { id: overrideId } });
    return { deleted: true, id: overrideId };
  }
}
