import { useState, type FormEvent } from 'react';
import { CATEGORY_COLORS, type Category, type CategoryType } from '../lib/categories';
import type { Card, PaymentMethod } from '../lib/payments';
import { Field } from './Form';
import { Sheet } from './Sheet';

/** RN-71a: filtros da lista de lançamentos. Lista vazia: sem esse filtro. */
export type EntryFilters = {
  /** RN-71b: texto ou número do lançamento; vazio, sem busca. Busca em todos os meses. */
  search: string;
  /** Vazio ou os dois tipos: todos. */
  types: CategoryType[];
  categoryIds: number[];
  methodIds: number[];
  cardIds: number[];
};

export const NO_FILTERS: EntryFilters = { search: '', types: [], categoryIds: [], methodIds: [], cardIds: [] };

/** Quantos filtros estão em uso (tipo, categoria e forma de pagamento), para o número no botão. */
export function activeFilterCount(filters: EntryFilters): number {
  return (filters.search ? 1 : 0) + (filters.types.length === 1 ? 1 : 0) + (filters.categoryIds.length > 0 ? 1 : 0) + (filters.methodIds.length + filters.cardIds.length > 0 ? 1 : 0);
}

/** O tipo único escolhido, ou `null` quando aparecem receitas e despesas. */
export function singleType(filters: EntryFilters): CategoryType | null {
  return filters.types.length === 1 ? filters.types[0]! : null;
}

const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

const TYPE_OPTIONS: [CategoryType, string][] = [
  ['INCOME', 'Receitas'],
  ['EXPENSE', 'Despesas'],
];

type Props = {
  value: EntryFilters;
  categories: Category[];
  methods: PaymentMethod[];
  cards: Card[];
  onApply: (filters: EntryFilters) => void;
  onClose: () => void;
};

/** RN-71a: escolhe os filtros e só aplica ao tocar em Aplicar. Cada filtro aceita mais de uma opção. */
export function EntryFiltersSheet({ value, categories, methods, cards, onApply, onClose }: Props) {
  const [draft, setDraft] = useState<EntryFilters>(value);
  const type = singleType(draft);
  const visibleCategories = categories.filter((c) => type === null || c.type === type);
  // Receitas não têm forma de pagamento (RN-67).
  const showPayment = type !== 'INCOME';

  function apply(event?: FormEvent) {
    event?.preventDefault();
    const types = draft.types.length === 2 ? [] : draft.types;
    const only = types.length === 1 ? types[0] : null;
    // Uma categoria de outro tipo, ou uma forma de pagamento com só receitas, não teria o que mostrar.
    const categoryIds = draft.categoryIds.filter((id) => only === null || categories.find((c) => c.id === id)?.type === only);
    const payment = only === 'INCOME' ? { methodIds: [], cardIds: [] } : { methodIds: draft.methodIds, cardIds: draft.cardIds };
    onApply({ search: draft.search.trim().slice(0, 60), types, categoryIds, ...payment });
  }

  const chip = (key: string, label: string, pressed: boolean, onClick: () => void, color?: string) => (
    <button key={key} type="button" className="filter-chip" aria-pressed={pressed} onClick={onClick}>
      {color && <span className="color-dot color-dot--small" style={{ background: color }} aria-hidden="true" />}
      {label}
    </button>
  );

  return (
    <Sheet title="Filtros" onClose={onClose}>
      <form className="form" onSubmit={apply}>
        <Field
          label="Buscar"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={60}
          placeholder="Ex.: Netflix ou #12"
          value={draft.search}
          onChange={(e) => setDraft((d) => ({ ...d, search: e.target.value }))}
          hint="Na descrição, na categoria ou pelo número do lançamento. Procura em todos os meses."
        />

        <fieldset className="filter-group">
          <legend>Tipo</legend>
          <div className="filter-chips">
            {TYPE_OPTIONS.map(([t, label]) => chip(t, label, draft.types.includes(t), () => setDraft((d) => ({ ...d, types: toggle(d.types, t) }))))}
          </div>
          <span className="muted small">Nenhum ou os dois: receitas e despesas.</span>
        </fieldset>

        <fieldset className="filter-group">
          <legend>Categorias</legend>
          <div className="filter-chips">
            {visibleCategories.map((c) =>
              chip(
                `c${c.id}`,
                c.name,
                draft.categoryIds.includes(c.id),
                () => setDraft((d) => ({ ...d, categoryIds: toggle(d.categoryIds, c.id) })),
                CATEGORY_COLORS[c.color].hex,
              ),
            )}
          </div>
          <span className="muted small">Nenhuma marcada: todas.</span>
        </fieldset>

        {showPayment && (
          <fieldset className="filter-group">
            <legend>Forma de pagamento</legend>
            <div className="filter-chips">
              {methods.map((m) => chip(`m${m.id}`, m.name, draft.methodIds.includes(m.id), () => setDraft((d) => ({ ...d, methodIds: toggle(d.methodIds, m.id) }))))}
              {cards.map((c) =>
                chip(
                  `k${c.id}`,
                  c.archived ? `${c.name} (arquivado)` : c.name,
                  draft.cardIds.includes(c.id),
                  () => setDraft((d) => ({ ...d, cardIds: toggle(d.cardIds, c.id) })),
                  CATEGORY_COLORS[c.color].hex,
                ),
              )}
            </div>
            <span className="muted small">Nenhuma marcada: todas. Com uma forma marcada, só aparecem despesas.</span>
          </fieldset>
        )}

        <button className="button" type="submit">
          Aplicar
        </button>
        <button className="button button--ghost" type="button" onClick={() => onApply(NO_FILTERS)}>
          Limpar filtros
        </button>
      </form>
    </Sheet>
  );
}
