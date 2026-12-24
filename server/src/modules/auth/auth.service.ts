import type { z } from 'zod';
import type { PeriodNaming } from '../../../../shared/period.js';
import { assertPasswordNotBreached } from '../../lib/breached-passwords.js';
import { registrationAllowlist } from '../../lib/config.js';
import { generateToken, hashPassword, hashToken, spendPasswordCheckTime, verifyPassword } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { sendMail } from '../../lib/mailer.js';
import { prisma } from '../../lib/prisma.js';
import { decryptSecret } from '../../lib/secret-box.js';
import { verifyTotp } from '../../lib/totp.js';
import { categoryNameKey, DEFAULT_CATEGORIES } from '../categories/categories.constants.js';
import { defaultPaymentMethodsData } from '../payment-methods/payment-methods.constants.js';
import { notifyNewDevice, notifySecurityChange } from './auth.notices.js';
import type {
  forgotPasswordSchema,
  loginCodeSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './auth.schemas.js';
import type { ClientInfo } from './auth.session.js';

const MINUTE = 60 * 1000;
export const SESSION_DURATION_MS = 7 * 24 * 60 * MINUTE; // RN-08
const RESET_TOKEN_DURATION_MS = 30 * MINUTE; // RN-09b
const VERIFICATION_TOKEN_DURATION_MS = 24 * 60 * MINUTE; // RN-09f
const ATTEMPT_WINDOW_MS = 15 * MINUTE; // RN-08c, RN-09c e RN-09h
const MAX_LOGIN_FAILURES = 10; // RN-08c
const MAX_RESET_REQUESTS = 3; // RN-09c
const MAX_VERIFICATION_EMAILS = 3; // RN-09h
const SESSION_TOUCH_INTERVAL_MS = 5 * MINUTE; // RN-81
const LOGIN_CHALLENGE_DURATION_MS = 5 * MINUTE; // RN-84c
const MAX_LOGIN_CHALLENGE_FAILURES = 5; // RN-84c

export const FORGOT_PASSWORD_MESSAGE = 'Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.';

type AttemptKind = 'LOGIN_FAILURE' | 'PASSWORD_RESET_REQUEST' | 'EMAIL_VERIFICATION_SENT';

export type Theme = 'LIGHT' | 'DARK' | 'SYSTEM';

export type PublicUser = {
  id: number;
  name: string;
  email: string;
  emailVerified: boolean;
  monthStartDay: number;
  periodNaming: PeriodNaming;
  theme: Theme;
  /** RN-44a */
  initialBalanceCents: number;
  /** RN-32a */
  warningPercent: number;
  /** RN-72b */
  noticeSnoozeDays: number;
  /** RN-84 */
  twoFactorEnabled: boolean;
};

type UserRow = {
  id: number;
  name: string;
  email: string;
  emailVerifiedAt: Date | null;
  monthStartDay: number;
  periodNaming: string;
  theme: string;
  initialBalanceCents: number;
  warningPercent: number;
  noticeSnoozeDays: number;
  totpEnabledAt: Date | null;
};

export function toPublicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    monthStartDay: user.monthStartDay,
    periodNaming: user.periodNaming as PeriodNaming,
    theme: user.theme as Theme,
    initialBalanceCents: user.initialBalanceCents,
    warningPercent: user.warningPercent,
    noticeSnoozeDays: user.noticeSnoozeDays,
    twoFactorEnabled: user.totpEnabledAt !== null,
  };
}

async function countRecentAttempts(kind: AttemptKind, email: string): Promise<number> {
  return prisma.authAttempt.count({
    where: { kind, email, createdAt: { gt: new Date(Date.now() - ATTEMPT_WINDOW_MS) } },
  });
}

async function createSession(userId: number, device = ''): Promise<{ token: string; expiresAt: Date }> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  await prisma.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt, device: device.slice(0, 100) } });
  return { token, expiresAt };
}

/**
 * Reconhece o aparelho pelo cookie dele (RN-82) e devolve o token a gravar no cookie.
 * Aparelho que a conta ainda não conhece passa a ser conhecido; se `notify`, o usuário recebe o aviso.
 */
async function rememberDevice(user: UserRow, client: ClientInfo, notify: boolean): Promise<string> {
  const now = new Date();
  if (client.deviceToken) {
    const { count } = await prisma.knownDevice.updateMany({
      where: { userId: user.id, tokenHash: hashToken(client.deviceToken) },
      data: { lastSeenAt: now },
    });
    if (count > 0) return client.deviceToken;
  }
  // O mesmo navegador pode ser usado por mais de uma conta: o token do cookie é reaproveitado.
  const token = client.deviceToken ?? generateToken();
  await prisma.knownDevice.create({ data: { userId: user.id, tokenHash: hashToken(token) } });
  if (notify) await notifyNewDevice(user, client.device, now);
  return token;
}

export type SessionGrant = { user: PublicUser; session: { token: string; expiresAt: Date }; deviceToken: string };

/** Abre a sessão depois de todas as verificações (RN-08, RN-81, RN-82). */
async function grantSession(user: UserRow, client: ClientInfo): Promise<SessionGrant> {
  const session = await createSession(user.id, client.device);
  const deviceToken = await rememberDevice(user, client, true);
  return { user: toPublicUser(user), session, deviceToken };
}

/**
 * Confere um código da verificação em duas etapas (RN-84b, RN-84d): do autenticador, com 6 dígitos,
 * ou de recuperação. Um código aceito é gasto e não vale de novo. Devolve se o código valeu.
 */
export async function consumeSecondFactor(
  user: { id: number; totpSecret: string | null; totpLastStep: number | null },
  rawCode: string,
): Promise<boolean> {
  const code = rawCode.replace(/[\s-]/g, '').toLowerCase();
  if (!user.totpSecret) return false;

  if (/^\d{6}$/.test(code)) {
    const step = verifyTotp(decryptSecret(user.totpSecret), code, Date.now(), user.totpLastStep);
    if (step === null) return false;
    // Só grava se nenhum outro login usou este intervalo ao mesmo tempo.
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count > 0;
  }

  const { count } = await prisma.recoveryCode.updateMany({
    where: { userId: user.id, codeHash: hashToken(code), usedAt: null },
    data: { usedAt: new Date() },
  });
  return count > 0;
}

/** Gera um novo link de confirmação, invalida os anteriores e envia o e-mail (RN-09f, RN-09h). */
async function sendVerificationEmail(user: UserRow, appUrl: string): Promise<void> {
  const token = generateToken();
  const now = new Date();
  await prisma.$transaction([
    prisma.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
    prisma.emailVerificationToken.create({
      data: {
        tokenHash: hashToken(token),
        userId: user.id,
        expiresAt: new Date(now.getTime() + VERIFICATION_TOKEN_DURATION_MS),
      },
    }),
    prisma.authAttempt.create({ data: { kind: 'EMAIL_VERIFICATION_SENT', email: user.email } }),
  ]);

  const link = `${appUrl}/confirmar-email?token=${encodeURIComponent(token)}`;
  await sendMail({
    to: user.email,
    subject: 'Pocket Plan — confirme seu e-mail',
    text: `Olá, ${user.name}!\n\nBem-vindo ao Pocket Plan. Para liberar sua conta, confirme seu e-mail acessando o link abaixo. Ele vale por 24 horas e só pode ser usado uma vez.\n\n${link}\n\nSe você não criou esta conta, ignore este e-mail.`,
  });
}

/** RN-05, RN-06, RN-07, RN-08b, RN-09, RN-09f, RN-77. */
export async function register(input: z.infer<typeof registerSchema>, appUrl: string, client: ClientInfo) {
  // RN-77: com a lista de convidados configurada, só esses e-mails criam conta.
  const allowlist = registrationAllowlist();
  if (allowlist && !allowlist.has(input.email)) {
    throw new AppError(403, 'REGISTRATION_CLOSED', 'O cadastro está restrito a convidados.');
  }

  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new AppError(409, 'EMAIL_IN_USE', 'Este e-mail já está em uso.');
  await assertPasswordNotBreached(input.password, 'password'); // RN-80

  // RN-09: o dia de início (1) e o nome do período (automático) vêm dos padrões do banco,
  // e a conta nasce com as categorias padrão (RN-15), tudo na mesma operação.
  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      passwordHash: await hashPassword(input.password),
      categories: {
        create: DEFAULT_CATEGORIES.map((category) => ({ ...category, nameKey: categoryNameKey(category.name) })),
      },
      // RN-68, RN-70: as formas de pagamento padrão.
      paymentMethods: { create: defaultPaymentMethodsData() },
    },
  });

  // Se o envio falhar, a conta continua criada: o usuário pode pedir o reenvio (RN-09h).
  await sendVerificationEmail(user, appUrl).catch((error: unknown) => {
    console.error('Falha ao enviar o e-mail de confirmação:', error);
  });

  // RN-82: o aparelho em que a conta foi criada já nasce conhecido, sem aviso.
  const session = await createSession(user.id, client.device);
  const deviceToken = await rememberDevice(user, client, false);
  return { user: toPublicUser(user), session, deviceToken };
}

export type LoginResult = ({ kind: 'session' } & SessionGrant) | { kind: 'challenge'; challenge: string };

async function assertLoginAttemptsLeft(email: string): Promise<void> {
  if ((await countRecentAttempts('LOGIN_FAILURE', email)) >= MAX_LOGIN_FAILURES) {
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.');
  }
}

/** RN-08, RN-08a, RN-08c, RN-84c. */
export async function login(input: z.infer<typeof loginSchema>, client: ClientInfo): Promise<LoginResult> {
  await assertLoginAttemptsLeft(input.email);

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  const valid = user
    ? await verifyPassword(input.password, user.passwordHash)
    : await spendPasswordCheckTime(input.password).then(() => false);

  if (!user || !valid) {
    await prisma.authAttempt.create({ data: { kind: 'LOGIN_FAILURE', email: input.email } });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos.');
  }

  // RN-84c: com a verificação em duas etapas, a senha correta só leva à etapa do código.
  if (user.totpEnabledAt) {
    const challenge = generateToken();
    await prisma.loginChallenge.create({
      data: { tokenHash: hashToken(challenge), userId: user.id, expiresAt: new Date(Date.now() + LOGIN_CHALLENGE_DURATION_MS) },
    });
    return { kind: 'challenge', challenge };
  }
  return { kind: 'session', ...(await grantSession(user, client)) };
}

/** RN-84c: segunda etapa do login, com o código do autenticador ou de recuperação. */
export async function completeLogin(input: z.infer<typeof loginCodeSchema>, client: ClientInfo): Promise<SessionGrant> {
  const expired = () => new AppError(401, 'LOGIN_CHALLENGE_EXPIRED', 'A verificação expirou. Entre de novo com sua senha.');

  const challenge = await prisma.loginChallenge.findUnique({ where: { tokenHash: hashToken(input.challenge) }, include: { user: true } });
  if (!challenge || challenge.expiresAt <= new Date() || challenge.failures >= MAX_LOGIN_CHALLENGE_FAILURES) {
    if (challenge) await prisma.loginChallenge.delete({ where: { id: challenge.id } }).catch(() => undefined);
    throw expired();
  }
  const { user } = challenge;
  await assertLoginAttemptsLeft(user.email);

  if (!(await consumeSecondFactor(user, input.code))) {
    await prisma.$transaction([
      prisma.loginChallenge.update({ where: { id: challenge.id }, data: { failures: { increment: 1 } } }),
      prisma.authAttempt.create({ data: { kind: 'LOGIN_FAILURE', email: user.email } }), // RN-84c conta no RN-08c
    ]);
    const message = 'Código inválido.';
    throw new AppError(400, 'INVALID_2FA_CODE', message, [{ path: 'code', message }]);
  }

  // Cada etapa abre uma sessão só: se outra requisição já usou esta, não abre de novo.
  const { count } = await prisma.loginChallenge.deleteMany({ where: { id: challenge.id } });
  if (count === 0) throw expired();
  return grantSession(user, client);
}

export async function logout(sessionToken: string | undefined): Promise<void> {
  if (!sessionToken) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(sessionToken) } });
}

/** Devolve o usuário dono de uma sessão válida, ou null (RN-04, RN-08). */
export async function findUserBySession(sessionToken: string | undefined): Promise<PublicUser | null> {
  if (!sessionToken) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(sessionToken) },
    include: { user: true },
  });
  if (!session) return null;
  const now = new Date();
  if (session.expiresAt <= now) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  // RN-81: último uso, sem gravar a cada requisição.
  if (now.getTime() - session.lastUsedAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: now } }).catch(() => undefined);
  }
  return toPublicUser(session.user);
}

/** RN-09f: confirma o e-mail pelo link, mesmo sem sessão. */
export async function verifyEmail(input: z.infer<typeof verifyEmailSchema>): Promise<void> {
  const now = new Date();
  const invalid = () =>
    new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Este link de confirmação é inválido ou expirou. Peça um novo.');

  const verification = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: hashToken(input.token) } });
  if (!verification || verification.usedAt || verification.expiresAt <= now) throw invalid();

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.emailVerificationToken.updateMany({
      where: { id: verification.id, usedAt: null },
      data: { usedAt: now },
    });
    if (count === 0) throw invalid();
    await tx.user.updateMany({ where: { id: verification.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: now } });
  });
}

/** RN-09h: reenvia o link de confirmação para o usuário logado. */
export async function resendVerification(userId: number, appUrl: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.emailVerifiedAt) throw new AppError(409, 'EMAIL_ALREADY_VERIFIED', 'Seu e-mail já está confirmado.');
  if ((await countRecentAttempts('EMAIL_VERIFICATION_SENT', user.email)) >= MAX_VERIFICATION_EMAILS) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'Muitos envios em pouco tempo. Aguarde alguns minutos e tente novamente.');
  }
  await sendVerificationEmail(user, appUrl);
}

/** RN-09a, RN-09b, RN-09c, RN-09e. */
export async function requestPasswordReset(input: z.infer<typeof forgotPasswordSchema>, appUrl: string): Promise<void> {
  if ((await countRecentAttempts('PASSWORD_RESET_REQUEST', input.email)) >= MAX_RESET_REQUESTS) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'Muitas solicitações para este e-mail. Aguarde alguns minutos e tente novamente.');
  }
  await prisma.authAttempt.create({ data: { kind: 'PASSWORD_RESET_REQUEST', email: input.email } });

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) return;

  const token = generateToken();
  const now = new Date();
  await prisma.$transaction([
    // Uma nova solicitação invalida os códigos anteriores.
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
    prisma.passwordResetToken.create({
      data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(now.getTime() + RESET_TOKEN_DURATION_MS) },
    }),
  ]);

  const link = `${appUrl}/redefinir-senha?token=${encodeURIComponent(token)}`;
  await sendMail({
    to: user.email,
    subject: 'Pocket Plan — redefinição de senha',
    text: `Olá, ${user.name}!\n\nPara definir uma nova senha, acesse o link abaixo. Ele vale por 30 minutos e só pode ser usado uma vez.\n\n${link}\n\nSe você não pediu a redefinição, ignore este e-mail.`,
  });
}

/** RN-09b, RN-09d (nova senha diferente da atual), RN-09i. */
export async function resetPassword(input: z.infer<typeof resetPasswordSchema>): Promise<void> {
  const now = new Date();
  const invalid = () =>
    new AppError(400, 'INVALID_RESET_TOKEN', 'Este link de redefinição é inválido ou expirou. Solicite um novo.');

  const resetToken = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(input.token) } });
  if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= now) throw invalid();

  // RN-09d: a nova senha precisa ser diferente da atual. O código continua válido para outra tentativa.
  const user = await prisma.user.findUniqueOrThrow({ where: { id: resetToken.userId } });
  if (await verifyPassword(input.password, user.passwordHash)) {
    const message = 'A nova senha deve ser diferente da senha atual.';
    throw new AppError(400, 'SAME_PASSWORD', message, [{ path: 'password', message }]);
  }

  await assertPasswordNotBreached(input.password, 'password'); // RN-80

  const passwordHash = await hashPassword(input.password);
  await prisma.$transaction(async (tx) => {
    // Marca como usado só se ainda não foi: duas requisições simultâneas não usam o mesmo código.
    const { count } = await tx.passwordResetToken.updateMany({
      where: { id: resetToken.id, usedAt: null },
      data: { usedAt: now },
    });
    if (count === 0) throw invalid();
    await tx.user.update({ where: { id: resetToken.userId }, data: { passwordHash } });
    // RN-09i: quem recebeu o link no e-mail prova que tem acesso a ele.
    await tx.user.updateMany({ where: { id: resetToken.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: now } });
    await tx.session.deleteMany({ where: { userId: resetToken.userId } });
  });
  await notifySecurityChange(user, 'PASSWORD_RESET', now); // RN-83
}
