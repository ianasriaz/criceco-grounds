import * as crypto from 'crypto';

/**
 * Signs an outbound CricEco Partner Sync webhook payload using HMAC-SHA256.
 * Signature input format: `${timestampSec}.${rawBody}`.
 */
export function signWebhookPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(params: {
  secret: string;
  timestampSec: number;
  rawBody: string;
  signatureHeader: string;
  nowSec?: number;
  maxSkewSec?: number;
}): boolean {
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkewSec = params.maxSkewSec ?? 300;
  if (Math.abs(nowSec - params.timestampSec) > maxSkewSec) {
    return false;
  }

  const expected = signWebhookPayload(params.secret, params.timestampSec, params.rawBody);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(params.signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
