import { Inject, Injectable } from '@nestjs/common';
import { CityRepositoryPort, CitySummary } from '../../ports/city.repository.port';
import { PORT_TOKENS } from '../../ports/tokens';

@Injectable()
export class SearchCitiesUseCase {
  constructor(
    @Inject(PORT_TOKENS.CITY_REPOSITORY)
    private readonly cityRepo: CityRepositoryPort,
  ) {}

  async execute(query?: string, limit = 25): Promise<CitySummary[]> {
    const safeLimit = Math.min(50, Math.max(1, Number.isFinite(limit) ? limit : 25));
    return this.cityRepo.search(query?.trim(), safeLimit);
  }
}
