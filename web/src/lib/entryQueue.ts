import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';

/**
 * Fila de lançamentos feitos sem internet (RN-87). Fica guardada no aparelho, por conta, e é enviada
 * sozinha quando a conexão volta. Cada item leva o código do aparelho (RN-86): reenviar não duplica.
 */

export type QueuedEntry = {
  clientId: string;
  /** Corpo do POST /api/entries, já com o clientId. */
  payload: Record<string, unknown> & { clientId: string };
  /** Para a lista: descrição ou categoria, valor, tipo e data. */
  label: string;
  amountCents: number;
  type: 'INCOME' | 'EXPENSE';
  date: string;
  queuedAt: string;
  status: 'pending' | 'rejected';
  /** Motivo da recusa, como o servidor explicou. */
  error?: string;
};

/** O que fazer com um item depois de uma tentativa de envio que falhou. */
export type FailureAction = { kind: 'retry' } | { kind: 'stop' } | { kind: 'reject'; message: string };

/**
 * Sem conexão, servidor fora do ar ou limite de requisições: tenta de novo depois.
 * Sessão expirada ou e-mail não confirmado: para a fila até a pessoa entrar de novo.
 * Qualquer outra recusa é da regra (dados inválidos, cartão excluído...): o item fica recusado, com o motivo.
 */
export function failureAction(error: unknown): FailureAction {
  if (!(error instanceof ApiError)) return { kind: 'retry' };
  if (error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500) return { kind: 'retry' };
  if (error.status === 401 || error.code === 'EMAIL_NOT_VERIFIED') return { kind: 'stop' };
  const details = Object.values(error.fields);
  return { kind: 'reject', message: details.length > 0 ? details.join(' ') : error.message };
}

export function withoutItem(queue: QueuedEntry[], clientId: string): QueuedEntry[] {
  return queue.filter((item) => item.clientId !== clientId);
}

export function withStatus(queue: QueuedEntry[], clientId: string, status: QueuedEntry['status'], error?: string): QueuedEntry[] {
  return queue.map((item) => (item.clientId === clientId ? { ...item, status, error } : item));
}

// ---------------------------------------------------------------------------
// Armazenamento no aparelho
// ---------------------------------------------------------------------------

const keyOf = (userId: number) => `pp-fila-${userId}`;
const listeners = new Set<() => void>();
const snapshots = new Map<number, QueuedEntry[]>();

export function readQueue(userId: number): QueuedEntry[] {
  const cached = snapshots.get(userId);
  if (cached) return cached;
  let queue: QueuedEntry[] = [];
  try {
    queue = JSON.parse(localStorage.getItem(keyOf(userId)) ?? '[]') as QueuedEntry[];
  } catch {
    queue = [];
  }
  snapshots.set(userId, queue);
  return queue;
}

function writeQueue(userId: number, queue: QueuedEntry[]): void {
  snapshots.set(userId, queue);
  if (queue.length === 0) localStorage.removeItem(keyOf(userId));
  else localStorage.setItem(keyOf(userId), JSON.stringify(queue));
  for (const listener of listeners) listener();
}

export function enqueueEntry(userId: number, item: Omit<QueuedEntry, 'queuedAt' | 'status'>): void {
  writeQueue(userId, [...withoutItem(readQueue(userId), item.clientId), { ...item, queuedAt: new Date().toISOString(), status: 'pending' }]);
}

export function discardQueued(userId: number, clientId: string): void {
  writeQueue(userId, withoutItem(readQueue(userId), clientId));
}

export function retryQueued(userId: number, clientId: string): void {
  writeQueue(userId, withStatus(readQueue(userId), clientId, 'pending'));
}

/** Outra aba mudou a fila: relê. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (!event.key?.startsWith('pp-fila-')) return;
    snapshots.clear();
    for (const listener of listeners) listener();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A fila da conta, atualizada sozinha quando muda. */
export function useEntryQueue(userId: number): QueuedEntry[] {
  return useSyncExternalStore(subscribe, () => readQueue(userId));
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

/** Avisado depois de um envio que gravou algo, para as telas recarregarem. */
export const QUEUE_SENT_EVENT = 'pp-fila-enviada';

let sending: Promise<number> | null = null;

async function sendPending(userId: number): Promise<number> {
  let sent = 0;
  for (const item of readQueue(userId).filter((i) => i.status === 'pending')) {
    try {
      await api('/entries', { method: 'POST', body: JSON.stringify(item.payload) });
      writeQueue(userId, withoutItem(readQueue(userId), item.clientId));
      sent += 1;
    } catch (error) {
      const action = failureAction(error);
      if (action.kind === 'reject') {
        writeQueue(userId, withStatus(readQueue(userId), item.clientId, 'rejected', action.message));
        continue;
      }
      break; // sem conexão ou sem sessão: o resto espera a próxima oportunidade
    }
  }
  if (sent > 0) window.dispatchEvent(new CustomEvent(QUEUE_SENT_EVENT, { detail: sent }));
  return sent;
}

/** Envia os itens pendentes, em ordem. Devolve quantos foram gravados. Um envio por vez. */
export function flushQueue(userId: number): Promise<number> {
  if (sending) return sending;
  // A trava é solta depois de guardada: com a fila vazia, o envio termina na hora, e soltá-la dentro dele
  // (antes de ser guardada) deixaria a trava presa para sempre.
  const run = sendPending(userId).finally(() => {
    if (sending === run) sending = null;
  });
  sending = run;
  return run;
}

/** Código do lançamento (RN-86). `randomUUID` só existe em HTTPS ou localhost; fora disso, o mesmo formato. */
export function newClientId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
