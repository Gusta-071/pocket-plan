import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { createVerifiedUser, creditPaymentOf, paymentMethodIdOf, resetDatabase } from './helpers.js';

vi.mock('../src/lib/mailer.js', () => ({ sendMail: vi.fn() }));

const app = createApp();
let cookie: string;
let food: number;
let pix: number;

const create = (body: object, sessionCookie = cookie) => request(app).post('/api/entries').set('Cookie', sessionCookie).send(body);

async function categoryId(name: string, sessionCookie = cookie): Promise<number> {
  const response = await request(app).get('/api/categories').set('Cookie', sessionCookie);
  return (response.body.categories as { id: number; name: string }[]).find((c) => c.name === name)!.id;
}

function expense(overrides: object = {}) {
  return { type: 'EXPENSE', amountCents: 5000, date: '2026-11-10', categoryId: food, description: 'Mercado', paymentMethodId: pix, ...overrides };
}

beforeEach(async () => {
  await resetDatabase();
  cookie = await createVerifiedUser(app);
  food = await categoryId('Alimentação');
  pix = await paymentMethodIdOf(app, cookie);
});

describe('envio repetido sem duplicar (RN-86)', () => {
  const clientId = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

  it('reenviar o mesmo lançamento devolve o original, sem criar outro', async () => {
    const first = await create(expense({ clientId })).expect(201);
    const again = await create(expense({ clientId })).expect(200);

    expect(again.body.entry.id).toBe(first.body.entry.id);
    expect(again.body.duplicate).toBe(true);
    expect(await prisma.entry.count()).toBe(1);
  });

  it('vale para o parcelamento inteiro: nenhuma parcela a mais', async () => {
    const body = expense({ ...(await creditPaymentOf(app, cookie)), clientId, amountCents: 30000, installments: { count: 3, mode: 'TOTAL' } });
    const first = await create(body).expect(201);
    const again = await create(body).expect(200);

    expect(again.body.entries.map((e: { id: number }) => e.id)).toEqual(first.body.entries.map((e: { id: number }) => e.id));
    expect(await prisma.entry.count()).toBe(3);
  });

  it('dois envios ao mesmo tempo criam um lançamento só', async () => {
    const [a, b] = await Promise.all([create(expense({ clientId })), create(expense({ clientId }))]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(await prisma.entry.count()).toBe(1);
  });

  it('o código é por conta: o de outra conta não interfere (RN-04)', async () => {
    await create(expense({ clientId })).expect(201);
    const other = await createVerifiedUser(app, 'bia@example.com');
    const otherFood = await categoryId('Alimentação', other);
    const otherPix = await paymentMethodIdOf(app, other);

    const response = await create(expense({ clientId, categoryId: otherFood, paymentMethodId: otherPix }), other).expect(201);
    expect(response.body.duplicate).toBeUndefined();
    expect(await prisma.entry.count()).toBe(2);
  });

  it('sem código, cada envio cria um lançamento, como antes', async () => {
    await create(expense()).expect(201);
    await create(expense()).expect(201);
    expect(await prisma.entry.count()).toBe(2);
  });

  it('recusa código fora do formato', async () => {
    const response = await create(expense({ clientId: 'não-é-um-código' }));
    expect(response.status).toBe(400);
    expect(response.body.error.fields[0].path).toBe('clientId');
  });

  it('um lançamento recusado pela regra não fica guardado com o código', async () => {
    await create(expense({ clientId, amountCents: 0 })).expect(400);
    await create(expense({ clientId })).expect(201);
  });
});
