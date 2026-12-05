import request from 'supertest';
import { createApp } from '../src/app';
import { encodePng } from '../src/core/png';

export const app = createApp();

export async function login(email: string, password = 'Demo@1234') {
  const r = await request(app).post('/api/auth/login').send({ email, password });
  if (!r.body?.data?.token) throw new Error(`Login failed for ${email}: ${JSON.stringify(r.body)}`);
  return r.body.data.token as string;
}

/** Bearer-token client (no CSRF needed for header auth). */
export function as(token: string) {
  const auth = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);
  return {
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string, body?: object) => auth(request(app).post(url)).send(body ?? {}),
    put: (url: string, body?: object) => auth(request(app).put(url)).send(body ?? {}),
    patch: (url: string, body?: object) => auth(request(app).patch(url)).send(body ?? {}),
    del: (url: string) => auth(request(app).delete(url)),
    upload: (url: string, field: string, buf: Buffer, name: string, fields: Record<string, string> = {}) => {
      let r = auth(request(app).post(url));
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r.attach(field, buf, name);
    },
  };
}

/** Builds an 8-bit RGBA PNG in memory. */
export const makePng = encodePng;

export const today = () => new Date().toISOString().slice(0, 10);
