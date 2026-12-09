import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { SearchCitiesUseCase } from '../../../application/use-cases/cities/search-cities.use-case';

@ApiTags('Public Discovery')
@Controller('public/cities')
export class PublicCitiesController {
  constructor(private readonly searchCities: SearchCitiesUseCase) {}

  @Get()
  @ApiOperation({ summary: 'Search Pakistan cities (436 seeded cities, featured first when empty)' })
  @ApiQuery({ name: 'q', required: false, description: 'City or province search query' })
  @ApiQuery({ name: 'limit', required: false, description: 'Max results (1-50, default 25)' })
  async list(@Query('q') q?: string, @Query('limit') limit?: string) {
    const items = await this.searchCities.execute(q, limit ? Number(limit) : 25);
    return { items, count: items.length };
  }
}
