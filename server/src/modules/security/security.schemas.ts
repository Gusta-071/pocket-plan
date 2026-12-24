import { z } from 'zod';
import { secondFactorCodeSchema } from '../auth/auth.schemas.js';

const passwordSchema = z.string({ error: 'Informe sua senha.' }).min(1, { error: 'Informe sua senha.' }).max(128);

export const sessionIdSchema = z.coerce.number().int().positive();

/** RN-84a: iniciar a ativação exige a senha atual. */
export const twoFactorSetupSchema = z.object({ password: passwordSchema });

/** RN-84a: concluir a ativação com um código gerado pelo app. */
export const twoFactorEnableSchema = z.object({ code: secondFactorCodeSchema });

/** RN-84d, RN-84e: desativar ou gerar novos códigos exige senha e código. */
export const twoFactorConfirmSchema = z.object({ password: passwordSchema, code: secondFactorCodeSchema });
