import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  BookingStatus,
  cancelBookingSchema,
  CommissionSettlementStatus,
  CreateApiClientInput,
  createApiClientSchema,
  RotateApiClientInput,
  rotateApiClientSchema,
  UpdateApiClientInput,
  updateApiClientSchema,
  updateCommissionStatusSchema,
  UserRole,
} from '@criceco/shared';
import { AuthenticatedPrincipal } from '../../../application/ports/auth.port';
import { AdminOperationsUseCase } from '../../../application/use-cases/admin/admin-operations.use-case';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser, Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/roles.guard';
import { UuidParamPipe } from '../pipes/uuid-param.pipe';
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

  @Post('bookings/:id/cancel')
  @ApiOperation({ summary: 'Cancel any booking as platform admin (voids commission, creates pending refunds, emits webhook)' })
  async cancelBooking(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('bookingId')) id: string,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: { reason: string },
  ) {
    return this.adminOps.cancelBookingAsAdmin(user, id, body.reason);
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
    @Param('id', new UuidParamPipe('apiClientId')) id: string,
    @Body(new ZodValidationPipe(updateApiClientSchema)) body: UpdateApiClientInput,
  ) {
    return this.adminOps.updateApiClient(id, body);
  }

  @Post('api-clients/:id/rotate')
  @ApiOperation({
    summary: 'Rotate Partner API key and/or HMAC webhook secret in-place with optional 24h grace window',
  })
  async rotateApiClient(
    @Param('id', new UuidParamPipe('apiClientId')) id: string,
    @Body(new ZodValidationPipe(rotateApiClientSchema)) body: RotateApiClientInput,
  ) {
    return this.adminOps.rotateApiClientCredentials(id, body);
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
  @ApiOperation({ summary: 'Update commission entry settlement status (unbilled, invoiced, paid, voided)' })
  async updateCommissionStatus(
    @Param('id', new UuidParamPipe('commissionId')) id: string,
    @Body(new ZodValidationPipe(updateCommissionStatusSchema))
    body: { settlementStatus: CommissionSettlementStatus },
  ) {
    return this.adminOps.updateCommissionStatus(id, body.settlementStatus);
  }
}
