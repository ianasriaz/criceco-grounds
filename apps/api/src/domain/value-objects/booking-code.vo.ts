import * as crypto from 'crypto';

// Unambiguous Crockford-like 32-character alphabet (no 0/O/1/I) matching criceco's club join code discipline.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomSegment(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return out;
}

export function generateBookingCode(): string {
  return `CEG-${randomSegment(6)}`;
}

export function generateApplicationTrackingCode(): string {
  return `APP-${randomSegment(6)}`;
}
