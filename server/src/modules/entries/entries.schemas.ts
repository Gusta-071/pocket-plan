import { z } from 'zod';
import { formatDate, isValidDate, maxEntryDate, MIN_ENTRY_DATE } from '../../../../shared/period.js';
import { CATEGORY_TYPES } from '../categories/categories.constants.js';

/** RN-20: maior que zero e no máximo R$ 10.000.000,00 (em centavos, RN-01). */
export const MAX_AMOUNT_CENTS = 10_000_000_00;

const dateSchema = z
  .string({ error: 'Informe a data.' })
  .refine(isValidDate, { error: 'Data inválida.' });

/** RN-23: de 01/01/2000 até 12 meses após hoje. */
export const entryDateSchema = dateSchema
  .refine((date) => date >= MIN_ENTRY_DATE, { error: 'A data deve ser a partir de 01/01/2000.' })
  .refine((date) => date <= maxEntryDate(), {
    error: () => `A data pode ser no máximo ${formatDate(maxEntryDate())} (12 meses à frente).`,
  });

/** RN-56: de 2 a 120 parcelas. */
export const MAX_INSTALLMENTS = 120;

/** RN-25b: de 1 a 120 repetições. */
export const MAX_REPEAT = 120;

const INSTALLMENTS_ERROR = `Informe de 2 a ${MAX_INSTALLMENTS} parcelas.`;

/** RN-56: o valor informado é o total ou o de cada parcela; o outro é calculado. */
export const installmentsSchema = z.object({
  count: z
    .number({ error: INSTALLMENTS_ERROR })
    .int({ error: INSTALLMENTS_ERROR })
    .min(2, { error: INSTALLMENTS_ERROR })
    .max(MAX_INSTALLMENTS, { error: INSTALLMENTS_ERROR }),
  mode: z.enum(['TOTAL', 'INSTALLMENT'], { error: 'Informe se o valor é o total ou o de cada parcela.' }),
});

const entryFields = {
  type: z.enum(CATEGORY_TYPES, { error: 'Escolha receita ou despesa.' }),
  amountCents: z
    .number({ error: 'Informe o valor.' })
    .int({ error: 'Valor inválido.' })
    .positive({ error: 'O valor deve ser maior que zero.' })
    .max(MAX_AMOUNT_CENTS, { error: 'O valor máximo é R$ 10.000.000,00.' }),
  date: entryDateSchema,
  categoryId: z.number({ error: 'Escolha a categoria.' }).int().positive({ error: 'Escolha a categoria.' }),
  // RN-19: descrição opcional, até 120 caracteres; vazia vira "sem descrição".
  description: z
    .string()
    .trim()
    .max(120, { error: 'A descrição deve ter no máximo 120 caracteres.' })
    .nullish()
    .transform((value) => (value ? value : null)),
  // RN-22: pago/recebido. Opcional: na criação, sem o campo, vale a sugestão pela data;
  // na edição, sem o campo, a situação atual é mantida (RN-24).
  paid: z.boolean({ error: 'Situação inválida.' }).optional(),
  // RN-67, RN-52: forma de pagamento (só despesas) e cartão (só no crédito). A coerência com o tipo
  // e com a forma é conferida no serviço, que conhece as formas e os cartões do usuário.
  paymentMethodId: z.number({ error: 'Escolha a forma de pagamento.' }).int().positive().nullish(),
  cardId: z.number({ error: 'Escolha o cartão.' }).int().positive().nullish(),
};

const MONTHS_ERROR = `Informe de 1 a ${MAX_REPEAT} meses.`;

export const entrySchema = z
  .object({
    ...entryFields,
    installments: installmentsSchema.optional(),
    // RN-25b: por quantos meses o lançamento vale, contando o próprio mês. Sem o campo, 1 (sem repetição).
    months: z
      .number({ error: MONTHS_ERROR })
      .int({ error: MONTHS_ERROR })
      .min(1, { error: MONTHS_ERROR })
      .max(MAX_REPEAT, { error: MONTHS_ERROR })
      .optional(),
    // RN-86: código do aparelho, para o reenvio não duplicar.
    clientId: z.uuid({ error: 'Código do lançamento inválido.' }).optional(),
  })
  .refine((input) => !(input.installments && (input.months ?? 1) > 1), {
    error: 'Escolha parcelar ou repetir, não os dois.',
    path: ['months'],
  });

/**
 * Edição (RN-24). A data máxima de RN-23 é conferida no serviço, porque uma parcela pode estar
 * mais de 12 meses à frente (RN-56); o parcelamento não muda pela edição (RN-56a).
 */
export const updateEntrySchema = z.object({
  ...entryFields,
  date: dateSchema.refine((date) => date >= MIN_ENTRY_DATE, { error: 'A data deve ser a partir de 01/01/2000.' }),
});

/** RN-22b: marcar ou desmarcar pela lista. */
export const paidSchema = z.object({ paid: z.boolean({ error: 'Informe se está pago.' }) });

export const entryIdSchema = z.coerce.number({ error: 'Lançamento inválido.' }).int().positive();

/** RN-71a: lista de ids separados por vírgula ("3,7,12"). */
const idListSchema = z
  .string({ error: 'Filtro inválido.' })
  .regex(/^[1-9]\d{0,9}(,[1-9]\d{0,9}){0,99}$/, { error: 'Filtro inválido.' })
  .transform((value) => [...new Set(value.split(',').map(Number))]);

export const listEntriesQuerySchema = z
  .object({
    // Sem busca, o intervalo é obrigatório; com ela, é opcional (RN-71b: procura em todos os meses).
    start: dateSchema.optional(),
    end: dateSchema.optional(),
    // RN-71b: texto da descrição ou da categoria, ou o número do lançamento ("12" ou "#12").
    q: z.string().trim().min(1, { error: 'Digite o que buscar.' }).max(60, { error: 'A busca pode ter até 60 caracteres.' }).optional(),
    // RN-71a: cada filtro aceita mais de um valor, separados por vírgula.
    type: z
      .string({ error: 'Filtro inválido.' })
      .transform((value) => value.split(','))
      .pipe(z.array(z.enum(CATEGORY_TYPES, { error: 'Filtro inválido.' })))
      .optional(),
    categoryId: idListSchema.optional(),
    // RN-71
    paymentMethodId: idListSchema.optional(),
    cardId: idListSchema.optional(),
  })
  .refine((query) => query.q !== undefined || (query.start !== undefined && query.end !== undefined), { error: 'Informe o período.' })
  .refine((query) => !query.start || !query.end || query.start <= query.end, { error: 'O início deve ser antes do fim.' });

const TIMES_ERROR = `Informe de 1 a ${MAX_REPEAT} vezes.`;

/** RN-25b: de 1 a 120 repetições. */
export const repeatSchema = z.object({
  times: z.number({ error: TIMES_ERROR }).int({ error: TIMES_ERROR }).min(1, { error: TIMES_ERROR }).max(MAX_REPEAT, { error: TIMES_ERROR }),
});

/** RN-25: numa repetição, excluir só este, este e os próximos, ou todos. */
export const deleteQuerySchema = z.object({
  scope: z.enum(['one', 'following', 'all'], { error: 'Escolha o que excluir.' }).default('one'),
});
