import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts', 'web/src/**/*.test.{ts,tsx}'],
    // Os testes da API usam um banco SQLite próprio, recriado a cada execução.
    // O limite por IP (RN-75) fica desligado: todos os testes vêm do mesmo IP. A consulta de senhas
    // vazadas (RN-80) também, para não depender da internet. Os testes dessas regras as religam.
    env: { DATABASE_URL: 'file:./data/test.db', RATE_LIMIT: 'off', BREACHED_PASSWORD_CHECK: 'off' },
    globalSetup: ['server/test/global-setup.ts'],
    // Um arquivo por vez: todos compartilham o mesmo banco de teste.
    fileParallelism: false,
  },
});
