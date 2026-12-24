import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // As migrations usam a conexão direta (DATABASE_URL_UNPOOLED, como a integração do Neon com a Vercel
  // a chama); o app usa a do pool (DATABASE_URL). Sem nenhuma das duas, o banco local do docker-compose.yml.
  datasource: {
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? 'postgresql://pocket:pocket@127.0.0.1:5433/pocket_plan',
  },
});
