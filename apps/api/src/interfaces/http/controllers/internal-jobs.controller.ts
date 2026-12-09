import { Controller, Post, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InternalJobsUseCase } from '../../../application/use-cases/internal/internal-jobs.use-case';
import { InternalJobGuard } from '../auth/internal-job.guard';

@ApiTags('Internal Workers (EventBridge Scheduler)')
@ApiHeader({ name: 'X-Internal-Job-Secret', required: true })
@UseGuards(InternalJobGuard)
@Controller('internal/jobs')
export class InternalJobsController {
  constructor(private readonly jobs: InternalJobsUseCase) {}

  @Post('expire-stale')
  @ApiOperation({ summary: 'Expire stale 30-min holds and overdue owner approvals' })
  async expireStale() {
    return this.jobs.expireStaleBookings();
  }

  @Post('dispatch-outbox')
  @ApiOperation({ summary: 'Deliver pending SES emails and HMAC-SHA256 partner webhooks' })
  async dispatchOutbox() {
    return this.jobs.dispatchOutbox();
  }
}
