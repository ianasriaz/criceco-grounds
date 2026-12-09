import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  BookingStatus,
  CommissionSettlementStatus,
  CreateApiClientInput,
  createApiClientSchema,
  UpdateApiClientInput,
  updateApiClientSchema,
  updateCommissionStatusSchema,
  UserRole,
} from '@criceco/shared';
import { AdminOperationsUseCase } from '../../../application/use-cases/admin/admin-operations.use-case';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/roles.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Admin Console - Operations, Partner Keys & Commissions')
@ApiBearerAuth()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminOperationsController {
  constructor(private readonly adminOps: AdminOperationsUseCase) {}

  @Get('bookings')
  @ApiQuery({ name: 'status', required: false, enum: BookingStatus })
  @ApiOperation({ summary: 'Audit all bookings and payment proofs platform-wide' })
  async listBookings(@Query('status') status?: BookingStatus) {
    return this.adminOps.listAllBookings(status);
  }

  @Get('api-clients')
  @ApiOperation({ summary: 'List registered Partner Sync API clients (e.g. CricEco Mobile App)' })
  async listApiClients() {
    return this.adminOps.listApiClients();
  }

  @Post('api-clients')
  @ApiOperation({
    summary: 'Create a Partner API client and reveal one-time X-API-Key & HMAC webhook secret',
  })
  async createApiClient(
    @Body(new ZodValidationPipe(createApiClientSchema)) body: CreateApiClientInput,
  ) {
    return this.adminOps.createApiClient(body);
  }

  @Patch('api-clients/:id')
  @ApiOperation({ summary: 'Update webhook URL or revoke/reactivate a Partner API client' })
  async updateApiClient(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateApiClientSchema)) body: UpdateApiClientInput,
  ) {
    return this.adminOps.updateApiClient(id, body);
  }

  @Get('commissions')
  @ApiQuery({ name: 'month', required: false, example: '2026-12' })
  @ApiQuery({ name: 'status', required: false, enum: CommissionSettlementStatus })
  @ApiOperation({ summary: 'List monthly 5% platform commission ledger entries' })
  async listCommissions(
    @Query('month') month?: string,
    @Query('status') status?: CommissionSettlementStatus,
  ) {
    return this.adminOps.listCommissions(month, status);
  }

  @Patch('commissions/:id/status')
  @ApiOperation({ summary: 'Update commission entry settlement status (unbilled, invoiced, paid)' })
  async updateCommissionStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCommissionStatusSchema))
    body: { settlementStatus: CommissionSettlementStatus },
  ) {
    return this.adminOps.updateCommissionStatus(id, body.settlementStatus);
  }
}
