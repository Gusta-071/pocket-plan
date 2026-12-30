import type { Express } from 'express';
import request from 'supertest';
import { prisma } from '../src/lib/prisma.js';

let tables: string | null = null;

/**
 * Apaga todos os dados entre os testes, num único comando: as tabelas vêm do próprio banco,
 * então uma tabela nova entra sem precisar mexer aqui. Só a tabela das migrations fica.
 */
export async function resetDatabase() {
  if (!tables) {
    const rows = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    tables = rows.map((row) => `"public"."${row.tablename}"`).join(', ');
  }
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

/** Cookie de sessão devolvido por uma resposta de cadastro ou login. */
export function sessionCookieOf(response: request.Response): string {
  const cookies = response.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = cookies?.find((c) => c.startsWith('pp_session='));
  if (!cookie) throw new Error('Resposta sem cookie de sessão');
  return cookie.split(';')[0]!;
}

/** Cria uma conta já com e-mail confirmado e devolve o cookie da sessão. */
export async function createVerifiedUser(app: Express, email = 'ana@example.com'): Promise<string> {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Ana Souza', email, password: 'senha1234' })
    .expect(201);
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  return sessionCookieOf(response);
}

/** Cria um cartão e devolve a forma "Crédito" com ele, para compras parceladas (RN-56). */
export async function creditPaymentOf(app: Express, cookie: string): Promise<{ paymentMethodId: number; cardId: number }> {
  const paymentMethodId = await paymentMethodIdOf(app, cookie, 'CREDIT');
  const response = await request(app)
    .post('/api/cards')
    .set('Cookie', cookie)
    .send({ name: 'Cartão', color: 'purple', limitCents: 10000000, closingDay: 23, dueDay: 2 })
    .expect(201);
  return { paymentMethodId, cardId: response.body.card.id };
}

/** Id de uma forma de pagamento da conta (RN-67, RN-68), pelo tipo. Despesas exigem uma. */
export async function paymentMethodIdOf(app: Express, cookie: string, kind = 'PIX'): Promise<number> {
  const response = await request(app).get('/api/payment-methods').set('Cookie', cookie).expect(200);
  return (response.body.paymentMethods as { id: number; kind: string }[]).find((m) => m.kind === kind)!.id;
}
