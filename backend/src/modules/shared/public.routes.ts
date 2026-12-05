import { Router } from 'express';
import path from 'node:path';
import { withSystemTx } from '../../db/pool';
import { processWebhook } from '../../services/subscription.service';
import { storage, verifyFileToken } from '../../core/storage';
import { AppError } from '../../core/errors';

/** Dummy payment gateway webhook — signature-verified and idempotent (same contract a real gateway would use). */
export const webhookRouter = Router();
webhookRouter.post('/dummy', async (req, res, next) => {
  try {
    const body = typeof req.body === 'string' ? req.body : '';
    const signature = String(req.headers['x-dummy-signature'] ?? '');
    const result = await withSystemTx((db) => processWebhook(db, body, signature));
    res.json({ data: result });
  } catch (e) {
    next(e);
  }
});

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.doc': 'application/msword', '.csv': 'text/csv',
};

/** Serves locally stored private files through short-lived HMAC-signed URLs. */
export const filesRouter = Router();
filesRouter.get('/', async (req, res, next) => {
  try {
    const key = String(req.query.k ?? '');
    const exp = Number(req.query.exp ?? 0);
    const name = String(req.query.n ?? '');
    const inline = req.query.i === '1';
    if (!verifyFileToken(key, exp, name, inline, String(req.query.sig ?? ''))) throw new AppError(403, 'FORBIDDEN', 'Link expired or invalid');
    const data = await storage.get(key);
    const type = MIME[path.extname(name || key).toLowerCase()] ?? 'application/octet-stream';
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${inline && /^(image|application\/pdf)/.test(type) ? 'inline' : 'attachment'}; filename="${encodeURIComponent(name)}"`);
    res.send(data);
  } catch (e) {
    next(e);
  }
});
