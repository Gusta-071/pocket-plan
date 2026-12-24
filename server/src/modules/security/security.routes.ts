import { Router } from 'express';
import { logSecurityEvent } from '../../lib/security-log.js';
import { currentUser, readSessionToken, requireAuth } from '../auth/auth.session.js';
import { sessionIdSchema, twoFactorConfirmSchema, twoFactorEnableSchema, twoFactorSetupSchema } from './security.schemas.js';
import * as security from './security.service.js';

/** Sessões ativas (RN-81) e verificação em duas etapas (RN-84). */
export const securityRoutes = Router();

securityRoutes.use(requireAuth);

securityRoutes.get('/sessions', async (req, res) => {
  res.json({ sessions: await security.listSessions(currentUser(res).id, readSessionToken(req)) });
});

securityRoutes.delete('/sessions/:id', async (req, res) => {
  await security.revokeSession(currentUser(res).id, sessionIdSchema.parse(req.params.id), readSessionToken(req));
  res.status(204).end();
});

securityRoutes.get('/two-factor', async (_req, res) => {
  res.json(await security.twoFactorStatus(currentUser(res).id));
});

securityRoutes.post('/two-factor/setup', async (req, res) => {
  res.json(await security.startTwoFactorSetup(currentUser(res).id, twoFactorSetupSchema.parse(req.body)));
});

securityRoutes.post('/two-factor/enable', async (req, res) => {
  const user = currentUser(res);
  const result = await security.enableTwoFactor(user.id, readSessionToken(req), twoFactorEnableSchema.parse(req.body));
  logSecurityEvent('TWO_FACTOR_ENABLED', req, user.email); // RN-79
  res.json(result);
});

securityRoutes.post('/two-factor/disable', async (req, res) => {
  const user = currentUser(res);
  await security.disableTwoFactor(user.id, twoFactorConfirmSchema.parse(req.body));
  logSecurityEvent('TWO_FACTOR_DISABLED', req, user.email); // RN-79
  res.status(204).end();
});

securityRoutes.post('/two-factor/recovery-codes', async (req, res) => {
  res.json(await security.regenerateRecoveryCodes(currentUser(res).id, twoFactorConfirmSchema.parse(req.body)));
});
