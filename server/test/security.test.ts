import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import {
  assertProductionConfig,
  isProductionEnv,
  parseAllowlist,
  productionConfigProblems,
  trustProxySetting,
} from '../src/lib/config.js';
import { RATE_LIMITS, secondsUntilWindowEnds, windowStartOf } from '../src/lib/rate-limit.js';
import { maskEmail } from '../src/lib/security-log.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers.js';

vi.mock('../src/lib/mailer.js', () => ({ sendMail: vi.fn() }));

const valid = { name: 'Ana Souza', email: 'ana@example.com', password: 'senha1234' };

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function setCookieHeader(response: request.Response, name = 'pp_session'): string {
  const cookies = response.headers['set-cookie'] as unknown as string[] | undefined;
  return cookies?.find((cookie) => cookie.replace('__Host-', '').startsWith(`${name}=`)) ?? '';
}

describe('cabeçalhos de segurança (RN-73)', () => {
  it('toda resposta da API sai com os cabeçalhos que impedem uso indevido pelo navegador', async () => {
    const response = await request(createApp()).get('/api/health').expect(200);

    expect(response.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['cache-control']).toBe('no-store');
    // RN-73a: fora dos buscadores.
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('erros também saem com os cabeçalhos', async () => {
    const response = await request(createApp()).get('/api/nao-existe').expect(404);
    expect(response.headers['x-frame-options']).toBe('DENY');
  });

  it('HSTS só em produção', async () => {
    const dev = await request(createApp()).get('/api/health');
    expect(dev.headers['strict-transport-security']).toBeUndefined();

    vi.stubEnv('NODE_ENV', 'production');
    const prod = await request(createApp()).get('/api/health');
    expect(prod.headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
  });
});

describe('requisições de outros sites (RN-74)', () => {
  const app = createApp();
  const login = () => request(app).post('/api/auth/login');

  it('recusa requisição que altera dados vinda de outro site, pelo Sec-Fetch-Site', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const response = await login().set('Sec-Fetch-Site', site).send({ email: 'a@b.com', password: 'x' });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('CROSS_SITE_REQUEST');
    }
  });

  it('aceita requisição do próprio app', async () => {
    const response = await login().set('Sec-Fetch-Site', 'same-origin').send({ email: 'a@b.com', password: 'senha1234' });
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('sem Sec-Fetch-Site, confere a origem com o endereço do app', async () => {
    vi.stubEnv('APP_URL', 'https://pocket.example.com');

    const evil = await login().set('Origin', 'https://site-malicioso.example').send({ email: 'a@b.com', password: 'x' });
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('CROSS_SITE_REQUEST');

    const nullOrigin = await login().set('Origin', 'null').send({ email: 'a@b.com', password: 'x' });
    expect(nullOrigin.status).toBe(403);

    const own = await login().set('Origin', 'https://pocket.example.com').send({ email: 'a@b.com', password: 'senha1234' });
    expect(own.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('a recusa vem antes da regra: o cadastro nem é tentado', async () => {
    await request(app).post('/api/auth/register').set('Sec-Fetch-Site', 'cross-site').send(valid).expect(403);
    expect(await prisma.user.count()).toBe(0);
  });

  it('consultas não são afetadas', async () => {
    await request(app).get('/api/health').set('Sec-Fetch-Site', 'cross-site').expect(200);
  });

  it('clientes que não são navegadores (sem os cabeçalhos) não são afetados', async () => {
    const response = await login().send({ email: 'a@b.com', password: 'senha1234' });
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('limite de requisições por IP (RN-75)', () => {
  beforeEach(() => {
    vi.stubEnv('RATE_LIMIT', 'on');
  });

  it('janela fixa: início e tempo de espera', () => {
    const minute = 60_000;
    expect(windowStartOf(125_000, minute)).toBe(120_000);
    expect(secondsUntilWindowEnds(125_000, minute)).toBe(55);
    expect(secondsUntilWindowEnds(179_999, minute)).toBe(1);
  });

  it('o 6º cadastro do mesmo IP na hora é recusado, com Retry-After', async () => {
    const app = createApp();
    for (let i = 1; i <= RATE_LIMITS.register.limit; i++) {
      await request(app).post('/api/auth/register').send({ ...valid, email: `pessoa${i}@example.com` }).expect(201);
    }

    const response = await request(app).post('/api/auth/register').send({ ...valid, email: 'pessoa6@example.com' });

    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(await prisma.user.count()).toBe(RATE_LIMITS.register.limit);
  });

  it('o limite de login é por IP, mesmo trocando o e-mail a cada tentativa', async () => {
    const app = createApp();
    for (let i = 1; i <= RATE_LIMITS.login.limit; i++) {
      await request(app).post('/api/auth/login').send({ email: `tentativa${i}@example.com`, password: 'senha1234' }).expect(401);
    }
    const response = await request(app).post('/api/auth/login').send({ email: 'outro@example.com', password: 'senha1234' });
    expect(response.status).toBe(429);
  }, 30_000); // 31 conferências de senha seguidas

  it('com proxy confiável configurado, cada IP real tem o seu limite', async () => {
    vi.stubEnv('TRUST_PROXY', '1');
    const app = createApp();
    for (let i = 1; i <= RATE_LIMITS.register.limit; i++) {
      await request(app)
        .post('/api/auth/register')
        .set('X-Forwarded-For', '203.0.113.1')
        .send({ ...valid, email: `pessoa${i}@example.com` })
        .expect(201);
    }

    await request(app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '203.0.113.1')
      .send({ ...valid, email: 'bloqueado@example.com' })
      .expect(429);
    await request(app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '203.0.113.2')
      .send({ ...valid, email: 'liberado@example.com' })
      .expect(201);
  });

  it('sem proxy configurado, trocar o X-Forwarded-For não escapa do limite', async () => {
    const app = createApp();
    for (let i = 1; i <= RATE_LIMITS.register.limit; i++) {
      await request(app)
        .post('/api/auth/register')
        .set('X-Forwarded-For', `198.51.100.${i}`)
        .send({ ...valid, email: `pessoa${i}@example.com` })
        .expect(201);
    }
    await request(app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '198.51.100.99')
      .send({ ...valid, email: 'esperto@example.com' })
      .expect(429);
  });

  it('os contadores ficam no banco, valendo para qualquer instância do servidor', async () => {
    await request(createApp()).get('/api/health').expect(200);
    await request(createApp()).get('/api/health').expect(200);

    const bucket = await prisma.rateLimitBucket.findFirst({ where: { key: { startsWith: 'api:' } } });
    expect(bucket?.count).toBe(2);
  });
});

describe('cookie da sessão (RN-76)', () => {
  it('em desenvolvimento: HttpOnly, SameSite=Lax, sem Secure', async () => {
    const response = await request(createApp()).post('/api/auth/register').send(valid).expect(201);
    const cookie = setCookieHeader(response);

    expect(cookie).toMatch(/^pp_session=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');
  });

  it('em produção: prefixo __Host-, Secure e Path=/, e a sessão é lida por esse nome', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const app = createApp();
    const response = await request(app).post('/api/auth/register').send(valid).expect(201);
    const cookie = setCookieHeader(response);

    expect(cookie).toMatch(/^__Host-pp_session=/);
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).not.toContain('Domain=');

    const me = await request(app).get('/api/auth/me').set('Cookie', cookie.split(';')[0]!).expect(200);
    expect(me.body.user.email).toBe(valid.email);
  });
});

describe('cadastro restrito (RN-77)', () => {
  it('com a lista configurada, só os e-mails dela criam conta, comparados já normalizados', async () => {
    vi.stubEnv('REGISTRATION_ALLOWLIST', 'ana@example.com, Bia@Example.com');
    const app = createApp();

    await request(app).post('/api/auth/register').send(valid).expect(201);
    await request(app).post('/api/auth/register').send({ ...valid, email: '  BIA@example.com ' }).expect(201);

    const refused = await request(app).post('/api/auth/register').send({ ...valid, email: 'carla@example.com' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({ code: 'REGISTRATION_CLOSED', message: 'O cadastro está restrito a convidados.' });
    expect(await prisma.user.count()).toBe(2);
  });

  it('quem já tem conta continua entrando, mesmo fora da lista', async () => {
    const app = createApp();
    await request(app).post('/api/auth/register').send(valid).expect(201);

    vi.stubEnv('REGISTRATION_ALLOWLIST', 'outra@example.com');
    await request(app).post('/api/auth/login').send({ email: valid.email, password: valid.password }).expect(200);
  });

  it('sem a lista, o cadastro é aberto', async () => {
    await request(createApp()).post('/api/auth/register').send(valid).expect(201);
  });

  it('lê a lista ignorando espaços e itens vazios', () => {
    expect(parseAllowlist(undefined)).toBeNull();
    expect(parseAllowlist(' , ')).toBeNull();
    expect([...parseAllowlist(' A@x.com ,, b@y.com ')!]).toEqual(['a@x.com', 'b@y.com']);
  });
});

describe('configuração obrigatória em produção (RN-78)', () => {
  const complete = {
    APP_URL: 'https://pocket.example.com',
    DATABASE_URL: 'postgresql://usuario:senha@banco.example.com/pocket',
    SMTP_HOST: 'smtp.example.com',
    REGISTRATION_ALLOWLIST: 'ana@example.com',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  };

  it('com tudo configurado, pode iniciar', () => {
    expect(productionConfigProblems(complete)).toEqual([]);
    expect(productionConfigProblems({ ...complete, REGISTRATION_ALLOWLIST: undefined, REGISTRATION_OPEN: 'true' })).toEqual([]);
  });

  it('aponta cada problema', () => {
    expect(productionConfigProblems({ ...complete, APP_URL: 'http://pocket.example.com' })[0]).toMatch(/APP_URL/);
    expect(productionConfigProblems({ ...complete, APP_URL: 'não é endereço' })[0]).toMatch(/APP_URL/);
    expect(productionConfigProblems({ ...complete, DATABASE_URL: undefined })[0]).toMatch(/DATABASE_URL/);
    expect(productionConfigProblems({ ...complete, SMTP_HOST: '' })[0]).toMatch(/SMTP_HOST/);
    expect(productionConfigProblems({ ...complete, REGISTRATION_ALLOWLIST: undefined })[0]).toMatch(/REGISTRATION_ALLOWLIST/);
    expect(productionConfigProblems({ ...complete, RATE_LIMIT: 'off' })[0]).toMatch(/RATE_LIMIT/);
    expect(productionConfigProblems({ ...complete, BREACHED_PASSWORD_CHECK: 'off' })[0]).toMatch(/BREACHED_PASSWORD_CHECK/);
    expect(productionConfigProblems({ ...complete, ENCRYPTION_KEY: undefined })[0]).toMatch(/ENCRYPTION_KEY/);
    expect(productionConfigProblems({ ...complete, ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') })[0]).toMatch(/ENCRYPTION_KEY/);
  });

  it('reconhece a produção também nas publicações da Vercel, e recusa iniciar sem a configuração', () => {
    expect(isProductionEnv({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isProductionEnv({ VERCEL_ENV: 'preview' })).toBe(true);
    expect(isProductionEnv({ VERCEL_ENV: 'development' })).toBe(false);
    expect(isProductionEnv({})).toBe(false);
    expect(() => assertProductionConfig({ VERCEL_ENV: 'production' })).toThrow(/não pode iniciar em produção/);
    expect(() => assertProductionConfig({ ...complete, VERCEL_ENV: 'production' })).not.toThrow();
    expect(() => assertProductionConfig({})).not.toThrow();
  });

  it('sem nada configurado, lista todos os problemas de uma vez', () => {
    expect(productionConfigProblems({})).toHaveLength(5);
  });
});

describe('leitura do IP atrás de proxy (RN-75)', () => {
  it('interpreta a configuração TRUST_PROXY', () => {
    expect(trustProxySetting(undefined)).toBe(false);
    expect(trustProxySetting('')).toBe(false);
    expect(trustProxySetting('false')).toBe(false);
    expect(trustProxySetting('true')).toBe(true);
    expect(trustProxySetting('1')).toBe(1);
    expect(trustProxySetting('loopback')).toBe('loopback');
  });
});

describe('registro de eventos de segurança (RN-79)', () => {
  it('mascara o e-mail', () => {
    expect(maskEmail('ana@example.com')).toBe('a***@example.com');
    expect(maskEmail('a@example.com')).toBe('a***@example.com');
    expect(maskEmail('sem-arroba')).toBe('***');
  });
});
