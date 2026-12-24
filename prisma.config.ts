import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Sem DATABASE_URL, o banco local do docker-compose.yml.
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://pocket:pocket@127.0.0.1:5433/pocket_plan' },
});
