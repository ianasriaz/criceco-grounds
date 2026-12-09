import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  BookingSource,
  cancelBookingSchema,
  HoldSlotInput,
  holdSlotSchema,
  presignUploadSchema,
  SubmitPaymentProofInput,
  submitPaymentProofSchema,
} from '@criceco/shared';
import { BookingsUseCase } from '../../../application/use-cases/bookings/bookings.use-case';
import {
  PartnerApiKeyGuard,
  PartnerAuthenticatedRequest,
} from '../auth/partner-api-key.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Partner Sync API (CricEco Mobile App)')
@ApiHeader({ name: 'X-Client-Id', required: true, description: 'Partner clientId (e.g. criceco-mobile-app)' })
@ApiHeader({ name: 'X-API-Key', required: true, description: 'Partner API key issued from Admin Console' })
@UseGuards(PartnerApiKeyGuard)
@Controller('integration/bookings')
export class PartnerIntegrationController {
  constructor(private readonly bookingsUseCase: BookingsUseCase) {}

  @Post('hold')
  @ApiOperation({
    summary: 'Atomically hold a slot for 30 min from CricEco Mobile App (source = criceco_app)',
  })
  async hold(
    @Req() req: PartnerAuthenticatedRequest,
    @Body(new ZodValidationPipe(holdSlotSchema)) body: HoldSlotInput,
  ) {
    return this.bookingsUseCase.holdSlot(
      body,
      BookingSource.CRICECO_APP,
      req.partnerClient!.id,
    );
  }

  @Post(':id/receipt-presign')
  @ApiOperation({ summary: 'Get S3 presigned URL to upload payment receipt from partner app' })
  async presignReceipt(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(presignUploadSchema)) body: { contentType: string },
  ) {
    return this.bookingsUseCase.presignReceiptUpload(
      bookingId,
      body.contentType,
      req.partnerClient!.id,
    );
  }

  @Post(':id/submit-payment')
  @ApiOperation({
    summary: 'Submit manual receipt proof or partner_verified reference for owner approval',
  })
  async submitPayment(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(submitPaymentProofSchema)) body: SubmitPaymentProofInput,
  ) {
    return this.bookingsUseCase.submitPaymentProof(
      bookingId,
      body,
      req.partnerClient!.id,
    );
  }

  @Get('by-external-ref/:externalRefId')
  @ApiOperation({ summary: 'Query booking status by partner externalRefId (e.g. CricEco matchId)' })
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
  @ApiOperation({ summary: 'Get real-time booking and payment verification status' })
  async getById(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id') bookingId: string,
  ) {
    return this.bookingsUseCase.getPartnerBooking({
      apiClientId: req.partnerClient!.id,
      bookingId,
    });
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a partner booking and release the slot' })
  async cancel(
    @Req() req: PartnerAuthenticatedRequest,
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: { reason: string },
  ) {
    return this.bookingsUseCase.cancelPartnerBooking(
      req.partnerClient!.id,
      bookingId,
      body.reason,
    );
  }
}
