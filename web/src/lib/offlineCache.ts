/**
 * O mínimo guardado no aparelho para usar o app sem internet (RN-87): a conta (para não cair no login)
 * e o que o formulário de lançamento precisa (categorias, formas de pagamento e cartões).
 * Dos cartões, só nome, cor e dias de fechamento e vencimento: limites, saldos e totais não ficam guardados.
 */

const USER_KEY = 'pp-conta';
const catalogKey = (userId: number) => `pp-catalogo-${userId}`;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function rememberUser<T extends { id: number }>(user: T): void {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function rememberedUser<T>(): T | null {
  return read<T>(USER_KEY);
}

/** Ao sair da conta: apaga a conta e o catálogo. A fila fica, e é enviada quando a mesma conta entrar de novo. */
export function forgetUser(): void {
  const user = read<{ id: number }>(USER_KEY);
  localStorage.removeItem(USER_KEY);
  if (user) localStorage.removeItem(catalogKey(user.id));
}

type Catalog = Record<string, unknown>;

export function rememberCatalog(part: Catalog): void {
  const user = read<{ id: number }>(USER_KEY);
  if (!user) return;
  localStorage.setItem(catalogKey(user.id), JSON.stringify({ ...read<Catalog>(catalogKey(user.id)), ...part }));
}

export function rememberedCatalog<T>(field: string): T | null {
  const user = read<{ id: number }>(USER_KEY);
  if (!user) return null;
  return (read<Catalog>(catalogKey(user.id))?.[field] as T | undefined) ?? null;
}
