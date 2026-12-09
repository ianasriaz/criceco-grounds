import { Inject, Injectable } from '@nestjs/common';
import {
  BookingStatus,
  GroundStatus,
  OwnerPaymentAccount,
  PitchType,
  SlotOverrideType,
} from '@criceco/shared';
import {
  EntityNotFoundError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import {
  computeDaySlots,
  computeMonthAvailability,
} from '../../../domain/policies/slot-availability.policy';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';

@Injectable()
export class PublicGroundsUseCase {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
  ) {}

  async searchGrounds(params: {
    cityId?: number;
    search?: string;
    pitchType?: PitchType;
    limit?: number;
  }) {
    const take = Math.min(Math.max(params.limit ?? 24, 1), 50);
    const search = params.search?.trim();

    const rows = await this.prisma.ground.findMany({
      where: {
        status: GroundStatus.ACTIVE,
        ...(params.cityId ? { cityId: params.cityId } : {}),
        ...(params.pitchType ? { pitchType: params.pitchType } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { area: { contains: search, mode: 'insensitive' } },
                { city: { name: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: {
        city: true,
        photos: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1 },
        slotTemplates: { where: { isActive: true }, select: { pricePkr: true } },
      },
      orderBy: [{ ratingAvg: 'desc' }, { createdAt: 'desc' }],
      take,
    });

    const items = await Promise.all(
      rows.map(async (g) => {
        const minSlotPricePkr =
          g.slotTemplates.length > 0
            ? Math.min(...g.slotTemplates.map((s) => s.pricePkr))
            : g.defaultHourlyRatePkr;

        return {
          id: g.id,
          name: g.name,
          city: { id: g.city.id, name: g.city.name, province: g.city.province },
          area: g.area,
          pitchType: g.pitchType,
          boundaryLength: g.boundaryLength,
          outfieldRadius: g.outfieldRadius,
          practiceNets: g.practiceNets,
          amenities: g.amenities,
          minSlotPricePkr,
          defaultHourlyRatePkr: g.defaultHourlyRatePkr,
          paymentPolicy: g.paymentPolicy,
          advancePercent: g.advancePercent,
          ratingAvg: g.ratingAvg,
          reviewCount: g.reviewCount,
          coverPhotoUrl: g.photos[0]
            ? await this.storage.getReadableUrl('public-media', g.photos[0].s3Key)
            : null,
        };
      }),
    );

    return { items, count: items.length };
  }

  async getGroundDetail(groundId: string) {
    const ground = await this.prisma.ground.findFirst({
      where: { id: groundId, status: GroundStatus.ACTIVE },
      include: {
        city: true,
        owner: { select: { fullName: true, phone: true, paymentAccounts: true } },
        photos: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }] },
        slotTemplates: { where: { isActive: true }, select: { pricePkr: true } },
      },
    });

    if (!ground) {
      throw new EntityNotFoundError('Cricket ground not found or not currently active.');
    }

    const photos = await Promise.all(
      ground.photos.map(async (p) => ({
        id: p.id,
        url: await this.storage.getReadableUrl('public-media', p.s3Key),
        isCover: p.isCover,
      })),
    );

    const accounts = Array.isArray(ground.owner.paymentAccounts)
      ? (ground.owner.paymentAccounts as unknown as OwnerPaymentAccount[])
      : [];

    const minSlotPricePkr =
      ground.slotTemplates.length > 0
        ? Math.min(...ground.slotTemplates.map((s) => s.pricePkr))
        : ground.defaultHourlyRatePkr;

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
      minSlotPricePkr,
      defaultHourlyRatePkr: ground.defaultHourlyRatePkr,
      paymentPolicy: ground.paymentPolicy,
      advancePercent: ground.advancePercent,
      acceptedPaymentMethods: [...new Set(accounts.map((a) => a.method))],
      ratingAvg: ground.ratingAvg,
      reviewCount: ground.reviewCount,
      photos,
    };
  }

  async getMonthAvailability(groundId: string, monthYyyyMm: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthYyyyMm)) {
      throw new ValidationDomainError('month query parameter must be formatted YYYY-MM.');
    }

    const ground = await this.prisma.ground.findFirst({
      where: { id: groundId, status: GroundStatus.ACTIVE },
      select: { id: true },
    });
    if (!ground) {
      throw new EntityNotFoundError('Cricket ground not found or not currently active.');
    }

    const [year, month] = monthYyyyMm.split('-').map(Number);
    const firstDate = new Date(Date.UTC(year, month - 1, 1));
    const lastDate = new Date(Date.UTC(year, month, 0, 23, 59, 59));

    const [templates, overrides, bookings] = await Promise.all([
      this.prisma.slotTemplate.findMany({ where: { groundId, isActive: true } }),
      this.prisma.slotOverride.findMany({
        where: { groundId, slotDate: { gte: firstDate, lte: lastDate } },
      }),
      this.prisma.booking.findMany({
        where: {
          groundId,
          slotDate: { gte: firstDate, lte: lastDate },
          status: {
            in: [
              BookingStatus.HELD,
              BookingStatus.PENDING_OWNER_APPROVAL,
              BookingStatus.CONFIRMED,
            ],
          },
        },
        select: { slotDate: true, slotStart: true, slotEnd: true, status: true },
      }),
    ]);

    const days = computeMonthAvailability({
      year,
      month,
      templates,
      overrides: overrides.map((o) => ({
        slotDate: o.slotDate.toISOString().slice(0, 10),
        startTime: o.startTime,
        endTime: o.endTime,
        overrideType: o.overrideType as SlotOverrideType,
        overridePricePkr: o.overridePricePkr,
        reason: o.reason,
      })),
      activeBookings: bookings.map((b) => ({
        slotDate: b.slotDate.toISOString().slice(0, 10),
        slotStart: b.slotStart,
        slotEnd: b.slotEnd,
        status: b.status as BookingStatus,
      })),
    });

    return { groundId, month: monthYyyyMm, days };
  }

  async getDaySlots(groundId: string, dateYmd: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
      throw new ValidationDomainError('date query parameter must be formatted YYYY-MM-DD.');
    }

    const ground = await this.prisma.ground.findFirst({
      where: { id: groundId, status: GroundStatus.ACTIVE },
      select: { id: true, paymentPolicy: true, advancePercent: true },
    });
    if (!ground) {
      throw new EntityNotFoundError('Cricket ground not found or not currently active.');
    }

    const slotDate = new Date(`${dateYmd}T00:00:00.000Z`);
    const [templates, overrides, bookings] = await Promise.all([
      this.prisma.slotTemplate.findMany({ where: { groundId, isActive: true } }),
      this.prisma.slotOverride.findMany({ where: { groundId, slotDate } }),
      this.prisma.booking.findMany({
        where: {
          groundId,
          slotDate,
          status: {
            in: [
              BookingStatus.HELD,
              BookingStatus.PENDING_OWNER_APPROVAL,
              BookingStatus.CONFIRMED,
            ],
          },
        },
        select: { slotDate: true, slotStart: true, slotEnd: true, status: true },
      }),
    ]);

    const slots = computeDaySlots({
      dateYmd,
      templates,
      overrides: overrides.map((o) => ({
        slotDate: o.slotDate.toISOString().slice(0, 10),
        startTime: o.startTime,
        endTime: o.endTime,
        overrideType: o.overrideType as SlotOverrideType,
        overridePricePkr: o.overridePricePkr,
        reason: o.reason,
      })),
      activeBookings: bookings.map((b) => ({
        slotDate: b.slotDate.toISOString().slice(0, 10),
        slotStart: b.slotStart,
        slotEnd: b.slotEnd,
        status: b.status as BookingStatus,
      })),
    });

    return {
      groundId,
      date: dateYmd,
      paymentPolicy: ground.paymentPolicy,
      advancePercent: ground.advancePercent,
      slots,
    };
  }
}
