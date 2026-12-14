import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  BookingSource,
  CancelBookingInput,
  cancelBookingSchema,
  HoldSlotInput,
  holdSlotSchema,
  presignUploadSchema,
  SubmitPaymentProofInput,
  submitPaymentProofSchema,
} from '@criceco/shared';
import { BookingsUseCase } from '../../../application/use-cases/bookings/bookings.use-case';
import { IdempotencyService } from '../../../infrastructure/persistence/idempotency.service';
import {
  PartnerApiKeyGuard,
  PartnerAuthenticatedRequest,
} from '../auth/partner-api-key.guard';
import { UuidParamPipe } from '../pipes/uuid-param.pipe';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Partner Sync API (CricEco Mobile App)')
@ApiHeader({ name: 'X-Client-Id', required: true, description: 'Partner clientId (e.g. criceco-mobile-app)' })
@ApiHeader({ name: 'X-API-Key', required: true, description: 'Partner API key issued from Admin Console' })
@UseGuards(PartnerApiKeyGuard)
@Controller('integration/bookings')
export class PartnerIntegrationController {
  constructor(
    private readonly bookingsUseCase: BookingsUseCase,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post('hold')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional unique retry key (up to 128 chars) so network retries return the original hold.',
  })
  @ApiOperation({
    summary:
      'Atomically hold a slot for 30 min from CricEco Mobile App (supports single or 2-club split paymentShares + actor)',
  })
  async hold(
    @Req() req: PartnerAuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(holdSlotSchema)) body: HoldSlotInput,
  ) {
    return this.idempotency.execute({
      scope: `partner:${req.partnerClient!.id}:hold`,
      idempotencyKey,
      payload: body,
      statusCode: 201,
      run: () =>
        this.bookingsUseCase.holdSlot(body, BookingSource.CRICECO_APP, req.partnerClient!.id),
    });
  }

  @Post(':id/receipt-presign')
  @ApiOperation({ summary: 'Get S3 presigned URL to upload payment receipt from partner app' })
  async presignReceipt(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Body(new ZodValidationPipe(presignUploadSchema)) body: { contentType: string },
  ) {
    return this.bookingsUseCase.presignReceiptUpload(
      bookingId,
      body.contentType,
      req.partnerClient!.id,
    );
  }

  @Post(':id/submit-payment')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional unique retry key so retries return the original submission result.',
  })
  @ApiOperation({
    summary:
      'Submit payment proof (single or per-club payerRef on 2-club split bookings) with optional actor identity',
  })
  async submitPayment(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(submitPaymentProofSchema)) body: SubmitPaymentProofInput,
  ) {
    return this.idempotency.execute({
      scope: `partner:${req.partnerClient!.id}:submit:${bookingId}`,
      idempotencyKey,
      payload: body,
      statusCode: 201,
      run: () =>
        this.bookingsUseCase.submitPaymentProof(bookingId, body, req.partnerClient!.id),
    });
  }

  @Get('by-external-ref/:externalRefId')
  @ApiOperation({
    summary:
      'Query latest active (or most recent) booking status by partner externalRefId (e.g. CricEco matchId)',
  })
  async getByExternalRef(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('externalRefId') externalRefId: string,
  ) {
    return this.bookingsUseCase.getPartnerBooking({
      apiClientId: req.partnerClient!.id,
      externalRefId,
    });
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Get real-time booking status, per-payer payments[], refunds[], cancellation attribution, and actors',
  })
  async getById(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
  ) {
    return this.bookingsUseCase.getPartnerBooking({
      apiClientId: req.partnerClient!.id,
      bookingId,
    });
  }

  @Get(':id/cancel-quote')
  @ApiOperation({
    summary:
      'Preview exact per-club cancellation fee and net refund (Option A: 0% >= 24h, 20% split 50/50 + odd PKR 1 to challenger < 24h on confirmed bookings)',
  })
  async cancelQuote(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
  ) {
    return this.bookingsUseCase.getPartnerCancelQuote(req.partnerClient!.id, bookingId);
  }

  @Post(':id/cancel')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional unique retry key so retries return the original cancellation result.',
  })
  @ApiOperation({
    summary: 'Cancel a partner booking, release slot, void commission, and queue pending refunds',
  })
  async cancel(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id', new UuidParamPipe('bookingId')) bookingId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: CancelBookingInput,
  ) {
    return this.idempotency.execute({
      scope: `partner:${req.partnerClient!.id}:cancel:${bookingId}`,
      idempotencyKey,
      payload: body,
      statusCode: 201,
      run: () =>
        this.bookingsUseCase.cancelPartnerBooking(req.partnerClient!.id, bookingId, body),
    });
  }
}
