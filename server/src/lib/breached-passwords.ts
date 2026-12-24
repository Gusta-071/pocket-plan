import { createHash } from 'node:crypto';
import { AppError } from './errors.js';

/**
 * Senhas vazadas (RN-80), pelo serviço Pwned Passwords com anonimato k: só os 5 primeiros caracteres
 * do SHA-1 da senha saem do servidor, e a comparação com os sufixos devolvidos é feita aqui.
 */

const RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const TIMEOUT_MS = 3_000;

export const breachCheckEnabled = (): boolean => process.env.BREACHED_PASSWORD_CHECK !== 'off';

/** Procura o sufixo na resposta do serviço (`SUFIXO:QUANTIDADE` por linha). Linhas com 0 são enchimento. */
export function suffixIsListed(rangeResponse: string, suffix: string): boolean {
  return rangeResponse.split('\n').some((line) => {
    const [lineSuffix, count] = line.trim().split(':');
    return lineSuffix === suffix && Number(count) > 0;
  });
}

/**
 * `true` se a senha está em vazamentos conhecidos. Se o serviço falhar ou demorar,
 * devolve `false`: a falha dele não impede ninguém de usar o app (RN-80).
 */
export async function isPasswordBreached(password: string): Promise<boolean> {
  if (!breachCheckEnabled()) return false;
  // SHA-1 aqui não guarda a senha: é o formato que o Pwned Passwords usa para a consulta anônima (só 5 caracteres saem).
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = hash.slice(0, 5);
  try {
    const response = await fetch(`${RANGE_URL}${prefix}`, {
      // O enchimento esconde, de quem observa a rede, quantos sufixos vieram na resposta.
      headers: { 'Add-Padding': 'true', 'User-Agent': 'pocket-plan' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Pwned Passwords respondeu ${response.status}`);
    return suffixIsListed(await response.text(), hash.slice(5));
  } catch (error) {
    console.error('Não foi possível consultar senhas vazadas (a senha foi aceita):', error instanceof Error ? error.message : error);
    return false;
  }
}

/** Recusa a senha nova se ela estiver vazada, apontando o campo do formulário (RN-80). */
export async function assertPasswordNotBreached(password: string, field: string): Promise<void> {
  if (await isPasswordBreached(password)) {
    const message = 'Esta senha já apareceu em vazamentos de dados. Escolha outra.';
    throw new AppError(400, 'PASSWORD_BREACHED', message, [{ path: field, message }]);
  }
}
