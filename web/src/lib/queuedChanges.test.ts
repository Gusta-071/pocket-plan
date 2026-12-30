import { describe, expect, it } from 'vitest';
import type { Entry } from '../components/EntrySheet';
import type { QueuedEntry } from './entryQueue';
import { withQueuedChanges } from './queuedChanges';

const entry = (id: number, extra: Partial<Entry> = {}): Entry => ({
  id,
  number: id,
  type: 'EXPENSE',
  amountCents: 1000,
  date: '2026-12-10',
  categoryId: 1,
  description: 'Mercado',
  paid: false,
  overdue: false,
  paymentMethodId: 1,
  cardId: null,
  payDate: '2026-12-10',
  installment: null,
  series: null,
  ...extra,
});

const queued = (extra: Partial<QueuedEntry>): QueuedEntry => ({
  clientId: String(Math.random()),
  payload: {},
  label: 'x',
  amountCents: 1000,
  type: 'EXPENSE',
  date: '2026-12-10',
  queuedAt: '2026-12-29T12:00:00.000Z',
  status: 'pending',
  ...extra,
});

describe('mudanças da fila na lista (RN-87a)', () => {
  it('edição e check aparecem no lançamento, marcado como aguardando envio', () => {
    const { entries, waiting } = withQueuedChanges(
      [entry(1), entry(2)],
      [queued({ op: 'update', entryId: 1, payload: { amountCents: 777, description: 'Feira' } }), queued({ op: 'paid', entryId: 2, payload: { paid: true } })],
      '2026-12-29',
    );
    expect(entries[0]).toMatchObject({ amountCents: 777, description: 'Feira' });
    expect(entries[1]).toMatchObject({ paid: true, overdue: false });
    expect([...waiting]).toEqual([1, 2]);
  });

  it('exclusão tira da lista, conforme a escolha na repetição e o parcelamento inteiro', () => {
    const series = { id: 9, count: 3 };
    const list = [
      entry(1, { series, date: '2026-10-10' }),
      entry(2, { series, date: '2026-11-10' }),
      entry(3, { series, date: '2026-12-10' }),
      entry(4, { installment: { id: 5, number: 1, count: 2 } }),
      entry(5, { installment: { id: 5, number: 2, count: 2 } }),
      entry(6),
    ];
    const ids = (q: QueuedEntry[]) => withQueuedChanges(list, q, '2026-12-29').entries.map((e) => e.id);
    expect(ids([queued({ op: 'delete', entryId: 2, scope: 'following' })])).toEqual([1, 4, 5, 6]);
    expect(ids([queued({ op: 'delete', entryId: 2, scope: 'all' })])).toEqual([4, 5, 6]);
    expect(ids([queued({ op: 'delete', entryId: 2 })])).toEqual([1, 3, 4, 5, 6]);
    expect(ids([queued({ op: 'delete', entryId: 5 })])).toEqual([1, 2, 3, 6]);
  });

  it('itens recusados e lançamentos novos não mudam a lista', () => {
    const { entries, waiting } = withQueuedChanges(
      [entry(1)],
      [queued({ op: 'update', entryId: 1, payload: { amountCents: 5 }, status: 'rejected' }), queued({})],
      '2026-12-29',
    );
    expect(entries[0]!.amountCents).toBe(1000);
    expect(waiting.size).toBe(0);
  });
});
