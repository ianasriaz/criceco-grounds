import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthProviderPort } from '../../../application/ports/auth.port';
import { MailerPort } from '../../../application/ports/mailer.port';
import { StoragePort } from '../../../application/ports/storage.port';
import { PORT_TOKENS } from '../../../application/ports/tokens';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.AUTH_PROVIDER) private readonly auth: AuthProviderPort,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
    @Inject(PORT_TOKENS.MAILER) private readonly mailer: MailerPort,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Service & PostgreSQL connectivity health check' })
  async check() {
    const dbHealthy = await this.prisma.isHealthy();
    return {
      status: dbHealthy ? 'ok' : 'degraded',
      service: 'criceco-ground-api',
      version: '0.1.0',
      database: dbHealthy ? 'connected' : 'disconnected',
      drivers: {
        auth: this.auth.driver,
        storage: this.storage.driver,
        mail: this.mailer.driver,
      },
      timestamp: new Date().toISOString(),
    };
  }
}
