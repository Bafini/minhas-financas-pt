/**
 * Password protection of a backup file. Everything here runs on the device (Web Crypto);
 * the password and the derived key never leave this module.
 *
 * AES-256-GCM, key from PBKDF2-HMAC-SHA-256 with a random 16-byte salt and a fresh 12-byte IV per file.
 * The envelope carries only what is needed to decrypt: versions, KDF parameters, salt, IV, ciphertext.
 */
import { z } from 'zod';

export const ENVELOPE_FORMAT = 'minhas-financas-backup-encrypted';
export const ENVELOPE_VERSION = '1.0.0';
export const PBKDF2_ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 5_000_000;

export class WrongPasswordError extends Error {
  constructor() { super('Palavra-passe incorreta ou ficheiro danificado.'); }
}
export class EnvelopeError extends Error {}

const envelopeSchema = z.object({
  format: z.literal(ENVELOPE_FORMAT),
  envelope_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  cipher: z.literal('AES-256-GCM'),
  kdf: z.object({
    name: z.literal('PBKDF2'), hash: z.literal('SHA-256'),
    iterations: z.number().int().min(MIN_ITERATIONS).max(MAX_ITERATIONS),
    salt: z.string().min(16),
  }).strict(),
  iv: z.string().min(12),
  ciphertext: z.string().min(1),
}).strict();
export type Envelope = z.infer<typeof envelopeSchema>;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64: string): Uint8Array {
  let s: string;
  try { s = atob(b64); } catch { throw new EnvelopeError('O ficheiro cifrado está danificado.'); }
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password) as BufferSource, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptBytes(plain: Uint8Array, password: string, iterations = PBKDF2_ITERATIONS): Promise<Envelope> {
  if (!password) throw new EnvelopeError('É necessária uma palavra-passe.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain as BufferSource));
  return {
    format: ENVELOPE_FORMAT, envelope_version: ENVELOPE_VERSION, cipher: 'AES-256-GCM',
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
    iv: toBase64(iv), ciphertext: toBase64(cipher),
  };
}

export function parseEnvelope(raw: unknown): Envelope {
  const major = Number(String((raw as any)?.envelope_version ?? '').split('.')[0]);
  if (Number.isFinite(major) && major > Number(ENVELOPE_VERSION.split('.')[0])) {
    throw new EnvelopeError('Este ficheiro foi cifrado por uma versão mais recente da aplicação.');
  }
  const r = envelopeSchema.safeParse(raw);
  if (!r.success) throw new EnvelopeError('O ficheiro cifrado não tem o formato esperado.');
  return r.data;
}

export async function decryptEnvelope(envelope: Envelope, password: string): Promise<Uint8Array> {
  const key = await deriveKey(password, fromBase64(envelope.kdf.salt), envelope.kdf.iterations);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(envelope.iv) as BufferSource }, key, fromBase64(envelope.ciphertext) as BufferSource));
  } catch {
    // AES-GCM authenticates the content: a wrong password and a tampered file fail the same way.
    throw new WrongPasswordError();
  }
}

export const isEnvelope = (raw: unknown): boolean =>
  !!raw && typeof raw === 'object' && (raw as any).format === ENVELOPE_FORMAT;
