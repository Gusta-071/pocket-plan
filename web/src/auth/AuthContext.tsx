import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { forgetUser, rememberedUser, rememberUser } from '../lib/offlineCache';
import { applyTheme, clearPendingTheme, currentTheme, hasPendingTheme, type Theme } from '../lib/theme';
import type { PeriodNaming } from '../../../shared/period';

export type User = {
  id: number;
  name: string;
  email: string;
  emailVerified: boolean;
  monthStartDay: number;
  periodNaming: PeriodNaming;
  theme: Theme;
  /** RN-44a: ponto de partida do saldo acumulado, em centavos (pode ser negativo). */
  initialBalanceCents: number;
  /** RN-32a: nível de atenção do orçamento, em % do limite. */
  warningPercent: number;
  /** RN-72b: dias que um aviso dispensado fica fora do sino. */
  noticeSnoozeDays: number;
  /** RN-84: verificação em duas etapas ativada. */
  twoFactorEnabled: boolean;
};

/** Resposta do login: entrou, ou falta o código da verificação em duas etapas (RN-84c). */
export type LoginOutcome = { twoFactorRequired: true; challenge: string } | null;

type AuthState = {
  /** `undefined` enquanto a sessão está sendo verificada. */
  user: User | null | undefined;
  /** Devolve `null` se entrou, ou a etapa do código (RN-84c). */
  login: (email: string, password: string) => Promise<LoginOutcome>;
  /** Segunda etapa do login, com o código do autenticador ou de recuperação (RN-84c). */
  completeLogin: (challenge: string, code: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Busca de novo o usuário da sessão (ex.: depois de confirmar o e-mail). */
  refresh: () => Promise<void>;
  /** Atualiza o usuário com a resposta da API (ex.: depois de salvar as configurações). */
  setUser: (user: User | null) => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null | undefined>(undefined);

  // RN-87: a conta fica guardada no aparelho para o app abrir sem internet; ao sair, é apagada.
  const setUser = useCallback((next: User | null) => {
    if (next) rememberUser(next);
    else forgetUser();
    setUserState(next);
  }, []);

  // O tema salvo na conta vale em todos os aparelhos (RN-45). A exceção é o tema escolhido nas telas
  // de entrada: ao entrar, ele continua valendo e passa a ser o da conta.
  useEffect(() => {
    if (!user) return;
    if (!hasPendingTheme()) {
      applyTheme(user.theme);
      return;
    }
    const chosen = currentTheme();
    if (chosen === user.theme) {
      clearPendingTheme();
      return;
    }
    // Sem o e-mail confirmado, a conta ainda não pode ser alterada: mantém a escolha e salva depois.
    if (!user.emailVerified) return;
    clearPendingTheme();
    api<{ user: User }>('/settings/preferences', { method: 'PATCH', body: JSON.stringify({ theme: chosen }) })
      .then((result) => setUser(result.user))
      .catch(() => applyTheme(user.theme));
  }, [user]);

  const refresh = useCallback(async () => {
    await api<{ user: User }>('/auth/me')
      .then(({ user }) => setUser(user))
      .catch((error: unknown) => {
        // Sem conexão (RN-87): continua com a conta guardada no aparelho, se houver.
        if (error instanceof ApiError && error.status === 0) {
          setUserState((current) => current ?? rememberedUser<User>() ?? null);
          return;
        }
        setUser(null); // sem sessão válida (RN-08)
      });
  }, [setUser]);

  useEffect(() => {
    void refresh();
    // A conexão voltou: confere a sessão de novo (ela pode ter expirado enquanto o app estava sem internet).
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [refresh]);

  const login = useCallback(async (email: string, password: string): Promise<LoginOutcome> => {
    const result = await api<{ user: User } | { twoFactorRequired: true; challenge: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if ('twoFactorRequired' in result) return result;
    setUser(result.user);
    return null;
  }, [setUser]);

  const completeLogin = useCallback(async (challenge: string, code: string) => {
    const result = await api<{ user: User }>('/auth/login/code', { method: 'POST', body: JSON.stringify({ challenge, code }) });
    setUser(result.user);
  }, [setUser]);

  const register = useCallback(async (name: string, email: string, password: string) => {
    const result = await api<{ user: User }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    setUser(result.user); // RN-08b: já entra logado
  }, [setUser]);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' });
    setUser(null);
  }, [setUser]);

  return <AuthContext.Provider value={{ user, login, completeLogin, register, logout, refresh, setUser }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth precisa estar dentro de <AuthProvider>');
  return context;
}
