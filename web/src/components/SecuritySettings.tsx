import { useEffect, useState, type ReactNode } from 'react';
import { renderSVG } from 'uqr';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/api';
import { useSubmit } from '../lib/useSubmit';
import { Alert, Field } from './Form';
import { Sheet } from './Sheet';

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function SettingsCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="card settings__section">
      <h2>{title}</h2>
      {description && <p className="muted small">{description}</p>}
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Verificação em duas etapas (RN-84)
// ---------------------------------------------------------------------------

type TwoFactorStatus = { enabled: boolean; recoveryCodesLeft: number };

export function TwoFactorSection() {
  const { refresh } = useAuth();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'enable' | 'disable' | 'codes' | null>(null);

  async function load() {
    try {
      setStatus(await api<TwoFactorStatus>('/security/two-factor'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar a verificação em duas etapas.');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function close() {
    setDialog(null);
    void load();
    void refresh();
  }

  return (
    <SettingsCard
      title="Verificação em duas etapas"
      description="Além da senha, o Pocket Plan pede um código de 6 dígitos gerado por um app autenticador no seu celular. Mesmo que alguém descubra sua senha, não consegue entrar sem o celular."
    >
      {error && <Alert kind="error">{error}</Alert>}
      {!status ? (
        <p className="muted small">Carregando…</p>
      ) : status.enabled ? (
        <>
          <p className="two-factor__status">
            <span className="badge badge--success">Ativada</span>
            <span className="muted small">
              {status.recoveryCodesLeft === 1 ? 'Resta 1 código de recuperação.' : `Restam ${status.recoveryCodesLeft} códigos de recuperação.`}
            </span>
          </p>
          {status.recoveryCodesLeft <= 3 && (
            <Alert kind="warning">Restam poucos códigos de recuperação. Gere um conjunto novo para não ficar sem acesso se perder o celular.</Alert>
          )}
          <div className="form">
            <button className="button button--ghost" type="button" onClick={() => setDialog('codes')}>
              Gerar novos códigos de recuperação
            </button>
            <button className="button button--danger-ghost" type="button" onClick={() => setDialog('disable')}>
              Desativar
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="two-factor__status">
            <span className="badge">Desativada</span>
          </p>
          <div className="form">
            <button className="button" type="button" onClick={() => setDialog('enable')}>
              Ativar verificação em duas etapas
            </button>
          </div>
        </>
      )}

      {dialog === 'enable' && <EnableSheet onClose={close} />}
      {dialog === 'disable' && <ConfirmSheet mode="disable" onClose={close} />}
      {dialog === 'codes' && <ConfirmSheet mode="codes" onClose={close} />}
    </SettingsCard>
  );
}

/** RN-84a: senha → chave (QR, texto e link) → código do app → códigos de recuperação. */
function EnableSheet({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const start = useSubmit(async () => {
    setSetup(await api<{ secret: string; uri: string }>('/security/two-factor/setup', { method: 'POST', body: JSON.stringify({ password }) }));
    setPassword('');
  });

  const confirm = useSubmit(async () => {
    const result = await api<{ recoveryCodes: string[] }>('/security/two-factor/enable', { method: 'POST', body: JSON.stringify({ code }) });
    setRecoveryCodes(result.recoveryCodes);
  });

  if (recoveryCodes) {
    return (
      <Sheet title="Guarde seus códigos de recuperação" onClose={onClose}>
        <RecoveryCodes codes={recoveryCodes} onDone={onClose} />
      </Sheet>
    );
  }

  if (setup) {
    return (
      <Sheet title="Configure o app autenticador" onClose={onClose}>
        {confirm.error && <Alert kind="error">{confirm.error}</Alert>}
        <form className="form" onSubmit={confirm.onSubmit} noValidate>
          <p className="small">
            <strong>1.</strong> No app autenticador (Google Authenticator, Microsoft Authenticator, Senhas do iPhone…), adicione uma conta
            lendo o QR code abaixo.
          </p>
          <div
            className="two-factor__qr"
            role="img"
            aria-label="QR code da chave do autenticador"
            // SVG gerado aqui mesmo pela biblioteca de QR code, a partir da chave: não vem de fora.
            dangerouslySetInnerHTML={{ __html: renderSVG(setup.uri, { border: 2, pixelSize: 6 }) }}
          />
          <a className="button button--ghost two-factor__open" href={setup.uri}>
            Está no celular? Abrir no app autenticador
          </a>
          <details className="two-factor__key">
            <summary className="small">Não consegue ler o QR code? Digite a chave</summary>
            <code className="two-factor__secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
          </details>
          <p className="small">
            <strong>2.</strong> Digite o código de 6 dígitos que o app mostra para o Pocket Plan.
          </p>
          <Field
            label="Código do autenticador"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            error={confirm.fieldErrors.code}
          />
          <button className="button" type="submit" disabled={confirm.submitting || code.length !== 6}>
            {confirm.submitting ? 'Ativando…' : 'Ativar'}
          </button>
          <button className="button button--ghost" type="button" onClick={onClose}>
            Cancelar
          </button>
        </form>
      </Sheet>
    );
  }

  return (
    <Sheet title="Ativar verificação em duas etapas" onClose={onClose}>
      {start.error && <Alert kind="error">{start.error}</Alert>}
      <form className="form" onSubmit={start.onSubmit} noValidate>
        <p>Você vai precisar de um app autenticador instalado no celular. Para começar, confirme sua senha.</p>
        <p className="muted small">Ao ativar, os outros aparelhos conectados à sua conta são desconectados.</p>
        <Field
          label="Senha atual"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={start.fieldErrors.password}
        />
        <button className="button" type="submit" disabled={start.submitting || !password}>
          {start.submitting ? 'Conferindo…' : 'Continuar'}
        </button>
        <button className="button button--ghost" type="button" onClick={onClose}>
          Cancelar
        </button>
      </form>
    </Sheet>
  );
}

/** RN-84d, RN-84e: desativar ou gerar novos códigos, com senha e código. */
function ConfirmSheet({ mode, onClose }: { mode: 'disable' | 'codes'; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const submit = useSubmit(async () => {
    const body = JSON.stringify({ password, code });
    if (mode === 'disable') {
      await api('/security/two-factor/disable', { method: 'POST', body });
      onClose();
      return;
    }
    setRecoveryCodes((await api<{ recoveryCodes: string[] }>('/security/two-factor/recovery-codes', { method: 'POST', body })).recoveryCodes);
  });

  if (recoveryCodes) {
    return (
      <Sheet title="Seus novos códigos de recuperação" onClose={onClose}>
        <RecoveryCodes codes={recoveryCodes} onDone={onClose} />
      </Sheet>
    );
  }

  return (
    <Sheet title={mode === 'disable' ? 'Desativar verificação em duas etapas' : 'Gerar novos códigos de recuperação'} onClose={onClose}>
      {submit.error && <Alert kind="error">{submit.error}</Alert>}
      <form className="form" onSubmit={submit.onSubmit} noValidate>
        <p>
          {mode === 'disable'
            ? 'Sem a verificação, basta a senha para entrar na sua conta.'
            : 'Os códigos de recuperação atuais deixam de valer.'}
        </p>
        <Field
          label="Senha atual"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={submit.fieldErrors.password}
        />
        <Field
          label="Código do autenticador ou de recuperação"
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={11}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={submit.fieldErrors.code}
        />
        <button
          className={mode === 'disable' ? 'button button--danger' : 'button'}
          type="submit"
          disabled={submit.submitting || !password || !code.trim()}
        >
          {submit.submitting ? 'Confirmando…' : mode === 'disable' ? 'Desativar' : 'Gerar novos códigos'}
        </button>
        <button className="button button--ghost" type="button" onClick={onClose}>
          Cancelar
        </button>
      </form>
    </Sheet>
  );
}

/** Mostra os códigos uma única vez, com copiar e baixar, e só fecha depois de confirmar que foram guardados (RN-84d, RN-84f). */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `Pocket Plan — códigos de recuperação\nCada código só pode ser usado uma vez.\n\n${codes.join('\n')}\n`;

  async function copy() {
    await navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(() => undefined);
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pocket-plan-codigos-de-recuperacao.txt';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="form">
      <Alert kind="warning">
        Estes códigos aparecem <strong>só agora</strong>. Se você perder o celular, eles são a única forma de entrar na sua conta.
        Guarde num lugar seguro, como um gerenciador de senhas.
      </Alert>
      <ol className="recovery-codes">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ol>
      <div className="recovery-codes__actions">
        <button className="button button--ghost" type="button" onClick={() => void copy()}>
          {copied ? 'Copiados' : 'Copiar'}
        </button>
        <button className="button button--ghost" type="button" onClick={download}>
          Baixar arquivo
        </button>
      </div>
      <label className="choice">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>
          <strong>Guardei os códigos em um lugar seguro</strong>
        </span>
      </label>
      <button className="button" type="button" disabled={!saved} onClick={onDone}>
        Concluir
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sessões ativas (RN-81)
// ---------------------------------------------------------------------------

type ActiveSession = { id: number; device: string; createdAt: string; lastUsedAt: string; current: boolean };

export function SessionsSection() {
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setSessions((await api<{ sessions: ActiveSession[] }>('/security/sessions')).sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar as sessões.');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function revoke(id: number) {
    setError(null);
    try {
      await api(`/security/sessions/${id}`, { method: 'DELETE' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível encerrar a sessão.');
    }
    void load();
  }

  return (
    <SettingsCard
      title="Aparelhos conectados"
      description="Onde sua conta está aberta agora. Se não reconhecer um aparelho, encerre a sessão dele e troque sua senha."
    >
      {error && <Alert kind="error">{error}</Alert>}
      {!sessions ? (
        <p className="muted small">Carregando…</p>
      ) : (
        <ul className="list">
          {sessions.map((session) => (
            <li key={session.id}>
              <div className="list__item list__item--static">
                <span className="entry__text">
                  <span className="list__label">
                    {session.device} {session.current && <span className="badge badge--success">Este aparelho</span>}
                  </span>
                  <span className="muted small">
                    Último uso: {dateTime.format(new Date(session.lastUsedAt))} · Desde {dateTime.format(new Date(session.createdAt))}
                  </span>
                </span>
                {!session.current && (
                  <button type="button" className="link-button small" onClick={() => void revoke(session.id)}>
                    Encerrar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
