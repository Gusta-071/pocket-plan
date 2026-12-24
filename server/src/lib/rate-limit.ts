import type { RequestHandler } from 'express';
import { rateLimitEnabled } from './config.js';
import { AppError } from './errors.js';
import { prisma } from './prisma.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export type RateLimitRule = { name: string; limit: number; windowMs: number };

/** Limites por IP (RN-75). */
export const RATE_LIMITS = {
  api: { name: 'api', limit: 300, windowMs: MINUTE },
  login: { name: 'login', limit: 30, windowMs: 15 * MINUTE },
  register: { name: 'register', limit: 5, windowMs: HOUR },
  emailRequest: { name: 'email', limit: 10, windowMs: HOUR },
  tokenUse: { name: 'token', limit: 20, windowMs: 15 * MINUTE },
} satisfies Record<string, RateLimitRule>;

/** Início da janela fixa que contém `now`. */
export function windowStartOf(now: number, windowMs: number): number {
  return now - (now % windowMs);
}

/** Segundos até a janela acabar, arredondados para cima (cabeçalho Retry-After). */
export function secondsUntilWindowEnds(now: number, windowMs: number): number {
  return Math.max(1, Math.ceil((windowStartOf(now, windowMs) + windowMs - now) / 1000));
}

/** Conta mais uma requisição na janela e devolve o total dela. */
async function increment(key: string, windowStart: Date): Promise<number> {
  const upsert = () =>
    prisma.rateLimitBucket.upsert({
      where: { key_windowStart: { key, windowStart } },
      create: { key, windowStart, count: 1 },
      update: { count: { increment: 1 } },
      select: { count: true },
    });
  try {
    return (await upsert()).count;
  } catch {
    // Duas requisições criando o mesmo contador ao mesmo tempo: a segunda tentativa encontra a linha.
    return (await upsert()).count;
  }
}

/** Apaga, de vez em quando, contadores de janelas que já acabaram há mais de um dia. */
function cleanUpOldBuckets(now: number): void {
  if (Math.random() >= 0.01) return;
  prisma.rateLimitBucket
    .deleteMany({ where: { windowStart: { lt: new Date(now - 24 * HOUR) } } })
    .catch((error: unknown) => console.error('Falha ao limpar contadores de requisições:', error));
}

/** Middleware que aplica uma regra de limite por IP (RN-75). */
export function rateLimit(rule: RateLimitRule): RequestHandler {
  return async (req, res, next) => {
    if (!rateLimitEnabled()) return next();

    const now = Date.now();
    const key = `${rule.name}:${req.ip ?? 'desconhecido'}`;
    const count = await increment(key, new Date(windowStartOf(now, rule.windowMs)));
    cleanUpOldBuckets(now);

    if (count > rule.limit) {
      res.setHeader('Retry-After', String(secondsUntilWindowEnds(now, rule.windowMs)));
      throw new AppError(429, 'TOO_MANY_REQUESTS', 'Muitas requisições. Aguarde alguns minutos e tente novamente.');
    }
    next();
  };
}
