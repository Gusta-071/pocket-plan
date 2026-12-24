/**
 * Configuração vinda do ambiente. É lida a cada chamada, e não na carga do módulo,
 * para que os testes possam alterá-la.
 */

/**
 * Produção: NODE_ENV=production, ou uma publicação da Vercel (produção ou prévia, ambas com HTTPS).
 * Na Vercel, NODE_ENV não deve ser definido à mão: o build precisa das dependências de desenvolvimento.
 */
export function isProductionEnv(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview';
}

export const isProduction = (): boolean => isProductionEnv(process.env);

/** Endereço da interface: usado nos links dos e-mails e na conferência da origem (RN-74). */
export const appUrl = (): string => process.env.APP_URL ?? 'http://localhost:5173';

/** O limite de requisições (RN-75) só é desligado de propósito, como nos testes. */
export const rateLimitEnabled = (): boolean => process.env.RATE_LIMIT !== 'off';

/** Lista de e-mails que podem criar conta (RN-77), normalizados como em RN-06. Vazia ou ausente: `null`. */
export function parseAllowlist(value: string | undefined): Set<string> | null {
  const emails = (value ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.length > 0);
  return emails.length > 0 ? new Set(emails) : null;
}

export const registrationAllowlist = (): Set<string> | null => parseAllowlist(process.env.REGISTRATION_ALLOWLIST);

/**
 * Valor da opção `trust proxy` do Express (RN-75). Sem configuração, nenhum proxy é confiável
 * e o cabeçalho X-Forwarded-For é ignorado, para que ninguém escolha o próprio IP.
 * Aceita `true`, um número de proxies à frente (ex.: `1`) ou uma lista de endereços.
 */
export function trustProxySetting(value: string | undefined = process.env.TRUST_PROXY): boolean | number | string {
  const trimmed = (value ?? '').trim();
  if (trimmed === '' || trimmed === 'false') return false;
  if (trimmed === 'true') return true;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/** Em produção, recusa iniciar com configuração insegura, listando o que falta (RN-78). */
export function assertProductionConfig(env: Record<string, string | undefined> = process.env): void {
  if (!isProductionEnv(env)) return;
  const problems = productionConfigProblems(env);
  if (problems.length > 0) {
    throw new Error(`O Pocket Plan não pode iniciar em produção:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
  }
}

/** O que impede o servidor de iniciar em produção (RN-78). Lista vazia: pode iniciar. */
export function productionConfigProblems(env: Record<string, string | undefined>): string[] {
  const problems: string[] = [];

  let url: URL | null = null;
  try {
    url = new URL(env.APP_URL ?? '');
  } catch {
    url = null;
  }
  if (url?.protocol !== 'https:') problems.push('APP_URL precisa ser o endereço do app com https://.');
  if (!env.DATABASE_URL) problems.push('DATABASE_URL precisa apontar para o banco de produção.');
  if (!env.SMTP_HOST) {
    problems.push('SMTP_HOST precisa estar configurado: sem ele, os links dos e-mails iriam para os registros do servidor.');
  }
  if (!parseAllowlist(env.REGISTRATION_ALLOWLIST) && env.REGISTRATION_OPEN !== 'true') {
    problems.push('Restrinja o cadastro com REGISTRATION_ALLOWLIST ou declare REGISTRATION_OPEN=true.');
  }
  if (env.RATE_LIMIT === 'off') problems.push('RATE_LIMIT=off não é permitido em produção.');
  if (env.BREACHED_PASSWORD_CHECK === 'off') problems.push('BREACHED_PASSWORD_CHECK=off não é permitido em produção.');
  if (!env.ENCRYPTION_KEY || Buffer.from(env.ENCRYPTION_KEY, 'base64').length !== 32) {
    problems.push('ENCRYPTION_KEY precisa ser uma chave de 32 bytes em base64 (gere com: openssl rand -base64 32).');
  }

  return problems;
}
