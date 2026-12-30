import { useCallback, useEffect, useRef, useState } from 'react';
import { addDays, formatDate, parseDate, periodContaining, shiftPeriod, today } from '../../../shared/period';
import type { User } from '../auth/AuthContext';
import { EntrySheet, entryLabel, PAID_LABELS, type Entry, type EntrySheetMode } from '../components/EntrySheet';
import { CheckButton } from '../components/CheckButton';
import { activeFilterCount, EntryFiltersSheet, NO_FILTERS, singleType, type EntryFilters } from '../components/EntryFiltersSheet';
import { Alert } from '../components/Form';
import { PeriodNav } from '../components/PeriodNav';
import { useReloadOnQueueSent } from '../components/QueueStatus';
import { enqueueEntry, failureAction, newClientId, useEntryQueue } from '../lib/entryQueue';
import { withQueuedChanges } from '../lib/queuedChanges';
import { api } from '../lib/api';
import { CATEGORY_COLORS, type Category } from '../lib/categories';
import { formatMoney, formatSigned } from '../lib/money';
import { paymentLabel, usePayments } from '../lib/payments';
import { useCategories } from '../lib/useCategories';

type Totals = {
  incomePaid: number;
  incomePending: number;
  expensePaid: number;
  expensePending: number;
  result: number;
  projected: number;
  overdueCount: number;
};

const WEEKDAYS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

function dayHeading(date: string): string {
  const now = today();
  if (date === now) return 'Hoje';
  if (date === addDays(now, -1)) return 'Ontem';
  if (date === addDays(now, 1)) return 'Amanhã';
  const { year, month, day } = parseDate(date);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday} ${formatDate(date).slice(0, 5)}`;
}

/** Na busca (RN-71b), os resultados podem ser de qualquer ano: a data vai completa. */
function fullDayHeading(date: string): string {
  const { year, month, day } = parseDate(date);
  return `${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${formatDate(date)}`;
}

/** Quantos períodos separam a data do período atual (para ir direto ao período de um lançamento). */
function offsetOf(date: string, user: User): number {
  const target = parseDate(periodContaining(date, user.monthStartDay, user.periodNaming).start);
  const current = parseDate(periodContaining(today(), user.monthStartDay, user.periodNaming).start);
  return (target.year - current.year) * 12 + (target.month - current.month);
}

export function EntriesPage({ user }: { user: User }) {
  // RN-87: sem internet, o formulário usa as categorias e formas de pagamento guardadas no aparelho.
  const { categories, error: categoriesError } = useCategories(true);
  const [offset, setOffset] = useState(0);
  // RN-71a: filtros aplicados; a janela de filtros abre por cima, com o botão acima do "+".
  const [filters, setFilters] = useState<EntryFilters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const type = singleType(filters) ?? 'ALL';
  const filterCount = activeFilterCount(filters);
  // O detalhe do que ainda está pendente fica atrás do "i".
  const [showPending, setShowPending] = useState(false);
  const { methods, cards } = usePayments(true);
  const queue = useEntryQueue(user.id);
  const [data, setData] = useState<{ entries: Entry[]; totals: Totals } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<EntrySheetMode | null>(null);

  const period = shiftPeriod(today(), offset, user.monthStartDay, user.periodNaming);

  // Número da última busca: ao trocar de período ou filtro rápido, respostas de buscas
  // antigas podem chegar depois da atual e são descartadas.
  const lastRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++lastRequest.current;
    // RN-71b: a busca procura em todos os meses.
    const params = new URLSearchParams(filters.search ? { q: filters.search } : { start: period.start, end: period.end });
    if (filters.types.length > 0) params.set('type', filters.types.join(','));
    if (filters.categoryIds.length > 0) params.set('categoryId', filters.categoryIds.join(','));
    if (filters.methodIds.length > 0) params.set('paymentMethodId', filters.methodIds.join(','));
    if (filters.cardIds.length > 0) params.set('cardId', filters.cardIds.join(','));
    try {
      const result = await api<{ entries: Entry[]; totals: Totals }>(`/entries?${params}`);
      if (request !== lastRequest.current) return;
      setData(result);
      setLoadError(null);
    } catch (err) {
      if (request !== lastRequest.current) return;
      setLoadError(err instanceof Error ? err.message : 'Erro ao carregar os lançamentos.');
    }
  }, [period.start, period.end, filters]);

  useEffect(() => {
    void load();
  }, [load]);
  useReloadOnQueueSent(load);

  // RN-87: o que ainda está só neste aparelho, no período e nos filtros escolhidos.
  const searchText = filters.search.toLowerCase();
  // RN-87a: as mudanças ainda na fila já aparecem na lista.
  const shown = withQueuedChanges(data?.entries ?? [], queue, today());
  const queued = queue.filter(
    (item) =>
      (item.op ?? 'create') === 'create' &&
      (searchText ? item.label.toLowerCase().includes(searchText) : item.date >= period.start && item.date <= period.end) &&
      (filters.types.length === 0 || filters.types.includes(item.type)) &&
      (filters.categoryIds.length === 0 || filters.categoryIds.includes(Number(item.payload.categoryId))),
  );

  const byId = new Map<number, Category>((categories ?? []).map((c) => [c.id, c]));

  /** RN-71a: resumo dos filtros em uso, para o aviso acima da lista. */
  function filterSummary(): string {
    const parts: string[] = [];
    if (filters.search) parts.push(`“${filters.search}” em todos os meses`);
    if (type !== 'ALL') parts.push(type === 'INCOME' ? 'Receitas' : 'Despesas');
    const names = filters.categoryIds.map((id) => byId.get(id)?.name).filter(Boolean) as string[];
    if (names.length > 0) parts.push(names.length <= 2 ? names.join(', ') : `${names.length} categorias`);
    const payments = [
      ...filters.methodIds.map((id) => methods?.find((m) => m.id === id)?.name),
      ...filters.cardIds.map((id) => cards?.find((c) => c.id === id)?.name),
    ].filter(Boolean) as string[];
    if (payments.length > 0) parts.push(payments.length <= 2 ? payments.join(', ') : `${payments.length} formas de pagamento`);
    return parts.join(' · ');
  }

  // RN-54: aviso quando uma compra reabre uma fatura já paga.
  const [notice, setNotice] = useState<string | null>(null);

  function handleSaved(date: string, warning?: string) {
    setSheet(null);
    setNotice(warning ?? null);
    const target = offsetOf(date, user);
    if (target !== offset && !filters.search) setOffset(target);
    else void load();
  }

  const groups: { date: string; entries: Entry[] }[] = [];
  for (const entry of shown.entries) {
    const last = groups.at(-1);
    if (last?.date === entry.date) last.entries.push(entry);
    else groups.push({ date: entry.date, entries: [entry] });
  }

  /**
   * RN-22b: marca/desmarca direto na lista. O check muda na hora; os totais vêm da API em seguida.
   * Se a API falhar, o check volta ao que era.
   */
  async function togglePaid(entry: Entry) {
    const paid = !entry.paid;
    const patch = (value: boolean) =>
      setData((current) =>
        current && {
          ...current,
          entries: current.entries.map((e) => (e.id === entry.id ? { ...e, paid: value, overdue: !value && e.date < today() } : e)),
        },
      );
    patch(paid);
    try {
      await api(`/entries/${entry.id}/paid`, { method: 'PATCH', body: JSON.stringify({ paid }) });
      void load();
    } catch (err) {
      patch(entry.paid);
      // RN-87a: sem internet, o check entra na fila; a lista o mostra até o envio.
      if (failureAction(err).kind === 'retry') {
        enqueueEntry(user.id, {
          clientId: newClientId(),
          op: 'paid',
          entryId: entry.id,
          payload: { paid },
          label: `${paid ? 'Marcar' : 'Desmarcar'} o #${entry.number}: ${entryLabel(entry, byId.get(entry.categoryId)?.name ?? 'lançamento')}`,
          amountCents: entry.amountCents,
          type: entry.type,
          date: entry.date,
        });
        return;
      }
      setLoadError(err instanceof Error ? err.message : 'Não foi possível atualizar o lançamento.');
    }
  }

  const totals = data?.totals;
  const hasPending = totals ? totals.incomePending + totals.expensePending > 0 : false;

  return (
    <>
      <div className="page-header wide-header">
        <h1>Lançamentos</h1>
        <div className="wide-header__period">
          {filters.search ? (
            <p className="muted search-period">Buscando em todos os meses</p>
          ) : (
            <PeriodNav period={period} offset={offset} onChange={setOffset} />
          )}
        </div>
      </div>

      {/* No PC: a lista à esquerda; os totais numa coluna fixa à direita. Os filtros abrem pelo botão de filtro (RN-71a). */}
      <div className="entries">
        <div className="entries__side">
          {totals && type !== 'ALL' && (
            // Filtrando um tipo só: o que já foi pago, o que está pendente e o total lançado no mês.
            <section className="card summary" aria-label="Totais do período">
              {(() => {
                const kind = type === 'INCOME' ? 'income' : 'expense';
                const paid = type === 'INCOME' ? totals.incomePaid : totals.expensePaid;
                const pending = type === 'INCOME' ? totals.incomePending : totals.expensePending;
                return (
                  <>
                    <div>
                      <span className="muted small">{type === 'INCOME' ? 'Recebido' : 'Pago'}</span>
                      <strong className={`amount amount--${kind}`}>{formatMoney(paid)}</strong>
                    </div>
                    <div>
                      <span className="muted small">{type === 'INCOME' ? 'A receber' : 'A pagar'}</span>
                      <strong className="amount">{formatMoney(pending)}</strong>
                    </div>
                    <div>
                      <span className="muted small">Total</span>
                      <strong className={`amount amount--${kind}`}>{formatMoney(paid + pending)}</strong>
                    </div>
                  </>
                );
              })()}
            </section>
          )}

          {totals && type === 'ALL' && (
            // RN-52a: esta lista segue a data da compra, então o resumo mostra o que foi lançado no mês.
            // O resultado em dinheiro (pela data de pagamento) fica no painel, com outro nome, para não confundir.
            <section className="card summary" aria-label="Totais do período">
              <div>
                <span className="muted small">Receitas</span>
                <strong className="amount amount--income">{formatMoney(totals.incomePaid + totals.incomePending)}</strong>
              </div>
              <div>
                <span className="muted small">Despesas</span>
                <strong className="amount amount--expense">{formatMoney(totals.expensePaid + totals.expensePending)}</strong>
              </div>
              <div>
                <span className="muted small summary__label">
                  Diferença
                  {hasPending && (
                    <button
                      type="button"
                      className="info-button"
                      aria-label="Ver o que ainda está pendente"
                      aria-expanded={showPending}
                      onClick={() => setShowPending((v) => !v)}
                    >
                      i
                    </button>
                  )}
                </span>
                {(() => {
                  const difference = totals.incomePaid + totals.incomePending - totals.expensePaid - totals.expensePending;
                  return <strong className={`amount ${difference < 0 ? 'amount--expense' : ''}`}>{formatMoney(difference)}</strong>;
                })()}
              </div>
              {hasPending && showPending && (
                <p className="summary__projected small">
                  Ainda pendente: {formatSigned(totals.incomePending, 'INCOME')} em receitas e {formatSigned(totals.expensePending, 'EXPENSE')} em
                  despesas (as compras no cartão ficam pendentes até a fatura ser paga).
                </p>
              )}
            </section>
          )}

        </div>
        <div className="entries__main">
          {(loadError || categoriesError) && <Alert kind="error">{loadError ?? categoriesError}</Alert>}
          {notice && <Alert kind="warning">{notice}</Alert>}
          {filterCount > 0 && (
            <div className="filter-bar" role="status">
              <span>
                <strong>Filtrado:</strong> {filterSummary()}
              </span>
              <button type="button" className="link-button" onClick={() => setFilters(NO_FILTERS)}>
                Limpar
              </button>
            </div>
          )}
          {!data && !loadError && (
            <p className="muted" role="status">
              Carregando…
            </p>
          )}

          {queued.length > 0 && (
            <section className="day">
              <h2 className="day__title">Neste aparelho</h2>
              <ul className="list">
                {queued.map((item) => (
                  <li key={item.clientId}>
                    <div className="list__item list__item--static entry">
                      <span className="entry__text">
                        <span className="list__label">{item.label}</span>
                        <span className="muted small">
                          {formatDate(item.date)}
                          {item.status === 'pending' ? (
                            <span className="badge">⏳ Aguardando envio</span>
                          ) : (
                            <span className="badge badge--danger">⚠ Recusado</span>
                          )}
                        </span>
                      </span>
                      <span className={`amount amount--${item.type === 'INCOME' ? 'income' : 'expense'}`}>
                        {formatSigned(item.amountCents, item.type)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data && groups.length === 0 && queued.length === 0 && (
            <div className="empty">
              <p>{filters.search ? 'Nada encontrado com essa busca.' : `Nenhum lançamento neste período${filterCount > 0 ? ' com esses filtros' : ''}.`}</p>
              <p className="muted small">Toque em “+” para registrar uma receita ou despesa.</p>
            </div>
          )}

          {groups.map((group) => (
            <section key={group.date} className="day">
              <h2 className="day__title">{filters.search ? fullDayHeading(group.date) : dayHeading(group.date)}</h2>
              <ul className="list">
                {group.entries.map((entry) => {
                  const category = byId.get(entry.categoryId);
                  const label = entryLabel(entry, category?.name ?? 'lançamento');
                  const paidLabel = PAID_LABELS[entry.type].toLowerCase();
                  return (
                    <li key={entry.id} className="entry-row">
                      {entry.cardId !== null ? (
                        // RN-54: no cartão, o check é o da fatura, nas Contas do mês.
                        <span
                          className={`card-mark ${entry.paid ? 'card-mark--paid' : ''}`}
                          title={entry.paid ? 'Paga com a fatura' : `Na fatura que vence em ${formatDate(entry.payDate)}`}
                          aria-label={entry.paid ? 'Paga com a fatura' : `Na fatura que vence em ${formatDate(entry.payDate)}`}
                          role="img"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                            <rect x="2" y="5" width="20" height="14" rx="2" />
                            <path d="M2 10h20" />
                          </svg>
                        </span>
                      ) : (
                        <CheckButton
                          checked={entry.paid}
                          overdue={entry.overdue}
                          label={`${label}: ${paidLabel}`}
                          doneLabel={paidLabel}
                          onToggle={() => void togglePaid(entry)}
                        />
                      )}
                      <button type="button" className="list__item entry" onClick={() => setSheet({ kind: 'edit', entry })}>
                        <span
                          className="color-dot"
                          style={{ background: category ? CATEGORY_COLORS[category.color].hex : undefined }}
                          aria-hidden="true"
                        />
                        <span className="entry__text">
                          <span className="list__label">{label}</span>
                          <span className="muted small">
                            {[
                              `#${entry.number}`,
                              entry.description ? category?.name : null,
                              paymentLabel(entry, methods ?? [], cards ?? []),
                              entry.cardId !== null ? `fatura ${formatDate(entry.payDate).slice(0, 5)}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                            {shown.waiting.has(entry.id) && <span className="badge">⏳ Aguardando envio</span>}
                            {entry.overdue ? (
                              <span className="badge badge--danger">Atrasado</span>
                            ) : (
                              !entry.paid && entry.cardId === null && <span className="badge">Pendente</span>
                            )}
                          </span>
                        </span>
                        <span className={`amount amount--${entry.type === 'INCOME' ? 'income' : 'expense'}`}>
                          {formatSigned(entry.amountCents, entry.type)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

        </div>
      </div>

      <button
        type="button"
        className="fab fab--filter"
        onClick={() => setFiltersOpen(true)}
        disabled={!categories || !methods || !cards}
        aria-label={filterCount > 0 ? `Filtros (${filterCount} em uso)` : 'Filtros'}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 5h18l-7 8.5V19l-4 2v-7.5L3 5z" />
        </svg>
        {filterCount > 0 && (
          <span className="fab__badge" aria-hidden="true">
            {filterCount}
          </span>
        )}
      </button>

      {filtersOpen && categories && methods && cards && (
        <EntryFiltersSheet
          value={filters}
          categories={categories}
          methods={methods}
          cards={cards}
          onClose={() => setFiltersOpen(false)}
          onApply={(next) => {
            setFilters(next);
            setFiltersOpen(false);
          }}
        />
      )}

      <button
        type="button"
        className="fab"
        onClick={() => setSheet({ kind: 'create', type: type === 'INCOME' ? 'INCOME' : 'EXPENSE' })}
        disabled={!categories || !methods || !cards}
      >
        <span aria-hidden="true">+</span>
        <span className="fab__label">Novo lançamento</span>
      </button>

      {sheet && categories && methods && cards && (
        <EntrySheet
          mode={sheet}
          categories={categories}
          methods={methods}
          cards={cards}
          onClose={() => setSheet(null)}
          onSaved={handleSaved}
        />
      )}
    </>
  );
}
