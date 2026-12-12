import { Injectable } from '@nestjs/common';
import { CityRepositoryPort, CitySummary } from '../../application/ports/city.repository.port';
import { PrismaService } from './prisma.service';

@Injectable()
export class PrismaCityRepository implements CityRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async search(query?: string, limit = 25): Promise<CitySummary[]> {
    const normalized = query?.trim().toLowerCase() ?? '';
    if (normalized.length === 0) {
      return this.prisma.city.findMany({
        where: { isActive: true, featuredRank: { not: null } },
        orderBy: [{ featuredRank: 'asc' }, { name: 'asc' }],
        take: limit,
        select: { id: true, geonamesId: true, name: true, qualifier: true, province: true, featuredRank: true },
      });
    }

    return this.prisma.city.findMany({
      where: {
        isActive: true,
        OR: [
          { searchKey: { contains: normalized } },
          { name: { contains: normalized, mode: 'insensitive' } },
          { province: { contains: normalized, mode: 'insensitive' } },
        ],
      },
      orderBy: [{ featuredRank: 'asc' }, { name: 'asc' }],
      take: limit,
      select: { id: true, geonamesId: true, name: true, qualifier: true, province: true, featuredRank: true },
    });
  }

  async findById(id: number): Promise<CitySummary | null> {
    return this.prisma.city.findFirst({
      where: { id, isActive: true },
      select: { id: true, geonamesId: true, name: true, qualifier: true, province: true, featuredRank: true },
    });
  }
}
