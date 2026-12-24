import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { isProduction } from './config.js';

/**
 * Criptografia de segredos guardados no banco, como a chave do autenticador (RN-84a): AES-256-GCM,
 * que também detecta qualquer alteração no texto guardado. Formato: `v1.<iv>.<tag>.<texto cifrado>`, em base64url.
 */

const VERSION = 'v1';

/** Chave de 32 bytes do ambiente (`ENCRYPTION_KEY`, em base64). Em produção é obrigatória (RN-78). */
export function encryptionKey(value: string | undefined = process.env.ENCRYPTION_KEY): Buffer {
  if (value) {
    const key = Buffer.from(value, 'base64');
    if (key.length !== 32) throw new Error('ENCRYPTION_KEY precisa ter 32 bytes em base64.');
    return key;
  }
  if (isProduction()) throw new Error('ENCRYPTION_KEY é obrigatória em produção.');
  // Só em desenvolvimento e nos testes: uma chave fixa, para o app funcionar sem configuração.
  return createHash('sha256').update('pocket-plan-chave-de-desenvolvimento').digest();
}

export function encryptSecret(plain: string, key: Buffer = encryptionKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

export function decryptSecret(sealed: string, key: Buffer = encryptionKey()): string {
  const [version, iv, tag, encrypted] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || encrypted === undefined) throw new Error('Segredo em formato desconhecido.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}
