import { createApp } from './app.js';
import { isProduction, productionConfigProblems } from './lib/config.js';

// RN-78: em produção, não inicia com uma configuração insegura.
if (isProduction()) {
  const problems = productionConfigProblems(process.env);
  if (problems.length > 0) {
    console.error('O Pocket Plan não pode iniciar em produção:');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
}

const port = Number(process.env.API_PORT ?? 3333);

createApp().listen(port, () => {
  console.log(`API do Pocket Plan em http://localhost:${port}`);
});
