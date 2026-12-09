import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PitchType } from '@criceco/shared';
import { PublicGroundsUseCase } from '../../../application/use-cases/public/public-grounds.use-case';

@ApiTags('Public - Ground Discovery')
@Controller('public/grounds')
export class PublicGroundsController {
  constructor(private readonly publicGroundsUseCase: PublicGroundsUseCase) {}

  @Get()
  @ApiQuery({ name: 'cityId', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'pitchType', required: false, enum: PitchType })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOperation({ summary: 'Browse active verified cricket grounds across Pakistan' })
  async search(
    @Query('cityId') cityId?: string,
    @Query('search') search?: string,
    @Query('pitchType') pitchType?: PitchType,
    @Query('limit') limit?: string,
  ) {
    return this.publicGroundsUseCase.searchGrounds({
      cityId: cityId ? Number(cityId) : undefined,
      search,
      pitchType,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get active ground details, CloudFront gallery, specs & payment policy' })
  async detail(@Param('id') id: string) {
    return this.publicGroundsUseCase.getGroundDetail(id);
  }

  @Get(':id/availability')
  @ApiQuery({ name: 'month', required: true, example: '2026-12' })
  @ApiOperation({ summary: 'Get month calendar availability (available, partial, full)' })
  async monthAvailability(@Param('id') id: string, @Query('month') month: string) {
    return this.publicGroundsUseCase.getMonthAvailability(id, month);
  }

  @Get(':id/slots')
  @ApiQuery({ name: 'date', required: true, example: '2026-12-10' })
  @ApiOperation({ summary: 'Get live computed slots and dynamic prices for a specific date' })
  async daySlots(@Param('id') id: string, @Query('date') date: string) {
    return this.publicGroundsUseCase.getDaySlots(id, date);
  }
}
