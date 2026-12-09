import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  approveBookingSchema,
  BookingStatus,
  CreateWalkInBookingInput,
  createWalkInBookingSchema,
  rejectWithReasonSchema,
  UserRole,
} from '@criceco/shared';
import { AuthenticatedPrincipal } from '../../../application/ports/auth.port';
import { OwnerBookingsUseCase } from '../../../application/use-cases/owner/owner-bookings.use-case';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser, Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/roles.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Ground Owner Portal - Bookings & Financials')
@ApiBearerAuth()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.GROUND_OWNER)
@Controller('owner')
export class OwnerBookingsController {
  constructor(private readonly ownerBookings: OwnerBookingsUseCase) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Owner KPIs: pending approvals, today schedule, monthly revenue & balance due' })
  async dashboard(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ownerBookings.getDashboard(user);
  }

  @Get('bookings')
  @ApiQuery({ name: 'status', required: false, enum: BookingStatus })
  @ApiQuery({ name: 'groundId', required: false, type: String })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiOperation({ summary: 'List bookings across owned grounds with signed S3 receipt preview URLs' })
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
    summary: 'Verify payment receipt & approve booking (CONFIRMED + 5% commission + webhook/email)',
  })
  async approve(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(approveBookingSchema))
    body: { verifiedAmountPkr?: number; notes?: string },
  ) {
    return this.ownerBookings.approveBooking(user, bookingId, body ?? {});
  }

  @Post('bookings/:id/reject')
  @ApiOperation({ summary: 'Reject booking with reason, release slot & notify customer/partner' })
  async reject(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(rejectWithReasonSchema)) body: { reason: string },
  ) {
    return this.ownerBookings.rejectBooking(user, bookingId, body.reason);
  }

  @Post('bookings/:id/collect-balance')
  @ApiOperation({ summary: 'Mark remaining match-day cash collected at ground (FULLY_PAID)' })
  async collectBalance(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') bookingId: string,
  ) {
    return this.ownerBookings.collectBalance(user, bookingId);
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
