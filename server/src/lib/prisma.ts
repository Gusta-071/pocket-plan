import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { withExplicitSslMode } from './database-url.js';

/** Banco local do docker-compose.yml, usado quando DATABASE_URL não está definida. */
const LOCAL_DATABASE_URL = 'postgresql://pocket:pocket@127.0.0.1:5433/pocket_plan';

export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: withExplicitSslMode(process.env.DATABASE_URL ?? LOCAL_DATABASE_URL),
    // Poucas conexões por instância: na hospedagem, várias instâncias dividem o limite do banco.
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
  }),
});
