import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { DomainExceptionFilter } from './interfaces/http/filters/domain-exception.filter';

function hydrateDatabaseUrlFromAwsSecret(): void {
  if (process.env.DATABASE_URL || !process.env.DB_CREDENTIALS_JSON) return;
  const creds = JSON.parse(process.env.DB_CREDENTIALS_JSON) as {
    username: string;
    password: string;
    host: string;
    port: number;
    dbname: string;
  };
  process.env.DATABASE_URL = `postgresql://${encodeURIComponent(creds.username)}:${encodeURIComponent(creds.password)}@${creds.host}:${creds.port}/${creds.dbname}?sslmode=require`;
}

async function bootstrap() {
  hydrateDatabaseUrlFromAwsSecret();
  const app = await NestFactory.create(AppModule);
  const logger = new Logger('Bootstrap');

  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:3000').split(',').map((s) => s.trim()),
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new DomainExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('CricEco Ground Management & Booking API')
    .setDescription(
      'Standalone AWS Microservice for cricket ground onboarding, dynamic slots & pricing, manual payment verification, Ground Owner approvals, and CricEco Partner Sync.',
    )
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'cognito-jwt')
    .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'partner-api-key')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  logger.log(`CricEco Ground API listening on http://localhost:${port}/api/v1`);
  logger.log(`OpenAPI / Swagger UI available at http://localhost:${port}/api/docs`);
}

bootstrap();
