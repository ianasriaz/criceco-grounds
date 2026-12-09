import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateGroundApplicationInput,
  createGroundApplicationSchema,
  presignUploadSchema,
} from '@criceco/shared';
import { OnboardingUseCase } from '../../../application/use-cases/onboarding/onboarding.use-case';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Public - Owner Onboarding')
@Controller('public/applications')
export class PublicApplicationsController {
  constructor(private readonly onboardingUseCase: OnboardingUseCase) {}

  @Post('presign-doc')
  @ApiOperation({ summary: 'Generate S3 presigned URL to upload CNIC or ground ownership proof' })
  async presignDoc(
    @Body(new ZodValidationPipe(presignUploadSchema)) body: { contentType: string },
  ) {
    return this.onboardingUseCase.presignDocumentUpload(body.contentType);
  }

  @Post()
  @ApiOperation({ summary: 'Submit a Ground Owner registration application' })
  async submit(
    @Body(new ZodValidationPipe(createGroundApplicationSchema))
    body: CreateGroundApplicationInput,
  ) {
    return this.onboardingUseCase.submitApplication(body);
  }

  @Get(':trackingCode')
  @ApiOperation({ summary: 'Look up onboarding application status by tracking code' })
  async status(@Param('trackingCode') trackingCode: string) {
    return this.onboardingUseCase.getStatusByTrackingCode(trackingCode);
  }
}
