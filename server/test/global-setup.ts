import { execSync } from 'node:child_process';
import pg from 'pg';

/** Banco dos testes: o do docker-compose.yml, ou o do CI (TEST_DATABASE_URL). */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://pocket:pocket@127.0.0.1:5433/pocket_plan_test';

/** Recria o banco de teste do zero e aplica as migrations. */
export default async function setup() {
  // Proteção: este passo apaga tudo, então só roda num banco cujo nome termina em _test.
  const name = new URL(TEST_DATABASE_URL).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`O banco dos testes precisa terminar em _test (recebido: ${name}).`);

  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `Não consegui conectar ao banco dos testes (${name}). O Postgres está no ar? Rode "npm run db:up" com o Docker aberto.\n${String(error)}`,
    );
  }
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await client.end();

  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL }, stdio: 'ignore' });
}
