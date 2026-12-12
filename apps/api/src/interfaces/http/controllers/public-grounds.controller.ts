import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PitchType } from '@criceco/shared';
import { PublicGroundsUseCase } from '../../../application/use-cases/public/public-grounds.use-case';
import { ValidationDomainError } from '../../../domain/errors/domain.error';
import { UuidParamPipe } from '../pipes/uuid-param.pipe';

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
    let parsedCityId: number | undefined;
    if (cityId !== undefined && cityId.trim() !== '') {
      parsedCityId = Number(cityId);
      if (!Number.isInteger(parsedCityId) || parsedCityId <= 0) {
        throw new ValidationDomainError('cityId must be a positive integer.');
      }
    }
    let parsedLimit: number | undefined;
    if (limit !== undefined && limit.trim() !== '') {
      parsedLimit = Number(limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        throw new ValidationDomainError('limit must be a positive integer.');
      }
    }
    return this.publicGroundsUseCase.searchGrounds({
      cityId: parsedCityId,
      search,
      pitchType,
      limit: parsedLimit,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get active ground details, CloudFront gallery, specs & payment policy' })
  async detail(@Param('id', new UuidParamPipe('groundId')) id: string) {
    return this.publicGroundsUseCase.getGroundDetail(id);
  }

  @Get(':id/availability')
  @ApiQuery({ name: 'month', required: true, example: '2026-12' })
  @ApiOperation({ summary: 'Get month calendar availability (available, partial, full)' })
  async monthAvailability(
    @Param('id', new UuidParamPipe('groundId')) id: string,
    @Query('month') month: string,
  ) {
    return this.publicGroundsUseCase.getMonthAvailability(id, month);
  }

  @Get(':id/slots')
  @ApiQuery({ name: 'date', required: true, example: '2026-12-10' })
  @ApiOperation({ summary: 'Get live computed slots and dynamic prices for a specific date' })
  async daySlots(
    @Param('id', new UuidParamPipe('groundId')) id: string,
    @Query('date') date: string,
  ) {
    return this.publicGroundsUseCase.getDaySlots(id, date);
  }
}
