import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  BookingSource,
  HoldSlotInput,
  holdSlotSchema,
  presignUploadSchema,
  SubmitPaymentProofInput,
  submitPaymentProofSchema,
} from '@criceco/shared';
import { BookingsUseCase } from '../../../application/use-cases/bookings/bookings.use-case';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Public - Bookings')
@Controller('public/bookings')
export class PublicBookingsController {
  constructor(private readonly bookingsUseCase: BookingsUseCase) {}

  @Post('hold')
  @ApiOperation({
    summary: 'Atomically hold a cricket ground slot for 30 minutes (web_direct)',
  })
  async hold(@Body(new ZodValidationPipe(holdSlotSchema)) body: HoldSlotInput) {
    return this.bookingsUseCase.holdSlot(body, BookingSource.WEB_DIRECT);
  }

  @Post(':id/receipt-presign')
  @ApiOperation({ summary: 'Get private S3 presigned URL to upload payment transfer receipt' })
  async presignReceipt(
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(presignUploadSchema)) body: { contentType: string },
  ) {
    return this.bookingsUseCase.presignReceiptUpload(bookingId, body.contentType);
  }

  @Post(':id/submit-payment')
  @ApiOperation({
    summary: 'Submit transfer receipt + unique Transaction ID (or Pay-at-Ground) for owner verification',
  })
  async submitPayment(
    @Param('id') bookingId: string,
    @Body(new ZodValidationPipe(submitPaymentProofSchema)) body: SubmitPaymentProofInput,
  ) {
    return this.bookingsUseCase.submitPaymentProof(bookingId, body);
  }

  @Get('track/:bookingCode')
  @ApiOperation({ summary: 'Look up public booking status & confirmation slip by booking code' })
  async track(@Param('bookingCode') bookingCode: string) {
    return this.bookingsUseCase.trackByBookingCode(bookingCode);
  }
}
