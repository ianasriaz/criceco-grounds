import { PipeTransform } from '@nestjs/common';
import { ValidationDomainError } from '../../../domain/errors/domain.error';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class UuidParamPipe implements PipeTransform<string, string> {
  constructor(private readonly fieldName = 'id') {}

  transform(value: string): string {
    const trimmed = String(value ?? '').trim();
    if (!UUID_REGEX.test(trimmed)) {
      throw new ValidationDomainError(`Invalid ${this.fieldName}: must be a valid UUID.`);
    }
    return trimmed;
  }
}
