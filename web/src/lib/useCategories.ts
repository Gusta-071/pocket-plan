import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';
import type { Category } from './categories';
import { rememberCatalog, rememberedCatalog } from './offlineCache';

/**
 * Categorias do usuário, carregadas da API. Com `allowOffline`, sem internet usa as guardadas no aparelho,
 * para o formulário de lançamento funcionar offline (RN-87).
 */
export function useCategories(allowOffline = false) {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const result = await api<{ categories: Category[] }>('/categories');
      setCategories(result.categories);
      setError(null);
      rememberCatalog({ categories: result.categories });
    } catch (err) {
      const saved = allowOffline && err instanceof ApiError && err.status === 0 ? rememberedCatalog<Category[]>('categories') : null;
      if (saved) {
        setCategories(saved);
        setError(null);
        return;
      }
      setError(err instanceof Error ? err.message : 'Erro ao carregar as categorias.');
    }
  }, [allowOffline]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { categories, error, reload };
}
