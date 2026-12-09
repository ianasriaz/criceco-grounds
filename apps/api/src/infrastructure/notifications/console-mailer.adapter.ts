import { Injectable, Logger } from '@nestjs/common';
import { MailerPort, SendEmailInput } from '../../application/ports/mailer.port';

/**
 * Local-dev email adapter (MAIL_DRIVER=console).
 * Replaced transparently by SesMailerAdapter when MAIL_DRIVER=ses.
 */
@Injectable()
export class ConsoleMailerAdapter implements MailerPort {
  readonly driver = 'console' as const;
  private readonly logger = new Logger(ConsoleMailerAdapter.name);

  async send(input: SendEmailInput): Promise<void> {
    this.logger.log(`[LOCAL MAIL] To=${input.to} | Subject="${input.subject}"`);
  }
}
