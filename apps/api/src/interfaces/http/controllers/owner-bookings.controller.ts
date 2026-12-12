import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  approveBookingSchema,
  BookingStatus,
  cancelBookingSchema,
  CollectBalanceInput,
  collectBalanceSchema,
  CreateWalkInBookingInput,
  createWalkInBookingSchema,
  presignUploadSchema,
  RefundStatus,
  rejectWithReasonSchema,
  UpdateRefundInput,
  updateRefundSchema,
  UserRole,
} from '@criceco/shared';
import { AuthenticatedPrincipal } from '../../../application/ports/auth.port';
import { OwnerBookingsUseCase } from '../../../application/use-cases/owner/owner-bookings.use-case';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser, Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/roles.guard';
import { UuidParamPipe } from '../pipes/uuid-param.pipe';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Ground Owner Portal - Bookings, Refunds & Financials')
@ApiBearerAuth()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.GROUND_OWNER)
@Controller('owner')
export class OwnerBookingsController {
  constructor(private readonly ownerBookings: OwnerBookingsUseCase) {}

  @Get('dashboard')
  @ApiOperation({
    summary: 'Owner KPIs: pending approvals, pending refunds, today schedule, revenue & balance due',
  })
  async dashboard(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ownerBookings.getDashboard(user);
  }

  @Get('bookings')
  @ApiQuery({ name: 'status', required: false, enum: BookingStatus })
  @ApiQuery({ name: 'groundId', required: false, type: String })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiOperation({
    summary: 'List bookings across owned grounds with per-club proofs, actors, refunds & signed S3 links',
  })
  async listBookings(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('status') status?: BookingStatus,
    @Query('groundId') groundId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.ownerBookings.listBookings(user, { status, groundId, from, to });
  }

  @Post('bookings/:id/approve')
  @ApiOperation({
    summary:
      'Verify a specific payment proof (via proofId) or all advance proofs & confirm booking when all payers are verified',
  })
  async approve(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Body(new ZodValidationPipe(approveBookingSchema))
    body: { proofId?: string; verifiedAmountPkr?: number; notes?: string },
  ) {
    return this.ownerBookings.approveBooking(user, bookingId, body ?? {});
  }

  @Post('bookings/:id/reject')
  @ApiOperation({
    summary:
      'Reject booking (or specific payment proof) with reason, release slot, queue refunds for already-verified payers & notify partner',
  })
  async reject(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Body(new ZodValidationPipe(rejectWithReasonSchema))
    body: { reason: string; proofId?: string },
  ) {
    return this.ownerBookings.rejectBooking(user, bookingId, body.reason, body.proofId);
  }

  @Post('bookings/:id/cancel')
  @ApiOperation({
    summary:
      'Owner-initiated cancellation (weather, maintenance, etc.): sets cancelledBy=owner, voids commission, queues 0-fee refunds & notifies partner',
  })
  async cancelByOwner(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: { reason: string },
  ) {
    return this.ownerBookings.cancelBookingByOwner(user, bookingId, body.reason);
  }

  @Post('bookings/:id/collect-balance')
  @ApiOperation({
    summary:
      'Record match-day balance collection (full remaining balance or per-club partial share) & emit balance_collected/completed webhooks',
  })
  async collectBalance(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Body(new ZodValidationPipe(collectBalanceSchema)) body: CollectBalanceInput,
  ) {
    return this.ownerBookings.collectBalance(user, bookingId, body ?? {});
  }

  @Get('refunds')
  @ApiQuery({ name: 'status', required: false, enum: RefundStatus })
  @ApiOperation({ summary: 'List manual refund items across owned grounds' })
  async listRefunds(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('status') status?: RefundStatus,
  ) {
    return this.ownerBookings.listRefunds(user, status);
  }

  @Post('refunds/:id/receipt-presign')
  @ApiOperation({ summary: 'Get S3 presigned URL to upload refund transfer receipt' })
  async presignRefundReceipt(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('refundId')) refundId: string,
    @Body(new ZodValidationPipe(presignUploadSchema)) body: { contentType: string },
  ) {
    return this.ownerBookings.presignRefundReceipt(user, refundId, body.contentType);
  }

  @Patch('refunds/:id')
  @ApiOperation({
    summary:
      'Update manual refund status (pending -> initiated -> completed | disputed) with refund TID/receipt & emit booking.refund_updated webhook',
  })
  async updateRefund(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id', new UuidParamPipe('refundId')) refundId: string,
    @Body(new ZodValidationPipe(updateRefundSchema)) body: UpdateRefundInput,
  ) {
    return this.ownerBookings.updateRefund(user, refundId, body);
  }

  @Post('bookings/walk-in')
  @ApiOperation({
    summary: 'Record offline walk-in booking (immediately blocks slot across Web & CricEco App, 0% commission)',
  })
  async walkIn(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createWalkInBookingSchema)) body: CreateWalkInBookingInput,
  ) {
    return this.ownerBookings.createWalkInBooking(user, body);
  }

  @Get('financials')
  @ApiOperation({ summary: 'Confirmed revenue, cash due at ground & monthly 5% commission statements' })
  async financials(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ownerBookings.getFinancials(user);
  }
}
