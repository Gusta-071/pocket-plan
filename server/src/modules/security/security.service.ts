import { randomInt } from 'node:crypto';
import type { z } from 'zod';
import { hashToken } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { decryptSecret, encryptSecret } from '../../lib/secret-box.js';
import { generateTotpSecret, totpUri, verifyTotp } from '../../lib/totp.js';
import { notifySecurityChange } from '../auth/auth.notices.js';
import { consumeSecondFactor } from '../auth/auth.service.js';
import { checkCurrentPassword } from '../settings/settings.service.js';
import type { twoFactorConfirmSchema, twoFactorEnableSchema, twoFactorSetupSchema } from './security.schemas.js';

// ---------------------------------------------------------------------------
// Sessões ativas (RN-81)
// ---------------------------------------------------------------------------

export type ActiveSession = { id: number; device: string; createdAt: string; lastUsedAt: string; current: boolean };

export async function listSessions(userId: number, currentToken: string | undefined): Promise<ActiveSession[]> {
  const currentHash = currentToken ? hashToken(currentToken) : null;
  const sessions = await prisma.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: 'desc' },
  });
  return sessions.map((session) => ({
    id: session.id,
    device: session.device || 'Aparelho desconhecido',
    createdAt: session.createdAt.toISOString(),
    lastUsedAt: session.lastUsedAt.toISOString(),
    current: session.tokenHash === currentHash,
  }));
}

/** Encerra uma das outras sessões da conta (RN-81). A atual sai pelo "Sair" comum. */
export async function revokeSession(userId: number, sessionId: number, currentToken: string | undefined): Promise<void> {
  const current = currentToken ? hashToken(currentToken) : undefined;
  const { count } = await prisma.session.deleteMany({
    where: { id: sessionId, userId, ...(current && { tokenHash: { not: current } }) },
  });
  // Sessão de outra conta, inexistente ou a atual: a mesma resposta, sem revelar qual (RN-04).
  if (count === 0) throw new AppError(404, 'SESSION_NOT_FOUND', 'Sessão não encontrada.');
}

// ---------------------------------------------------------------------------
// Verificação em duas etapas (RN-84)
// ---------------------------------------------------------------------------

const RECOVERY_CODE_COUNT = 10;
/** Sem letras e números que se confundem (0/o, 1/l/i). */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Código de recuperação no formato `xxxxx-xxxxx`, com cerca de 49 bits de aleatoriedade. */
function generateRecoveryCode(): string {
  let code = '';
  for (let i = 0; i < 10; i++) code += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/** Troca os códigos de recuperação por um conjunto novo e devolve os códigos em texto, só desta vez (RN-84d). */
async function replaceRecoveryCodes(userId: number): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: hashToken(code.replace('-', '')) })),
    }),
  ]);
  return codes;
}

export async function twoFactorStatus(userId: number): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true } });
  const recoveryCodesLeft = await prisma.recoveryCode.count({ where: { userId, usedAt: null } });
  return { enabled: user.totpEnabledAt !== null, recoveryCodesLeft: user.totpEnabledAt ? recoveryCodesLeft : 0 };
}

/** RN-84a: confere a senha e gera a chave, que só passa a valer depois de confirmada por um código. */
export async function startTwoFactorSetup(
  userId: number,
  input: z.infer<typeof twoFactorSetupSchema>,
): Promise<{ secret: string; uri: string }> {
  const user = await checkCurrentPassword(userId, input.password, 'password');
  if (user.totpEnabledAt) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'A verificação em duas etapas já está ativada.');
  }
  const secret = generateTotpSecret();
  await prisma.user.update({ where: { id: userId }, data: { totpPendingSecret: encryptSecret(secret) } });
  return { secret, uri: totpUri(secret, user.email) };
}

/** RN-84a, RN-84d: conclui a ativação com um código do app e devolve os códigos de recuperação. */
export async function enableTwoFactor(
  userId: number,
  currentToken: string | undefined,
  input: z.infer<typeof twoFactorEnableSchema>,
): Promise<{ recoveryCodes: string[] }> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.totpEnabledAt) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'A verificação em duas etapas já está ativada.');
  }
  if (!user.totpPendingSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_STARTED', 'Comece a ativação de novo, confirmando sua senha.');
  }

  const step = verifyTotp(decryptSecret(user.totpPendingSecret), input.code.replace(/\s/g, ''), Date.now());
  if (step === null) {
    const message = 'Código inválido. Confira se o horário do celular está certo e tente o código atual.';
    throw new AppError(400, 'INVALID_2FA_CODE', message, [{ path: 'code', message }]);
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { totpSecret: user.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: now, totpLastStep: step },
    }),
    // RN-84a: as outras sessões são encerradas; a atual continua.
    prisma.session.deleteMany({
      where: { userId, ...(currentToken && { tokenHash: { not: hashToken(currentToken) } }) },
    }),
  ]);
  const recoveryCodes = await replaceRecoveryCodes(userId);
  await notifySecurityChange(user, 'TWO_FACTOR_ENABLED', now);
  return { recoveryCodes };
}

/** RN-84e: senha atual e um código (do autenticador ou de recuperação). */
async function confirmWithPasswordAndCode(userId: number, input: z.infer<typeof twoFactorConfirmSchema>) {
  const user = await checkCurrentPassword(userId, input.password, 'password');
  if (!user.totpEnabledAt) throw new AppError(409, 'TWO_FACTOR_NOT_ENABLED', 'A verificação em duas etapas não está ativada.');
  if (!(await consumeSecondFactor(user, input.code))) {
    const message = 'Código inválido.';
    throw new AppError(400, 'INVALID_2FA_CODE', message, [{ path: 'code', message }]);
  }
  return user;
}

/** RN-84e */
export async function disableTwoFactor(userId: number, input: z.infer<typeof twoFactorConfirmSchema>): Promise<void> {
  const user = await confirmWithPasswordAndCode(userId, input);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null },
    }),
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.loginChallenge.deleteMany({ where: { userId } }),
  ]);
  await notifySecurityChange(user, 'TWO_FACTOR_DISABLED');
}

/** RN-84d, RN-84e */
export async function regenerateRecoveryCodes(
  userId: number,
  input: z.infer<typeof twoFactorConfirmSchema>,
): Promise<{ recoveryCodes: string[] }> {
  const user = await confirmWithPasswordAndCode(userId, input);
  const recoveryCodes = await replaceRecoveryCodes(userId);
  await notifySecurityChange(user, 'RECOVERY_CODES_REGENERATED');
  return { recoveryCodes };
}
