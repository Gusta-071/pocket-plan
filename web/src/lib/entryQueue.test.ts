import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { enqueueEntry, failureAction, flushQueue, newClientId, readQueue, withoutItem, withStatus, type QueuedEntry } from './entryQueue';

const item = (clientId: string): QueuedEntry => ({
  clientId,
  payload: { clientId },
  label: 'Mercado',
  amountCents: 1000,
  type: 'EXPENSE',
  date: '2026-12-24',
  queuedAt: '2026-12-24T12:00:00.000Z',
  status: 'pending',
});

describe('fila de lançamentos sem internet (RN-87)', () => {
  it('sem conexão, servidor fora do ar ou limite de requisições: tenta de novo depois', () => {
    expect(failureAction(new TypeError('Failed to fetch'))).toEqual({ kind: 'retry' });
    for (const status of [0, 408, 429, 500, 503]) expect(failureAction(new ApiError(status, null))).toEqual({ kind: 'retry' });
  });

  it('sessão expirada ou e-mail não confirmado: para a fila sem recusar o item', () => {
    expect(failureAction(new ApiError(401, null))).toEqual({ kind: 'stop' });
    expect(failureAction(new ApiError(403, { error: { code: 'EMAIL_NOT_VERIFIED', message: 'Confirme o e-mail.' } }))).toEqual({ kind: 'stop' });
  });

  it('recusa da regra: o item fica recusado com o motivo explicado pelo servidor', () => {
    const invalid = new ApiError(400, { error: { code: 'VALIDATION_ERROR', message: 'Dados inválidos.', fields: [{ path: 'cardId', message: 'Cartão não encontrado.' }] } });
    expect(failureAction(invalid)).toEqual({ kind: 'reject', message: 'Cartão não encontrado.' });
    const notFound = new ApiError(404, { error: { code: 'NOT_FOUND', message: 'Categoria não encontrada.' } });
    expect(failureAction(notFound)).toEqual({ kind: 'reject', message: 'Categoria não encontrada.' });
  });

  it('tira e marca itens pelo código, sem mexer nos outros', () => {
    const queue = [item('a'), item('b')];
    expect(withoutItem(queue, 'a').map((i) => i.clientId)).toEqual(['b']);
    const marked = withStatus(queue, 'b', 'rejected', 'Cartão não encontrado.');
    expect(marked[0]).toEqual(queue[0]);
    expect(marked[1]).toMatchObject({ status: 'rejected', error: 'Cartão não encontrado.' });
  });

  it('o código do lançamento é um UUID v4 (RN-86)', () => {
    const id = newClientId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newClientId()).not.toBe(id);
  });
});

describe('envio da fila (RN-87)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('com a fila vazia ao abrir o app, os envios seguintes ainda acontecem', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    vi.stubGlobal('window', { dispatchEvent: vi.fn(), addEventListener: vi.fn() });
    const fetch = vi.fn(async () => new Response(JSON.stringify({ entry: {} }), { status: 201 }));
    vi.stubGlobal('fetch', fetch);

    expect(await flushQueue(99)).toBe(0); // abriu o app sem nada na fila
    const { queuedAt: _q, status: _s, ...rest } = item('c');
    enqueueEntry(99, rest);
    expect(await flushQueue(99)).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readQueue(99)).toEqual([]);
  });
});
