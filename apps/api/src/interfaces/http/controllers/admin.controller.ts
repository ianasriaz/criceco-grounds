import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  adminUpdateGroundStatusSchema,
  ApplicationStatus,
  GroundStatus,
  rejectWithReasonSchema,
  UserRole,
} from '@criceco/shared';
import { AuthenticatedPrincipal } from '../../../application/ports/auth.port';
import { AdminUseCase } from '../../../application/use-cases/admin/admin.use-case';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser, Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/roles.guard';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Admin Console')
@ApiBearerAuth()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminUseCase: AdminUseCase) {}

  @Get('overview')
  @ApiOperation({ summary: 'National CricEco Grounds KPIs and monthly commission summary' })
  async overview() {
    return this.adminUseCase.getOverview();
  }

  @Get('applications')
  @ApiQuery({ name: 'status', required: false, enum: ApplicationStatus })
  @ApiOperation({ summary: 'List Ground Owner applications with signed S3 document previews' })
  async listApplications(@Query('status') status?: ApplicationStatus) {
    return this.adminUseCase.listApplications(status);
  }

  @Post('applications/:id/approve')
  @ApiOperation({ summary: 'Approve application, provision Cognito ground_owner user & email credentials' })
  async approveApplication(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedPrincipal,
  ) {
    return this.adminUseCase.approveApplication(id, admin.sub);
  }

  @Post('applications/:id/reject')
  @ApiOperation({ summary: 'Reject Ground Owner application with reason' })
  async rejectApplication(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(rejectWithReasonSchema)) body: { reason: string },
  ) {
    return this.adminUseCase.rejectApplication(id, admin.sub, body.reason);
  }

  @Get('grounds')
  @ApiQuery({ name: 'status', required: false, enum: GroundStatus })
  @ApiOperation({ summary: 'List all cricket grounds nationwide for admin moderation' })
  async listGrounds(@Query('status') status?: GroundStatus) {
    return this.adminUseCase.listGrounds(status);
  }

  @Patch('grounds/:id/status')
  @ApiOperation({ summary: 'Moderate ground status (active, draft, suspended)' })
  async updateGroundStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminUpdateGroundStatusSchema)) body: { status: GroundStatus },
  ) {
    return this.adminUseCase.updateGroundStatus(id, body.status);
  }
}
