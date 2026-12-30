import { useCallback, useEffect, useRef, useState } from 'react';
import { addDays, formatDate, parseDate, periodContaining, shiftPeriod, today } from '../../../shared/period';
import type { User } from '../auth/AuthContext';
import { EntrySheet, entryLabel, PAID_LABELS, type Entry, type EntrySheetMode } from '../components/EntrySheet';
import { CheckButton } from '../components/CheckButton';
import { Alert } from '../components/Form';
import { PeriodNav } from '../components/PeriodNav';
import { useReloadOnQueueSent } from '../components/QueueStatus';
import { useEntryQueue } from '../lib/entryQueue';
import { api } from '../lib/api';
import { CATEGORY_COLORS, type Category, type CategoryType } from '../lib/categories';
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
  const [type, setType] = useState<CategoryType | 'ALL'>('ALL');
  const [categoryId, setCategoryId] = useState<number | 'ALL'>('ALL');
  // RN-71: "m:<id>" filtra por forma de pagamento; "c:<id>", por cartão.
  const [payment, setPayment] = useState<string>('ALL');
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
    const params = new URLSearchParams({ start: period.start, end: period.end });
    if (type !== 'ALL') params.set('type', type);
    if (categoryId !== 'ALL') params.set('categoryId', String(categoryId));
    if (payment.startsWith('m:')) params.set('paymentMethodId', payment.slice(2));
    if (payment.startsWith('c:')) params.set('cardId', payment.slice(2));
    try {
      const result = await api<{ entries: Entry[]; totals: Totals }>(`/entries?${params}`);
      if (request !== lastRequest.current) return;
      setData(result);
      setLoadError(null);
    } catch (err) {
      if (request !== lastRequest.current) return;
      setLoadError(err instanceof Error ? err.message : 'Erro ao carregar os lançamentos.');
    }
  }, [period.start, period.end, type, categoryId, payment]);

  useEffect(() => {
    void load();
  }, [load]);
  useReloadOnQueueSent(load);

  // RN-87: o que ainda está só neste aparelho, no período e nos filtros escolhidos.
  const queued = queue.filter(
    (item) =>
      item.date >= period.start &&
      item.date <= period.end &&
      (type === 'ALL' || item.type === type) &&
      (categoryId === 'ALL' || item.payload.categoryId === categoryId),
  );

  const byId = new Map<number, Category>((categories ?? []).map((c) => [c.id, c]));
  const filterOptions = (categories ?? []).filter((c) => type === 'ALL' || c.type === type);

  function changeType(next: CategoryType | 'ALL') {
    setType(next);
    if (next === 'INCOME') setPayment('ALL');
    // A categoria escolhida pode não existir no novo tipo.
    if (categoryId !== 'ALL' && next !== 'ALL' && byId.get(categoryId)?.type !== next) setCategoryId('ALL');
  }

  // RN-54: aviso quando uma compra reabre uma fatura já paga.
  const [notice, setNotice] = useState<string | null>(null);

  function handleSaved(date: string, warning?: string) {
    setSheet(null);
    setNotice(warning ?? null);
    const target = offsetOf(date, user);
    if (target !== offset) setOffset(target);
    else void load();
  }

  const groups: { date: string; entries: Entry[] }[] = [];
  for (const entry of data?.entries ?? []) {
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
          <PeriodNav period={period} offset={offset} onChange={setOffset} />
        </div>
      </div>

      {/* No PC: a lista à esquerda; totais e filtros numa coluna fixa à direita. */}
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
                <span className="muted small">Diferença</span>
                {(() => {
                  const difference = totals.incomePaid + totals.incomePending - totals.expensePaid - totals.expensePending;
                  return <strong className={`amount ${difference < 0 ? 'amount--expense' : ''}`}>{formatMoney(difference)}</strong>;
                })()}
              </div>
              {hasPending && (
                <p className="summary__projected small">
                  Ainda pendente: {formatSigned(totals.incomePending, 'INCOME')} em receitas e {formatSigned(totals.expensePending, 'EXPENSE')} em
                  despesas (as compras no cartão ficam pendentes até a fatura ser paga).
                </p>
              )}
            </section>
          )}

          <div className="filters">
            <div className="segmented segmented--three" role="radiogroup" aria-label="Filtrar por tipo">
              {(
                [
                  ['ALL', 'Todos'],
                  ['INCOME', 'Receitas'],
                  ['EXPENSE', 'Despesas'],
                ] as const
              ).map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={type === value} className="segmented__option" onClick={() => changeType(value)}>
                  {label}
                </button>
              ))}
            </div>
            <label className="visually-hidden" htmlFor="filter-category">
              Filtrar por categoria
            </label>
            <select
              id="filter-category"
              className="filters__select"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
            >
              <option value="ALL">Todas as categorias</option>
              {filterOptions.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            {type !== 'INCOME' && methods && cards && (
              <>
                <label className="visually-hidden" htmlFor="filter-payment">
                  Filtrar por forma de pagamento
                </label>
                <select id="filter-payment" className="filters__select" value={payment} onChange={(e) => setPayment(e.target.value)}>
                  <option value="ALL">Todas as formas de pagamento</option>
                  {methods.map((method) => (
                    <option key={method.id} value={`m:${method.id}`}>
                      {method.name}
                    </option>
                  ))}
                  {cards.length > 0 && (
                    <optgroup label="Cartões">
                      {cards.map((card) => (
                        <option key={card.id} value={`c:${card.id}`}>
                          {card.name}
                          {card.archived ? ' (arquivado)' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </>
            )}
          </div>

        </div>
        <div className="entries__main">
          {(loadError || categoriesError) && <Alert kind="error">{loadError ?? categoriesError}</Alert>}
          {notice && <Alert kind="warning">{notice}</Alert>}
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
              <p>Nenhum lançamento neste período{type !== 'ALL' || categoryId !== 'ALL' || payment !== 'ALL' ? ' com esses filtros' : ''}.</p>
              <p className="muted small">Toque em “+” para registrar uma receita ou despesa.</p>
            </div>
          )}

          {groups.map((group) => (
            <section key={group.date} className="day">
              <h2 className="day__title">{dayHeading(group.date)}</h2>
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
