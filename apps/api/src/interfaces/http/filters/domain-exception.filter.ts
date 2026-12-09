import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Response, Request } from 'express';
import { DomainError } from '../../../domain/errors/domain.error';

@Catch(DomainError)
export class DomainExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(DomainExceptionFilter.name);

  catch(exception: DomainError, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status = exception.httpStatus || HttpStatus.BAD_REQUEST;
    this.logger.warn(`${exception.code} on ${request.method} ${request.url}: ${exception.message}`);

    response.status(status).json({
      error: {
        code: exception.code,
        message: exception.message,
        ...(exception.details ? { details: exception.details } : {}),
      },
      path: request.url,
      timestamp: new Date().toISOString(),
    });
  }
}
