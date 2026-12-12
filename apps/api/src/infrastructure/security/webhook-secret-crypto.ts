import * as crypto from 'crypto';

const ENC_PREFIX = 'enc:v1:';

function deriveKey(rawSecret: string): Buffer {
  return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
}

/**
 * Encrypts partner webhook signing secrets at rest using AES-256-GCM.
 * Backward-compatible: legacy plaintext "whsec_..." rows still decrypt cleanly until rotated.
 */
export function encryptWebhookSecret(plainSecret: string, masterKey: string): string {
  const key = deriveKey(masterKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainSecret, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptWebhookSecret(storedValue: string | null | undefined, masterKey: string): string | null {
  if (!storedValue) return null;
  if (!storedValue.startsWith(ENC_PREFIX)) {
    // Legacy plaintext row prior to encryption rollout
    return storedValue;
  }
  const rest = storedValue.slice(ENC_PREFIX.length);
  const [ivHex, tagHex, dataHex] = rest.split(':');
  if (!ivHex || !tagHex || !dataHex) return null;

  const key = deriveKey(masterKey);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
