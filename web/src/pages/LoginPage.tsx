import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Alert, AuthCard, Field } from '../components/Form';
import { ApiError } from '../lib/api';
import { Link } from '../lib/router';
import { useSubmit } from '../lib/useSubmit';

export function LoginPage({ notice }: { notice?: string }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** Etapa do código da verificação em duas etapas (RN-84c). */
  const [challenge, setChallenge] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const { onSubmit, submitting, error, fieldErrors } = useSubmit(async () => {
    setExpired(false);
    const outcome = await login(email, password);
    if (outcome) setChallenge(outcome.challenge);
  });

  if (challenge) {
    return (
      <CodeStep
        challenge={challenge}
        onBack={(wasExpired) => {
          setChallenge(null);
          setPassword('');
          setExpired(wasExpired);
        }}
      />
    );
  }

  return (
    <AuthCard title="Entrar" subtitle="Acesse seu planejamento financeiro.">
      {notice && <Alert kind="success">{notice}</Alert>}
      {expired && <Alert kind="warning">A verificação expirou. Entre de novo com sua senha.</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      <form className="form" onSubmit={onSubmit} noValidate>
        <Field
          label="E-mail"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
        />
        <Field
          label="Senha"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldErrors.password}
        />
        <Link className="form__aside" href="/esqueci-senha">
          Esqueci minha senha
        </Link>
        <button className="button" type="submit" disabled={submitting}>
          {submitting ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
      <p className="auth-card__footer">
        Ainda não tem conta? <Link href="/cadastro">Criar conta</Link>
      </p>
    </AuthCard>
  );
}

/** Segunda etapa do login: código do app autenticador ou de recuperação (RN-84c, RN-84d). */
function CodeStep({ challenge, onBack }: { challenge: string; onBack: (expired: boolean) => void }) {
  const { completeLogin } = useAuth();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const { onSubmit, submitting, error, fieldErrors } = useSubmit(async () => {
    try {
      await completeLogin(challenge, code);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'LOGIN_CHALLENGE_EXPIRED') {
        onBack(true);
        return;
      }
      throw err;
    }
  });

  return (
    <AuthCard
      title="Verificação em duas etapas"
      subtitle={
        recovery
          ? 'Digite um dos seus códigos de recuperação. Cada código só pode ser usado uma vez.'
          : 'Abra o app autenticador e digite o código de 6 dígitos do Pocket Plan.'
      }
    >
      {error && <Alert kind="error">{error}</Alert>}
      <form className="form" onSubmit={onSubmit} noValidate>
        <Field
          key={recovery ? 'recovery' : 'totp'}
          label={recovery ? 'Código de recuperação' : 'Código do autenticador'}
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete={recovery ? 'off' : 'one-time-code'}
          autoCapitalize="none"
          spellCheck={false}
          maxLength={recovery ? 11 : 6}
          placeholder={recovery ? 'xxxxx-xxxxx' : '000000'}
          autoFocus
          value={code}
          onChange={(e) => setCode(recovery ? e.target.value : e.target.value.replace(/\D/g, ''))}
          error={fieldErrors.code}
        />
        <button className="button" type="submit" disabled={submitting || code.trim() === ''}>
          {submitting ? 'Confirmando…' : 'Entrar'}
        </button>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setRecovery((value) => !value);
            setCode('');
          }}
        >
          {recovery ? 'Usar o app autenticador' : 'Perdeu o celular? Usar um código de recuperação'}
        </button>
        <button type="button" className="link-button" onClick={() => onBack(false)}>
          Voltar
        </button>
      </form>
    </AuthCard>
  );
}
