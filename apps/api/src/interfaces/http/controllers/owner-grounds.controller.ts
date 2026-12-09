import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateGroundInput,
  createGroundSchema,
  CreateSlotOverrideInput,
  createSlotOverrideSchema,
  OwnerPaymentAccount,
  presignUploadSchema,
  putSlotTemplatesSchema,
  registerGroundPhotoSchema,
  SlotTemplateInput,
  UpdateGroundInput,
  updateGroundSchema,
  updatePaymentAccountsSchema,
  UserRole,
} from '@criceco/shared';
import { AuthenticatedPrincipal } from '../../../application/ports/auth.port';
import { OwnerGroundsUseCase } from '../../../application/use-cases/owner/owner-grounds.use-case';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser, Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/roles.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Ground Owner Portal')
@ApiBearerAuth()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.GROUND_OWNER)
@Controller('owner')
export class OwnerGroundsController {
  constructor(private readonly ownerGroundsUseCase: OwnerGroundsUseCase) {}

  @Get('profile/payment-accounts')
  @ApiOperation({ summary: 'Get owner JazzCash, EasyPaisa, Raast & Bank IBAN payout accounts' })
  async getPaymentAccounts(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ownerGroundsUseCase.getPaymentAccounts(user);
  }

  @Patch('profile/payment-accounts')
  @ApiOperation({ summary: 'Update owner payout accounts shown to bookers during slot checkout' })
  async updatePaymentAccounts(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(updatePaymentAccountsSchema))
    body: { paymentAccounts: OwnerPaymentAccount[] },
  ) {
    return this.ownerGroundsUseCase.updatePaymentAccounts(user, body.paymentAccounts);
  }

  @Get('grounds')
  @ApiOperation({ summary: 'List cricket grounds owned by the authenticated ground owner' })
  async listGrounds(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.ownerGroundsUseCase.listMyGrounds(user);
  }

  @Post('grounds')
  @ApiOperation({ summary: 'Create a new cricket ground listing (starts as draft)' })
  async createGround(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createGroundSchema)) body: CreateGroundInput,
  ) {
    return this.ownerGroundsUseCase.createGround(user, body);
  }

  @Get('grounds/:id')
  @ApiOperation({ summary: 'Get full owned ground details, S3 photos, slot templates & overrides' })
  async getGround(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.ownerGroundsUseCase.getMyGround(user, id);
  }

  @Patch('grounds/:id')
  @ApiOperation({ summary: 'Update ground details, payment policy, or publish/unpublish' })
  async updateGround(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateGroundSchema)) body: UpdateGroundInput,
  ) {
    return this.ownerGroundsUseCase.updateGround(user, id, body);
  }

  @Post('grounds/:id/photos/presign')
  @ApiOperation({ summary: 'Generate S3 presigned URL for direct ground photo upload' })
  async presignPhoto(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(presignUploadSchema)) body: { contentType: string },
  ) {
    return this.ownerGroundsUseCase.presignPhotoUpload(user, id, body.contentType);
  }

  @Post('grounds/:id/photos')
  @ApiOperation({ summary: 'Register uploaded S3 ground photo in gallery' })
  async registerPhoto(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(registerGroundPhotoSchema))
    body: { s3Key: string; isCover?: boolean },
  ) {
    return this.ownerGroundsUseCase.registerPhoto(user, id, body.s3Key, body.isCover);
  }

  @Patch('grounds/:id/photos/:photoId/cover')
  @ApiOperation({ summary: 'Set cover photo for a ground' })
  async setCover(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Param('photoId') photoId: string,
  ) {
    return this.ownerGroundsUseCase.setCoverPhoto(user, id, photoId);
  }

  @Delete('grounds/:id/photos/:photoId')
  @ApiOperation({ summary: 'Delete a ground photo from DB and S3' })
  async deletePhoto(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Param('photoId') photoId: string,
  ) {
    return this.ownerGroundsUseCase.deletePhoto(user, id, photoId);
  }

  @Get('grounds/:id/slot-templates')
  @ApiOperation({ summary: 'Get weekly recurring slot templates and prices' })
  async getSlotTemplates(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.ownerGroundsUseCase.getSlotTemplates(user, id);
  }

  @Put('grounds/:id/slot-templates')
  @ApiOperation({ summary: 'Replace weekly recurring slot templates with overlap validation' })
  async replaceSlotTemplates(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(putSlotTemplatesSchema)) body: { slots: SlotTemplateInput[] },
  ) {
    return this.ownerGroundsUseCase.replaceSlotTemplates(user, id, body.slots);
  }

  @Get('grounds/:id/slot-overrides')
  @ApiOperation({ summary: 'List date overrides (maintenance, blocks, holiday pricing)' })
  async listOverrides(@CurrentUser() user: AuthenticatedPrincipal, @Param('id') id: string) {
    return this.ownerGroundsUseCase.listSlotOverrides(user, id);
  }

  @Post('grounds/:id/slot-overrides')
  @ApiOperation({ summary: 'Create a date block, maintenance window, or special price override' })
  async createOverride(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createSlotOverrideSchema)) body: CreateSlotOverrideInput,
  ) {
    return this.ownerGroundsUseCase.createSlotOverride(user, id, body);
  }

  @Delete('grounds/:id/slot-overrides/:overrideId')
  @ApiOperation({ summary: 'Delete a date override' })
  async deleteOverride(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Param('overrideId') overrideId: string,
  ) {
    return this.ownerGroundsUseCase.deleteSlotOverride(user, id, overrideId);
  }
}
