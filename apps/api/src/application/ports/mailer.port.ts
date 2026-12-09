export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Hexagonal port for transactional email delivery (owner credentials, booking confirmations).
 * Local Dev -> ConsoleMailerAdapter · AWS Prod -> SesMailerAdapter.
 */
export interface MailerPort {
  readonly driver: 'console' | 'ses';
  send(input: SendEmailInput): Promise<void>;
}
