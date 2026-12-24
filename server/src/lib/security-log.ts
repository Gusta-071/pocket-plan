import type { Request } from 'express';

/** `ana@example.com` → `a***@example.com`. Não revela o e-mail inteiro nos registros (RN-79). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

/**
 * Registra um evento de segurança numa linha JSON (RN-79): data, tipo, IP e, se houver, o e-mail mascarado.
 * Nunca recebe senhas, códigos ou cookies. Silencioso nos testes.
 */
export function logSecurityEvent(event: string, req: Request, email?: unknown): void {
  if (process.env.NODE_ENV === 'test') return;
  const entry: Record<string, string> = { at: new Date().toISOString(), security: event, ip: req.ip ?? 'desconhecido' };
  if (typeof email === 'string' && email.length > 0) entry.email = maskEmail(email.trim().toLowerCase());
  console.log(JSON.stringify(entry));
}
