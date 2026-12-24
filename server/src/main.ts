import { createApp } from './app.js';
import { assertProductionConfig } from './lib/config.js';

// RN-78: em produção, não inicia com uma configuração insegura.
try {
  assertProductionConfig();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const port = Number(process.env.API_PORT ?? 3333);

createApp().listen(port, () => {
  console.log(`API do Pocket Plan em http://localhost:${port}`);
});
