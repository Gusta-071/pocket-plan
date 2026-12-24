import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { suffixIsListed } from '../src/lib/breached-passwords.js';
import { describeDevice } from '../src/lib/device.js';
import { sendMail } from '../src/lib/mailer.js';
import { prisma } from '../src/lib/prisma.js';
import { decryptSecret, encryptSecret } from '../src/lib/secret-box.js';
import { base32Decode, base32Encode, totpCode, totpStepAt, totpUri, verifyTotp } from '../src/lib/totp.js';
import { resetDatabase } from './helpers.js';

vi.mock('../src/lib/mailer.js', () => ({ sendMail: vi.fn() }));

const app = createApp();
const valid = { name: 'Ana Souza', email: 'ana@example.com', password: 'senha1234' };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const WINDOWS_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

beforeEach(async () => {
  await resetDatabase();
  vi.mocked(sendMail).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Valor (nome=valor) de um cookie devolvido pela resposta. */
function cookieOf(response: request.Response, name: string): string | undefined {
  const cookies = response.headers['set-cookie'] as unknown as string[] | undefined;
  return cookies?.find((cookie) => cookie.startsWith(`${name}=`))?.split(';')[0];
}

async function registerVerified(userAgent = IPHONE) {
  const response = await request(app).post('/api/auth/register').set('User-Agent', userAgent).send(valid).expect(201);
  await prisma.user.update({ where: { email: valid.email }, data: { emailVerifiedAt: new Date() } });
  return { session: cookieOf(response, 'pp_session')!, device: cookieOf(response, 'pp_device')! };
}

function login(cookies: string[] = [], userAgent = WINDOWS_CHROME) {
  return request(app).post('/api/auth/login').set('User-Agent', userAgent).set('Cookie', cookies).send({ email: valid.email, password: valid.password });
}

function subjects(): string[] {
  return vi.mocked(sendMail).mock.calls.map(([mail]) => mail.subject);
}

// ---------------------------------------------------------------------------

describe('TOTP (RN-84b)', () => {
  // Chave dos vetores de teste da RFC 6238 (SHA-1): o texto "12345678901234567890".
  const rfcSecret = base32Encode(Buffer.from('12345678901234567890'));

  it('gera os códigos dos vetores de teste da RFC 6238 (últimos 6 dígitos)', () => {
    const cases: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ];
    for (const [seconds, code] of cases) expect(totpCode(rfcSecret, totpStepAt(seconds * 1000))).toBe(code);
  });

  it('aceita o intervalo anterior e o seguinte, e recusa os mais distantes', () => {
    const now = 1_700_000_000_000;
    const step = totpStepAt(now);
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step), now)).toBe(step);
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 2), now)).toBeNull();
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step + 2), now)).toBeNull();
  });

  it('cada código vale uma vez: intervalos já usados são recusados', () => {
    const now = 1_700_000_000_000;
    const step = totpStepAt(now);
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step), now, step)).toBeNull();
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 1), now, step - 1)).toBeNull();
    expect(verifyTotp(rfcSecret, totpCode(rfcSecret, step + 1), now, step)).toBe(step + 1);
  });

  it('recusa o que não são 6 dígitos', () => {
    expect(verifyTotp(rfcSecret, '12345', 0)).toBeNull();
    expect(verifyTotp(rfcSecret, 'abcdef', 0)).toBeNull();
  });

  it('base32 ida e volta, e endereço otpauth para o app autenticador', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    const uri = totpUri('JBSWY3DPEHPK3PXP', 'ana@example.com');
    expect(uri).toBe('otpauth://totp/Pocket%20Plan%3Aana%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Pocket+Plan&algorithm=SHA1&digits=6&period=30');
  });
});

describe('criptografia das chaves (RN-84a)', () => {
  it('ida e volta, com texto cifrado diferente a cada vez', () => {
    const a = encryptSecret('JBSWY3DPEHPK3PXP');
    const b = encryptSecret('JBSWY3DPEHPK3PXP');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(decryptSecret(a)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('detecta texto alterado e chave errada', () => {
    const sealed = encryptSecret('JBSWY3DPEHPK3PXP');
    const parts = sealed.split('.');
    const tampered = [...parts.slice(0, 3), Buffer.from('XXXXXXXXXXXXXXXX').toString('base64url')].join('.');
    expect(() => decryptSecret(tampered)).toThrow();
    expect(() => decryptSecret(sealed, Buffer.alloc(32, 1))).toThrow();
  });

  it('em produção, sem ENCRYPTION_KEY, não cifra', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(() => encryptSecret('x')).toThrow(/ENCRYPTION_KEY/);
  });
});

describe('descrição do aparelho (RN-81)', () => {
  it('reconhece navegador e sistema', () => {
    expect(describeDevice(IPHONE)).toBe('Safari no iPhone');
    expect(describeDevice(WINDOWS_CHROME)).toBe('Chrome no Windows');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0')).toBe('Edge no Windows');
    expect(describeDevice('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36')).toBe('Chrome no Android');
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('Firefox no Mac');
    // App instalado na tela de início do iPhone.
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148')).toBe('App no iPhone');
    expect(describeDevice(undefined)).toBe('Aparelho desconhecido');
  });
});

describe('senhas vazadas (RN-80)', () => {
  const sha1 = (text: string) => createHash('sha1').update(text).digest('hex').toUpperCase();

  /** Simula o Pwned Passwords dizendo que `leaked` está vazada; guarda as URLs consultadas. */
  function fakePwnedPasswords(leaked: string) {
    const urls: string[] = [];
    vi.stubEnv('BREACHED_PASSWORD_CHECK', 'on');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        const hash = sha1(leaked);
        const body = url.endsWith(hash.slice(0, 5)) ? `0000000000000000000000000000000000A:0\r\n${hash.slice(5)}:52\r\n` : 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:3\r\n';
        return new Response(body, { status: 200 });
      }),
    );
    return urls;
  }

  it('lê a resposta ignorando as linhas de enchimento', () => {
    expect(suffixIsListed('ABC:0\r\nDEF:3', 'ABC')).toBe(false);
    expect(suffixIsListed('ABC:0\r\nDEF:3', 'DEF')).toBe(true);
    expect(suffixIsListed('ABC:0\r\nDEF:3', 'XYZ')).toBe(false);
  });

  it('recusa senha vazada no cadastro, enviando ao serviço só os 5 primeiros caracteres do hash', async () => {
    const urls = fakePwnedPasswords('senha1234');

    const response = await request(app).post('/api/auth/register').send(valid);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('PASSWORD_BREACHED');
    expect(response.body.error.fields).toEqual([{ path: 'password', message: 'Esta senha já apareceu em vazamentos de dados. Escolha outra.' }]);
    expect(urls).toEqual([`https://api.pwnedpasswords.com/range/${sha1('senha1234').slice(0, 5)}`]);
    expect(await prisma.user.count()).toBe(0);
  });

  it('aceita senha que não está na lista', async () => {
    fakePwnedPasswords('outra-senha-9');
    await request(app).post('/api/auth/register').send(valid).expect(201);
  });

  it('se o serviço falhar, a senha é aceita', async () => {
    vi.stubEnv('BREACHED_PASSWORD_CHECK', 'on');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('sem internet'); }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await request(app).post('/api/auth/register').send(valid).expect(201);
  });

  it('vale também na troca de senha, no campo da nova senha', async () => {
    const { session } = await registerVerified();
    fakePwnedPasswords('vazada123');

    const response = await request(app)
      .post('/api/settings/password')
      .set('Cookie', session)
      .send({ currentPassword: valid.password, newPassword: 'vazada123' });

    expect(response.status).toBe(400);
    expect(response.body.error.fields[0].path).toBe('newPassword');
  });

  it('quem já tem senha vazada continua entrando', async () => {
    await registerVerified();
    fakePwnedPasswords(valid.password);
    await login().expect(200);
  });
});

describe('sessões ativas (RN-81)', () => {
  it('lista as sessões com o aparelho, a atual marcada, e encerra outra', async () => {
    const { session: phone } = await registerVerified(IPHONE);
    const computer = cookieOf(await login([], WINDOWS_CHROME).expect(200), 'pp_session')!;

    const list = await request(app).get('/api/security/sessions').set('Cookie', phone).expect(200);
    expect(list.body.sessions).toHaveLength(2);
    const current = list.body.sessions.find((s: { current: boolean }) => s.current);
    const other = list.body.sessions.find((s: { current: boolean }) => !s.current);
    expect(current.device).toBe('Safari no iPhone');
    expect(other.device).toBe('Chrome no Windows');

    await request(app).delete(`/api/security/sessions/${other.id}`).set('Cookie', phone).expect(204);
    await request(app).get('/api/auth/me').set('Cookie', computer).expect(401);
    await request(app).get('/api/auth/me').set('Cookie', phone).expect(200);
  });

  it('não encerra a sessão atual por aqui nem sessões de outra conta (RN-04)', async () => {
    const { session: ana } = await registerVerified();
    const bia = await request(app).post('/api/auth/register').send({ ...valid, email: 'bia@example.com' }).expect(201);
    const biaSession = await prisma.session.findFirstOrThrow({ where: { user: { email: 'bia@example.com' } } });
    const anaSession = await prisma.session.findFirstOrThrow({ where: { user: { email: valid.email } } });

    await request(app).delete(`/api/security/sessions/${biaSession.id}`).set('Cookie', ana).expect(404);
    await request(app).delete(`/api/security/sessions/${anaSession.id}`).set('Cookie', ana).expect(404);
    await request(app).get('/api/auth/me').set('Cookie', cookieOf(bia, 'pp_session')!).expect(200);
  });

  it('atualiza o último uso no máximo a cada 5 minutos', async () => {
    const { session } = await registerVerified();
    const old = new Date(Date.now() - 10 * 60 * 1000);
    await prisma.session.updateMany({ data: { lastUsedAt: old } });

    await request(app).get('/api/auth/me').set('Cookie', session).expect(200);
    const touched = (await prisma.session.findFirstOrThrow()).lastUsedAt;
    expect(touched.getTime()).toBeGreaterThan(old.getTime());

    await request(app).get('/api/auth/me').set('Cookie', session).expect(200);
    expect((await prisma.session.findFirstOrThrow()).lastUsedAt).toEqual(touched);
  });
});

describe('aviso de acesso por aparelho novo (RN-82)', () => {
  it('o aparelho do cadastro já é conhecido; um aparelho novo gera o aviso uma vez', async () => {
    const { device } = await registerVerified();
    vi.mocked(sendMail).mockClear();

    await login([device]).expect(200);
    expect(subjects()).toEqual([]);

    const fromNewDevice = await login([], WINDOWS_CHROME).expect(200);
    expect(subjects()).toEqual(['Pocket Plan — novo acesso à sua conta']);
    expect(vi.mocked(sendMail).mock.calls[0]![0].text).toContain('Aparelho: Chrome no Windows');

    vi.mocked(sendMail).mockClear();
    await login([cookieOf(fromNewDevice, 'pp_device')!]).expect(200);
    expect(subjects()).toEqual([]);
  });

  it('o cookie do aparelho guarda só um código aleatório; o banco guarda o hash', async () => {
    const { device } = await registerVerified();
    const token = decodeURIComponent(device.split('=')[1]!);
    const known = await prisma.knownDevice.findFirstOrThrow();
    expect(known.tokenHash).not.toBe(token);
    expect(known.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
  });

  it('o mesmo navegador, em outra conta, é aparelho novo para ela', async () => {
    const { device } = await registerVerified();
    await request(app).post('/api/auth/register').send({ ...valid, email: 'bia@example.com' }).expect(201);
    vi.mocked(sendMail).mockClear();

    await request(app).post('/api/auth/login').set('Cookie', device).send({ email: 'bia@example.com', password: valid.password }).expect(200);
    expect(subjects()).toEqual(['Pocket Plan — novo acesso à sua conta']);
  });
});

describe('aviso de mudanças na segurança (RN-83)', () => {
  it('troca de senha avisa por e-mail, sem a senha no texto', async () => {
    const { session } = await registerVerified();
    vi.mocked(sendMail).mockClear();

    await request(app)
      .post('/api/settings/password')
      .set('Cookie', session)
      .send({ currentPassword: valid.password, newPassword: 'novaSenha99' })
      .expect(204);

    expect(subjects()).toEqual(['Pocket Plan — sua senha foi alterada']);
    expect(vi.mocked(sendMail).mock.calls[0]![0].text).not.toContain('novaSenha99');
  });

  it('redefinição pelo e-mail também avisa', async () => {
    await registerVerified();
    vi.mocked(sendMail).mockClear();
    await request(app).post('/api/auth/forgot-password').send({ email: valid.email }).expect(200);
    const token = decodeURIComponent(/token=([^\s]+)/.exec(vi.mocked(sendMail).mock.calls[0]![0].text)![1]!);
    vi.mocked(sendMail).mockClear();

    await request(app).post('/api/auth/reset-password').send({ token, password: 'novaSenha99' }).expect(204);
    expect(subjects()).toEqual(['Pocket Plan — sua senha foi redefinida']);
  });
});

describe('verificação em duas etapas (RN-84)', () => {
  const START = new Date('2026-12-24T12:00:00Z').getTime();

  /** Só o relógio do JavaScript é simulado: as requisições continuam funcionando. */
  function useClock(): (seconds: number) => void {
    vi.useFakeTimers({ toFake: ['Date'], now: START });
    let now = START;
    return (seconds) => {
      now += seconds * 1000;
      vi.setSystemTime(now);
    };
  }

  const codeNow = (secret: string) => totpCode(secret, totpStepAt(Date.now()));

  /** Ativa a verificação e devolve a chave e os códigos de recuperação. */
  async function enable(session: string) {
    const setup = await request(app).post('/api/security/two-factor/setup').set('Cookie', session).send({ password: valid.password }).expect(200);
    const enabled = await request(app)
      .post('/api/security/two-factor/enable')
      .set('Cookie', session)
      .send({ code: codeNow(setup.body.secret) })
      .expect(200);
    return { secret: setup.body.secret as string, uri: setup.body.uri as string, recoveryCodes: enabled.body.recoveryCodes as string[] };
  }

  async function challengeFor(): Promise<string> {
    const response = await login().expect(200);
    expect(response.body).toEqual({ twoFactorRequired: true, challenge: expect.any(String) });
    expect(cookieOf(response, 'pp_session')).toBeUndefined();
    return response.body.challenge;
  }

  const sendCode = (challenge: string, code: string) => request(app).post('/api/auth/login/code').send({ challenge, code });

  it('ativação: senha, chave e código do app; devolve 10 códigos de recuperação e encerra as outras sessões', async () => {
    useClock();
    const { session } = await registerVerified();
    const other = cookieOf(await login().expect(200), 'pp_session')!;
    vi.mocked(sendMail).mockClear();

    const { secret, uri, recoveryCodes } = await enable(session);

    expect(uri).toContain(`secret=${secret}`);
    expect(recoveryCodes).toHaveLength(10);
    for (const code of recoveryCodes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(new Set(recoveryCodes).size).toBe(10);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: valid.email } });
    expect(user.totpSecret).not.toContain(secret); // guardada criptografada
    expect(decryptSecret(user.totpSecret!)).toBe(secret);
    expect(user.totpPendingSecret).toBeNull();
    expect((await prisma.recoveryCode.findMany()).every((c) => !recoveryCodes.includes(c.codeHash))).toBe(true);

    await request(app).get('/api/auth/me').set('Cookie', other).expect(401);
    const me = await request(app).get('/api/auth/me').set('Cookie', session).expect(200);
    expect(me.body.user.twoFactorEnabled).toBe(true);
    expect(subjects()).toEqual(['Pocket Plan — verificação em duas etapas ativada']);
  });

  it('ativação recusa senha errada, código errado e confirmação sem iniciar', async () => {
    const { session } = await registerVerified();
    const notStarted = await request(app).post('/api/security/two-factor/enable').set('Cookie', session).send({ code: '123456' });
    expect(notStarted.body.error.code).toBe('TWO_FACTOR_NOT_STARTED');

    const wrongPassword = await request(app).post('/api/security/two-factor/setup').set('Cookie', session).send({ password: 'errada123' });
    expect(wrongPassword.body.error.code).toBe('WRONG_PASSWORD');

    const setup = await request(app).post('/api/security/two-factor/setup').set('Cookie', session).send({ password: valid.password }).expect(200);
    const wrongCode = totpCode(setup.body.secret, totpStepAt(Date.now()) + 5);
    const response = await request(app).post('/api/security/two-factor/enable').set('Cookie', session).send({ code: wrongCode });
    expect(response.body.error.code).toBe('INVALID_2FA_CODE');
    expect((await prisma.user.findFirstOrThrow()).totpEnabledAt).toBeNull();
  });

  it('entrada: a senha leva à etapa do código, e o código abre a sessão', async () => {
    const tick = useClock();
    const { session } = await registerVerified();
    const { secret } = await enable(session);
    tick(30);

    const challenge = await challengeFor();
    const response = await sendCode(challenge, codeNow(secret)).expect(200);

    expect(response.body.user.email).toBe(valid.email);
    const cookie = cookieOf(response, 'pp_session')!;
    await request(app).get('/api/auth/me').set('Cookie', cookie).expect(200);
    // A etapa não serve para abrir uma segunda sessão.
    tick(30);
    expect((await sendCode(challenge, codeNow(secret))).body.error.code).toBe('LOGIN_CHALLENGE_EXPIRED');
  });

  it('o mesmo código não vale duas vezes', async () => {
    const tick = useClock();
    const { session } = await registerVerified();
    const { secret } = await enable(session);
    tick(30);
    const code = codeNow(secret);

    await sendCode(await challengeFor(), code).expect(200);
    const replay = await sendCode(await challengeFor(), code);
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('INVALID_2FA_CODE');
  });

  it('5 códigos errados encerram a etapa, e os erros contam no limite do login (RN-08c)', async () => {
    const tick = useClock();
    const { session } = await registerVerified();
    const { secret } = await enable(session);
    tick(30);
    const challenge = await challengeFor();

    for (let i = 0; i < 5; i++) {
      const response = await sendCode(challenge, '000000');
      expect(response.body.error).toMatchObject({ code: 'INVALID_2FA_CODE', fields: [{ path: 'code', message: 'Código inválido.' }] });
    }
    expect((await sendCode(challenge, codeNow(secret))).body.error.code).toBe('LOGIN_CHALLENGE_EXPIRED');
    expect(await prisma.authAttempt.count({ where: { kind: 'LOGIN_FAILURE', email: valid.email } })).toBe(5);
  });

  it('a etapa do código vale 5 minutos', async () => {
    const tick = useClock();
    const { session } = await registerVerified();
    const { secret } = await enable(session);
    tick(30);
    const challenge = await challengeFor();

    tick(5 * 60 + 1);
    expect((await sendCode(challenge, codeNow(secret))).body.error.code).toBe('LOGIN_CHALLENGE_EXPIRED');
  });

  it('código de recuperação entra uma única vez, com ou sem hífen e maiúsculas', async () => {
    useClock();
    const { session } = await registerVerified();
    const { recoveryCodes } = await enable(session);
    const code = recoveryCodes[0]!;

    await sendCode(await challengeFor(), ` ${code.toUpperCase().replace('-', '')} `).expect(200);
    expect((await sendCode(await challengeFor(), code)).status).toBe(400);

    const status = await request(app).get('/api/security/two-factor').set('Cookie', session).expect(200);
    expect(status.body).toEqual({ enabled: true, recoveryCodesLeft: 9 });
  });

  it('gerar novos códigos de recuperação exige senha e código, e invalida os anteriores', async () => {
    const tick = useClock();
    const { session } = await registerVerified();
    const { secret, recoveryCodes } = await enable(session);
    tick(30);

    const noCode = await request(app).post('/api/security/two-factor/recovery-codes').set('Cookie', session).send({ password: valid.password, code: '000000' });
    expect(noCode.body.error.code).toBe('INVALID_2FA_CODE');

    vi.mocked(sendMail).mockClear();
    const fresh = await request(app)
      .post('/api/security/two-factor/recovery-codes')
      .set('Cookie', session)
      .send({ password: valid.password, code: codeNow(secret) })
      .expect(200);
    expect(fresh.body.recoveryCodes).toHaveLength(10);
    expect(subjects()).toEqual(['Pocket Plan — novos códigos de recuperação']);

    expect((await sendCode(await challengeFor(), recoveryCodes[0]!)).status).toBe(400);
    await sendCode(await challengeFor(), fresh.body.recoveryCodes[0]).expect(200);
  });

  it('desativar exige senha e código; depois, a senha basta para entrar', async () => {
    const tick = useClock();
    const { session } = await registerVerified();
    const { secret } = await enable(session);
    tick(30);

    const wrongPassword = await request(app).post('/api/security/two-factor/disable').set('Cookie', session).send({ password: 'errada123', code: codeNow(secret) });
    expect(wrongPassword.body.error.code).toBe('WRONG_PASSWORD');

    vi.mocked(sendMail).mockClear();
    await request(app).post('/api/security/two-factor/disable').set('Cookie', session).send({ password: valid.password, code: codeNow(secret) }).expect(204);
    expect(subjects()).toEqual(['Pocket Plan — verificação em duas etapas desativada']);

    const response = await login().expect(200);
    expect(response.body.user.twoFactorEnabled).toBe(false);
    expect(await prisma.recoveryCode.count()).toBe(0);
  });

  it('redefinir a senha pelo e-mail não desativa a verificação (RN-84f)', async () => {
    useClock();
    const { session } = await registerVerified();
    await enable(session);

    await request(app).post('/api/auth/forgot-password').send({ email: valid.email }).expect(200);
    const mail = vi.mocked(sendMail).mock.calls.find(([m]) => m.subject.includes('redefinição'))!;
    const token = decodeURIComponent(/token=([^\s]+)/.exec(mail[0].text)![1]!);
    await request(app).post('/api/auth/reset-password').send({ token, password: 'novaSenha99' }).expect(204);

    const response = await request(app).post('/api/auth/login').send({ email: valid.email, password: 'novaSenha99' }).expect(200);
    expect(response.body.twoFactorRequired).toBe(true);
  });
});
