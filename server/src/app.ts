import express from 'express';
import { trustProxySetting } from './lib/config.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { RATE_LIMITS, rateLimit } from './lib/rate-limit.js';
import { requireSameOrigin } from './lib/same-origin.js';
import { securityHeaders } from './lib/security-headers.js';
import { assistantRoutes } from './modules/assistant/assistant.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { billRoutes } from './modules/bills/bills.routes.js';
import { budgetRoutes } from './modules/budgets/budgets.routes.js';
import { cardRoutes } from './modules/cards/cards.routes.js';
import { categoryRoutes } from './modules/categories/categories.routes.js';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { entryRoutes } from './modules/entries/entries.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { notificationRoutes } from './modules/notifications/notifications.routes.js';
import { paymentMethodRoutes } from './modules/payment-methods/payment-methods.routes.js';
import { securityRoutes } from './modules/security/security.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // RN-75: atrás do proxy da hospedagem, o IP real vem do cabeçalho que ele preenche.
  app.set('trust proxy', trustProxySetting());

  // RN-73, RN-74 e RN-75 valem para toda a API, antes de ler o corpo da requisição.
  app.use(securityHeaders);
  app.use('/api', rateLimit(RATE_LIMITS.api));
  app.use('/api', requireSameOrigin);
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/assistant', assistantRoutes);
  app.use('/api/bills', billRoutes);
  app.use('/api/budgets', budgetRoutes);
  app.use('/api/cards', cardRoutes);
  app.use('/api/categories', categoryRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/entries', entryRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/payment-methods', paymentMethodRoutes);
  app.use('/api/security', securityRoutes);
  app.use('/api/settings', settingsRoutes);

  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}
