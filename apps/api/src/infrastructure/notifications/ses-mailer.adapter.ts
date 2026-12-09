import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailerPort, SendEmailInput } from '../../application/ports/mailer.port';

@Injectable()
export class SesMailerAdapter implements MailerPort {
  readonly driver = 'ses' as const;
  private readonly logger = new Logger(SesMailerAdapter.name);
  private readonly client: SESv2Client;
  private readonly fromEmail: string;

  constructor(private readonly config: ConfigService) {
    const region = this.config.get<string>('AWS_REGION') ?? 'us-east-1';
    this.fromEmail = this.config.get<string>('SES_FROM_EMAIL') ?? 'no-reply@criceco.pk';
    this.client = new SESv2Client({ region });
  }

  async send(input: SendEmailInput): Promise<void> {
    try {
      await this.client.send(
        new SendEmailCommand({
          FromEmailAddress: this.fromEmail,
          Destination: { ToAddresses: [input.to] },
          Content: {
            Simple: {
              Subject: { Data: input.subject, Charset: 'UTF-8' },
              Body: {
                Text: { Data: input.text, Charset: 'UTF-8' },
                ...(input.html ? { Html: { Data: input.html, Charset: 'UTF-8' } } : {}),
              },
            },
          },
        }),
      );
      this.logger.log(`Sent SES email to ${input.to}: "${input.subject}"`);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.logger.error(`SES delivery failed for ${input.to}: ${errMsg}`);
      throw err;
    }
  }
}
