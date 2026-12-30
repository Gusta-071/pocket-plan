import type { Entry } from '../components/EntrySheet';
import type { QueuedEntry } from './entryQueue';

/** Campos de uma edição (RN-24) que a lista mostra. */
const EDITABLE = ['type', 'amountCents', 'date', 'categoryId', 'description', 'paid', 'paymentMethodId', 'cardId'] as const;

/**
 * RN-87a: a lista vinda do servidor com as mudanças que ainda estão na fila do aparelho, na ordem em que foram feitas.
 * Edições e checks aparecem no lançamento, que fica marcado como aguardando envio; exclusões o tiram da lista
 * (numa repetição, conforme a escolha; numa parcela, o parcelamento inteiro, como no servidor).
 * Só os itens que aguardam envio contam: um recusado não mudou nada.
 */
export function withQueuedChanges(entries: Entry[], queue: QueuedEntry[], today: string): { entries: Entry[]; waiting: Set<number> } {
  let result = entries;
  const waiting = new Set<number>();
  for (const item of queue) {
    if (item.status !== 'pending' || !item.op || item.op === 'create' || item.entryId === undefined) continue;
    const target = result.find((e) => e.id === item.entryId);
    if (!target) continue;

    if (item.op === 'delete') {
      const removed = (e: Entry) => {
        if (e.id === target.id) return true;
        if (target.installment) return e.installment?.id === target.installment.id;
        if (!target.series || e.series?.id !== target.series.id) return false;
        return item.scope === 'all' || (item.scope === 'following' && e.date >= target.date);
      };
      result = result.filter((e) => !removed(e));
      continue;
    }

    const changes: Partial<Entry> = {};
    for (const key of EDITABLE) {
      if (key in item.payload) (changes as Record<string, unknown>)[key] = item.payload[key];
    }
    result = result.map((e) => {
      if (e.id !== target.id) return e;
      const next = { ...e, ...changes };
      // RN-22a: com a data de pagamento que a lista já conhece (a do servidor volta depois do envio).
      return { ...next, overdue: !next.paid && next.payDate < today };
    });
    waiting.add(target.id);
  }
  return { entries: result, waiting };
}
