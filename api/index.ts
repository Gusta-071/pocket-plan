/**
 * Entrada da API na Vercel: o app Express inteiro vira uma função. Todas as rotas /api/* chegam aqui
 * pela regra de vercel.json. Em desenvolvimento, a entrada é server/src/main.ts.
 */
import { createApp } from '../server/src/app.js';
import { assertProductionConfig } from '../server/src/lib/config.js';

// RN-78: com configuração insegura, a função nem sobe (o erro aparece nos registros da Vercel).
assertProductionConfig();

export default createApp();
