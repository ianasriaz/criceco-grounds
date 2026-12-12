import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { PORT_TOKENS } from './application/ports/tokens';
import { AdminOperationsUseCase } from './application/use-cases/admin/admin-operations.use-case';
import { AdminUseCase } from './application/use-cases/admin/admin.use-case';
import { BookingsUseCase } from './application/use-cases/bookings/bookings.use-case';
import { SearchCitiesUseCase } from './application/use-cases/cities/search-cities.use-case';
import { InternalJobsUseCase } from './application/use-cases/internal/internal-jobs.use-case';
import { OnboardingUseCase } from './application/use-cases/onboarding/onboarding.use-case';
import { OwnerBookingsUseCase } from './application/use-cases/owner/owner-bookings.use-case';
import { OwnerGroundsUseCase } from './application/use-cases/owner/owner-grounds.use-case';
import { PublicGroundsUseCase } from './application/use-cases/public/public-grounds.use-case';
import { CognitoAuthAdapter } from './infrastructure/auth/cognito-auth.adapter';
import { LocalAuthAdapter } from './infrastructure/auth/local-auth.adapter';
import { ConsoleMailerAdapter } from './infrastructure/notifications/console-mailer.adapter';
import { SesMailerAdapter } from './infrastructure/notifications/ses-mailer.adapter';
import { IdempotencyService } from './infrastructure/persistence/idempotency.service';
import { PrismaCityRepository } from './infrastructure/persistence/prisma-city.repository';
import { PrismaService } from './infrastructure/persistence/prisma.service';
import { LocalStorageAdapter } from './infrastructure/storage/local-storage.adapter';
import { S3PresignedStorageAdapter } from './infrastructure/storage/s3-storage.adapter';
import { AuthGuard } from './interfaces/http/auth/auth.guard';
import { InternalJobGuard } from './interfaces/http/auth/internal-job.guard';
import { PartnerApiKeyGuard } from './interfaces/http/auth/partner-api-key.guard';
import { RolesGuard } from './interfaces/http/auth/roles.guard';
import { RateLimitGuard } from './interfaces/http/guards/rate-limit.guard';
import { AdminOperationsController } from './interfaces/http/controllers/admin-operations.controller';
import { AdminController } from './interfaces/http/controllers/admin.controller';
import { AuthController } from './interfaces/http/controllers/auth.controller';
import { HealthController } from './interfaces/http/controllers/health.controller';
import { InternalJobsController } from './interfaces/http/controllers/internal-jobs.controller';
import { OwnerBookingsController } from './interfaces/http/controllers/owner-bookings.controller';
import { OwnerGroundsController } from './interfaces/http/controllers/owner-grounds.controller';
import { PartnerIntegrationController } from './interfaces/http/controllers/partner-integration.controller';
import { PublicApplicationsController } from './interfaces/http/controllers/public-applications.controller';
import { PublicBookingsController } from './interfaces/http/controllers/public-bookings.controller';
import { PublicCitiesController } from './interfaces/http/controllers/public-cities.controller';
import { PublicGroundsController } from './interfaces/http/controllers/public-grounds.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),
  ],
  controllers: [
    HealthController,
    AuthController,
    PublicCitiesController,
    PublicApplicationsController,
    PublicGroundsController,
    PublicBookingsController,
    PartnerIntegrationController,
    OwnerGroundsController,
    OwnerBookingsController,
    AdminController,
    AdminOperationsController,
    InternalJobsController,
  ],
  providers: [
    PrismaService,
    IdempotencyService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    AuthGuard,
    RolesGuard,
    PartnerApiKeyGuard,
    InternalJobGuard,
    SearchCitiesUseCase,
    OnboardingUseCase,
    AdminUseCase,
    AdminOperationsUseCase,
    OwnerGroundsUseCase,
    OwnerBookingsUseCase,
    PublicGroundsUseCase,
    BookingsUseCase,
    InternalJobsUseCase,
    { provide: PORT_TOKENS.CITY_REPOSITORY, useClass: PrismaCityRepository },
    {
      provide: PORT_TOKENS.AUTH_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const driver = config.get<string>('AUTH_DRIVER') ?? 'local';
        return driver === 'cognito' ? new CognitoAuthAdapter(config) : new LocalAuthAdapter(config);
      },
    },
    {
      provide: PORT_TOKENS.STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const driver = config.get<string>('STORAGE_DRIVER') ?? 'local';
        return driver === 's3'
          ? new S3PresignedStorageAdapter(config)
          : new LocalStorageAdapter();
      },
    },
    {
      provide: PORT_TOKENS.MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const driver = config.get<string>('MAIL_DRIVER') ?? 'console';
        return driver === 'ses' ? new SesMailerAdapter(config) : new ConsoleMailerAdapter();
      },
    },
  ],
})
export class AppModule {}
