import { sendMail } from '../../lib/mailer.js';

/** E-mails de aviso de segurança (RN-82, RN-83). Nunca levam senha nem códigos. */

type Recipient = { name: string; email: string };

const dateTime = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

const IF_NOT_YOU =
  'Se não foi você, troque sua senha agora e use "Sair de todos os aparelhos" nos ajustes do Pocket Plan.';

/** Envia sem deixar a falha do e-mail desfazer a ação que já aconteceu. */
async function send(to: Recipient, subject: string, body: string): Promise<void> {
  try {
    await sendMail({ to: to.email, subject: `Pocket Plan — ${subject}`, text: `Olá, ${to.name}!\n\n${body}` });
  } catch (error) {
    console.error('Falha ao enviar aviso de segurança:', error);
  }
}

/** RN-82 */
export function notifyNewDevice(user: Recipient, device: string, when: Date): Promise<void> {
  return send(
    user,
    'novo acesso à sua conta',
    `Sua conta foi acessada por um aparelho novo.\n\nAparelho: ${device}\nData e hora: ${dateTime.format(when)} (horário de Brasília)\n\nSe foi você, não precisa fazer nada. ${IF_NOT_YOU}`,
  );
}

export type SecurityChange =
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_RESET'
  | 'TWO_FACTOR_ENABLED'
  | 'TWO_FACTOR_DISABLED'
  | 'RECOVERY_CODES_REGENERATED';

const CHANGES: Record<SecurityChange, { subject: string; text: string }> = {
  PASSWORD_CHANGED: { subject: 'sua senha foi alterada', text: 'A senha da sua conta foi alterada nos ajustes.' },
  PASSWORD_RESET: { subject: 'sua senha foi redefinida', text: 'A senha da sua conta foi redefinida pelo link enviado ao seu e-mail.' },
  TWO_FACTOR_ENABLED: {
    subject: 'verificação em duas etapas ativada',
    text: 'A verificação em duas etapas foi ativada na sua conta. A partir de agora, para entrar, além da senha será pedido o código do app autenticador.',
  },
  TWO_FACTOR_DISABLED: {
    subject: 'verificação em duas etapas desativada',
    text: 'A verificação em duas etapas foi desativada na sua conta. Para entrar, agora basta a senha.',
  },
  RECOVERY_CODES_REGENERATED: {
    subject: 'novos códigos de recuperação',
    text: 'Foram gerados novos códigos de recuperação para a verificação em duas etapas. Os códigos anteriores deixaram de valer.',
  },
};

/** RN-83 */
export function notifySecurityChange(user: Recipient, change: SecurityChange, when: Date = new Date()): Promise<void> {
  const { subject, text } = CHANGES[change];
  return send(user, subject, `${text}\n\nData e hora: ${dateTime.format(when)} (horário de Brasília)\n\n${IF_NOT_YOU}`);
}
