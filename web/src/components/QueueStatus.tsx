import { useEffect, useState, useSyncExternalStore } from 'react';
import { formatDate } from '../../../shared/period';
import { discardQueued, flushQueue, QUEUE_SENT_EVENT, retryQueued, useEntryQueue } from '../lib/entryQueue';
import { formatSigned } from '../lib/money';
import { Sheet } from './Sheet';

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/** Recarrega a tela quando a fila grava lançamentos no servidor (RN-87). */
export function useReloadOnQueueSent(reload: () => void): void {
  useEffect(() => {
    window.addEventListener(QUEUE_SENT_EVENT, reload);
    return () => window.removeEventListener(QUEUE_SENT_EVENT, reload);
  }, [reload]);
}

/**
 * Situação da fila de lançamentos feitos sem internet (RN-87), logo abaixo do topo:
 * sem conexão, aguardando envio, recusados e enviados agora.
 * Envia sozinha ao abrir o app, quando a internet volta e quando o app volta para a tela.
 */
export function QueueStatus({ userId }: { userId: number }) {
  const queue = useEntryQueue(userId);
  const online = useOnline();
  const [sending, setSending] = useState(false);
  const [justSent, setJustSent] = useState(0);
  const [open, setOpen] = useState(false);

  async function send() {
    setSending(true);
    const sent = await flushQueue(userId).finally(() => setSending(false));
    if (sent > 0) setJustSent(sent);
  }

  useEffect(() => {
    void send();
    const onVisible = () => document.visibilityState === 'visible' && void send();
    // O aviso de que a internet voltou costuma chegar antes de a conexão funcionar de verdade: espera um pouco.
    let onlineTimer: ReturnType<typeof setTimeout> | undefined;
    const onOnline = () => {
      clearTimeout(onlineTimer);
      onlineTimer = setTimeout(() => void send(), 1500);
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(onlineTimer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  // Ainda há pendentes e o aparelho diz estar conectado (o envio anterior falhou): tenta de novo a cada 30 segundos.
  const hasPending = queue.some((item) => item.status === 'pending');
  useEffect(() => {
    if (!hasPending || !online) return;
    const timer = setInterval(() => void send(), 30_000);
    return () => clearInterval(timer);
  }, [hasPending, online, userId]);

  useEffect(() => {
    if (!justSent) return;
    const timer = setTimeout(() => setJustSent(0), 4000);
    return () => clearTimeout(timer);
  }, [justSent]);

  const pending = queue.filter((item) => item.status === 'pending').length;
  const rejected = queue.length - pending;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  if (queue.length === 0 && online && !justSent) return null;

  return (
    <>
      <div className={`queue-status ${queue.length === 0 && online ? 'queue-status--ok' : ''}`} role="status">
        {queue.length === 0 && justSent > 0 && (
          <span className="queue-status__item">
            ✓ {plural(justSent, 'lançamento enviado', 'lançamentos enviados')}
          </span>
        )}
        {!online && queue.length === 0 && (
          <span className="queue-status__item">
            Sem internet. Você pode lançar normalmente: os lançamentos ficam neste aparelho e são enviados quando a conexão voltar.
          </span>
        )}
        {pending > 0 && (
          <span className="queue-status__item">
            ⏳ {plural(pending, 'lançamento aguardando envio', 'lançamentos aguardando envio')}
            {!online && ' (sem internet)'}
          </span>
        )}
        {rejected > 0 && (
          <span className="queue-status__item queue-status__item--error">⚠ {plural(rejected, 'recusado', 'recusados')}</span>
        )}
        {queue.length > 0 && (
          <span className="queue-status__actions">
            {pending > 0 && online && (
              <button type="button" className="link-button small" onClick={() => void send()} disabled={sending}>
                {sending ? 'Enviando…' : 'Enviar agora'}
              </button>
            )}
            <button type="button" className="link-button small" onClick={() => setOpen(true)}>
              Ver
            </button>
          </span>
        )}
      </div>

      {open && (
        <Sheet title="Lançamentos neste aparelho" onClose={() => setOpen(false)}>
          <p className="muted small">
            Feitos sem internet. Os que aguardam envio vão sozinhos quando a conexão voltar; os recusados precisam de você.
          </p>
          {queue.length === 0 ? (
            <p className="muted small">Nenhum lançamento aguardando.</p>
          ) : (
            <ul className="list">
              {queue.map((item) => (
                <li key={item.clientId}>
                  <div className="list__item list__item--static queue-item">
                    <span className="entry__text">
                      <span className="list__label">{item.label}</span>
                      <span className="muted small">
                        {formatDate(item.date)} · {formatSigned(item.amountCents, item.type)}
                      </span>
                      {item.status === 'pending' ? (
                        <span className="badge">Aguardando envio</span>
                      ) : (
                        <>
                          <span className="badge badge--danger">Recusado</span>
                          <span className="small queue-item__error">{item.error}</span>
                        </>
                      )}
                    </span>
                    <span className="queue-item__actions">
                      {item.status === 'rejected' && (
                        <button
                          type="button"
                          className="link-button small"
                          onClick={() => {
                            retryQueued(userId, item.clientId);
                            void send();
                          }}
                        >
                          Tentar de novo
                        </button>
                      )}
                      <button
                        type="button"
                        className="link-button small"
                        onClick={() => {
                          if (window.confirm('Descartar este lançamento? Ele ainda não foi enviado e será perdido.')) discardQueued(userId, item.clientId);
                        }}
                      >
                        Descartar
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Sheet>
      )}
    </>
  );
}
