/**
 * Canonical JSON ("sorted-keys-json-v1") and SHA-256.
 *
 * Rules: UTF-8; object keys sorted by Unicode code point; no whitespace; arrays keep their order;
 * strings escaped as JSON.stringify does; numbers must be finite and are written without exponent
 * and without trailing zeros. Identical to backup_private.canon() in the database.
 */

export class CanonicalError extends Error {}

function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  const ia = a[Symbol.iterator](), ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next(), y = ib.next();
    if (x.done) return y.done ? 0 : -1;
    if (y.done) return 1;
    const cx = x.value.codePointAt(0)!, cy = y.value.codePointAt(0)!;
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
}

function canonicalNumber(n: number): string {
  if (!Number.isFinite(n)) throw new CanonicalError('Número não suportado no formato de cópia.');
  if (Object.is(n, -0)) return '0';
  const s = String(n);
  if (/e/i.test(s) || (Number.isInteger(n) && !Number.isSafeInteger(n))) {
    throw new CanonicalError(`Número não suportado no formato de cópia: ${s}`);
  }
  return s;
}

export function canonicalJson(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  switch (typeof v) {
    case 'boolean': return v ? 'true' : 'false';
    case 'number': return canonicalNumber(v);
    case 'string': return JSON.stringify(v);
    case 'object': {
      if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).filter(k => o[k] !== undefined).sort(compareCodePoints);
      return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(o[k])).join(',') + '}';
    }
    default: throw new CanonicalError('Valor não suportado no formato de cópia.');
  }
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
export const utf8 = (s: string) => new TextEncoder().encode(s);

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? utf8(input) : input;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  let out = '';
  for (let i = 0; i < digest.length; i++) out += HEX[digest[i]];
  return out;
}
