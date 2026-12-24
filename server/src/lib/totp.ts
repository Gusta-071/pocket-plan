import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Códigos de uso único baseados em tempo, TOTP (RFC 6238), para a verificação em duas etapas (RN-84b).
 * Funções puras: o "agora" é sempre recebido, nunca lido do relógio.
 */

export const TOTP_PERIOD_SECONDS = 30;
const DIGITS = 6;
/** Intervalos aceitos antes e depois do atual, para tolerar relógios um pouco fora (RN-84b). */
const DRIFT_STEPS = 1;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Chave base32 inválida');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Chave nova de 160 bits, em base32, como os apps autenticadores esperam. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** Número do intervalo de 30 s que contém o instante (em milissegundos). */
export function totpStepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

/** Código de 6 dígitos de um intervalo (HOTP, RFC 4226, com HMAC-SHA1). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(binary).padStart(DIGITS, '0');
}

/**
 * Confere um código. Devolve o intervalo a que ele pertence, ou `null` se não vale.
 * Códigos de intervalos até `lastUsedStep` (inclusive) são recusados: cada código vale uma vez (RN-84b).
 */
export function verifyTotp(secret: string, code: string, nowMs: number, lastUsedStep: number | null = null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStepAt(nowMs);
  for (let step = current - DRIFT_STEPS; step <= current + DRIFT_STEPS; step++) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** Endereço `otpauth://` que o app autenticador lê pelo QR code ou pelo link (RN-84a). */
export function totpUri(secret: string, accountEmail: string, issuer = 'Pocket Plan'): string {
  const label = encodeURIComponent(`${issuer}:${accountEmail}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(TOTP_PERIOD_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}
