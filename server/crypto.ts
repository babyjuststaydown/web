import crypto from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const derived = crypto.scryptSync(password, salt, expected.length, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function validateUsername(raw: unknown): { valid: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { valid: false, value: '', error: 'Username is required.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 32) {
    return { valid: false, value: '', error: 'Username must be between 3 and 32 characters.' };
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return {
      valid: false,
      value: '',
      error: 'Username may only contain letters, numbers, underscores, and hyphens.',
    };
  }
  return { valid: true, value: trimmed };
}

export function validatePassword(raw: unknown): { valid: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { valid: false, value: '', error: 'Password is required.' };
  }
  if (raw.length < 8 || raw.length > 128) {
    return { valid: false, value: '', error: 'Password must be between 8 and 128 characters.' };
  }
  return { valid: true, value: raw };
}

export function validateLicenseKey(raw: unknown): { valid: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { valid: false, value: '', error: 'License key is required.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 6 || trimmed.length > 128) {
    return { valid: false, value: '', error: 'License key must be between 6 and 128 characters.' };
  }
  if (/\s/.test(trimmed)) {
    return { valid: false, value: '', error: 'License key cannot contain whitespace.' };
  }
  return { valid: true, value: trimmed };
}

export function validateDiscordUrl(raw: unknown): { valid: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { valid: false, value: '', error: 'Discord link must be a string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, value: '' };
  }
  if (trimmed.length > 300) {
    return { valid: false, value: '', error: 'Discord link must be 300 characters or fewer.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, value: '', error: 'Discord link must start with https:// or http://.' };
    }
    return { valid: true, value: parsed.toString() };
  } catch {
    return { valid: false, value: '', error: 'Please enter a valid Discord URL (e.g. https://discord.gg/...).' };
  }
}
