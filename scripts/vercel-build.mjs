// Build na Vercel: gera o cliente do Prisma, aplica as migrations (só em produção) e gera a interface.
// As migrations não rodam nas prévias para que um pull request não altere o banco de produção.
import { execSync } from 'node:child_process';

const run = (command) => execSync(command, { stdio: 'inherit' });

run('npx prisma generate');
if (process.env.VERCEL_ENV === 'production') {
  run('npx prisma migrate deploy');
} else {
  console.log(`Ambiente "${process.env.VERCEL_ENV ?? 'local'}": migrations não aplicadas.`);
}
run('npm run build');
run('node scripts/check-csp.mjs');
