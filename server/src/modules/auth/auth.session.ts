import type { Request, RequestHandler, Response } from 'express';
import { isProduction } from '../../lib/config.js';
import { describeDevice } from '../../lib/device.js';
import { AppError } from '../../lib/errors.js';
import { findUserBySession, SESSION_DURATION_MS, type PublicUser } from './auth.service.js';

/**
 * Nome do cookie da sessão. Em produção, o prefixo `__Host-` obriga o navegador a aceitá-lo só
 * por HTTPS, do próprio endereço do app e sem subdomínios (RN-76). Em desenvolvimento, sem HTTPS,
 * o navegador recusaria esse prefixo.
 */
export const sessionCookieName = (): string => (isProduction() ? '__Host-pp_session' : 'pp_session');

/** Cookie que reconhece o aparelho (RN-82), com as mesmas proteções do da sessão. */
export const deviceCookieName = (): string => (isProduction() ? '__Host-pp_device' : 'pp_device');
const DEVICE_COOKIE_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

function readCookie(req: Request, cookieName: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === cookieName) return decodeURIComponent(value.join('='));
  }
  return undefined;
}

export function readSessionToken(req: Request): string | undefined {
  return readCookie(req, sessionCookieName());
}

/** Quem está entrando: a descrição do aparelho (RN-81) e o cookie dele, se já tiver (RN-82). */
export type ClientInfo = { device: string; deviceToken: string | undefined };

export function clientInfo(req: Request): ClientInfo {
  return { device: describeDevice(req.get('user-agent')), deviceToken: readCookie(req, deviceCookieName()) };
}

/** RN-76: inacessível a scripts, não vai em requisições de outros sites e, em produção, só por HTTPS. */
const cookieOptions = () =>
  ({
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction(),
    path: '/',
  }) as const;

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(sessionCookieName(), token, { ...cookieOptions(), maxAge: SESSION_DURATION_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(sessionCookieName(), cookieOptions());
}

export function setDeviceCookie(res: Response, token: string): void {
  res.cookie(deviceCookieName(), token, { ...cookieOptions(), maxAge: DEVICE_COOKIE_DURATION_MS });
}

/**
 * Exige sessão válida (RN-08), mesmo com o e-mail ainda não confirmado.
 * Usado só pelas rotas da própria conta (ver usuário, reenviar confirmação).
 * O usuário vem da sessão, nunca de um id enviado pelo cliente (RN-04).
 */
export const requireSession: RequestHandler = async (req, res, next) => {
  const user = await findUserBySession(readSessionToken(req));
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Faça login para continuar.');
  res.locals.user = user;
  next();
};

/**
 * Exige sessão válida e e-mail confirmado (RN-08, RN-09g).
 * É o padrão para todas as funcionalidades do app.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const user = await findUserBySession(readSessionToken(req));
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Faça login para continuar.');
  if (!user.emailVerified) throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirme seu e-mail para continuar.');
  res.locals.user = user;
  next();
};

export function currentUser(res: Response): PublicUser {
  const user = res.locals.user as PublicUser | undefined;
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Faça login para continuar.');
  return user;
}
