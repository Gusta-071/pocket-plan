import type { RequestHandler } from 'express';
import { isProduction } from './config.js';

const TWO_YEARS_SECONDS = 2 * 365 * 24 * 60 * 60;

/**
 * Cabeçalhos de segurança de toda resposta da API (RN-73). A API só devolve JSON:
 * nada nela precisa ser executado, exibido dentro de outro site ou guardado em cache.
 */
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  // Dados financeiros: nem o navegador nem proxies no caminho devem guardar cópia.
  res.setHeader('Cache-Control', 'no-store');
  // RN-73a: app privado, fora dos buscadores.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (isProduction()) res.setHeader('Strict-Transport-Security', `max-age=${TWO_YEARS_SECONDS}; includeSubDomains`);
  next();
};
