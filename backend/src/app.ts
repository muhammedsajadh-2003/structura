import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { env, isProd } from './config/env';
import { authenticate, maintenanceGate } from './core/auth';
import { errorHandler } from './core/http';
import { apiRouter } from './routes';
import { filesRouter, webhookRouter } from './modules/shared/public.routes';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: env.APP_URL.split(','), credentials: true }));
  app.use(cookieParser());

  // Webhooks need the exact raw body for signature verification.
  app.use('/api/public/webhooks', express.text({ type: '*/*', limit: '256kb' }), webhookRouter);
  app.use(express.json({ limit: '2mb' }));

  const strict = rateLimit({ windowMs: 60_000, limit: isProd ? 10 : 200, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, please wait a minute.' } } });
  app.use(['/api/auth/login', '/api/auth/register', '/api/auth/password-reset'], strict);
  app.use('/api', rateLimit({ windowMs: 60_000, limit: isProd ? 600 : 5000, standardHeaders: true, legacyHeaders: false }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/files', filesRouter);
  app.use('/api', authenticate, maintenanceGate, apiRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));
  app.use(errorHandler);
  return app;
}
