import type { RequestHandler } from 'express';
import { appUrl } from './config.js';
import { AppError } from './errors.js';

const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** `Sec-Fetch-Site` que indicam requisição do próprio app (ou digitada pelo usuário). */
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none']);

/**
 * Recusa requisições que alteram dados quando vêm de outro site (RN-74), proteção contra CSRF.
 * O navegador preenche `Sec-Fetch-Site` e `Origin` sozinho, e uma página não consegue falsificá-los.
 * Sem nenhum dos dois, não é um navegador, e portanto não carrega o cookie de ninguém.
 */
export const requireSameOrigin: RequestHandler = (req, _res, next) => {
  if (READ_ONLY_METHODS.has(req.method)) return next();

  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite !== undefined) {
    if (ALLOWED_FETCH_SITES.has(fetchSite)) return next();
    throw crossSite();
  }

  const origin = req.get('origin');
  if (origin === undefined || origin === new URL(appUrl()).origin) return next();
  throw crossSite();
};

function crossSite(): AppError {
  return new AppError(403, 'CROSS_SITE_REQUEST', 'Requisição recusada: ela não partiu do Pocket Plan.');
}
