import { randomUUID, randomBytes, createHash, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';

export const id = randomUUID;
export const secret = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const now = () => new Date().toISOString();
export const bearer = req => req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
export function sameSecret(left, right) {
  return typeof left === 'string' && typeof right === 'string' && timingSafeEqual(
    Buffer.from(digest(left), 'hex'), Buffer.from(digest(right), 'hex')
  );
}
export function requireThat(condition, status, message) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function clean(value, label, limit = 150) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= limit, 400,
    `${label} is required and must be at most ${limit} characters.`);
  return value.trim();
}
export function email(value) {
  const address = clean(value, 'Email', 254).toLowerCase();
  requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address), 400, 'Enter a valid email address.');
  return address;
}
const derive = promisify(scrypt);
export async function passwordHash(password, salt = secret()) {
  return `${salt}:${(await derive(password, salt, 64)).toString('hex')}`;
}
export async function verifyPassword(password, saved) {
  if (typeof password !== 'string' || password.length > 256 || !saved) return false;
  return sameSecret(await passwordHash(password, saved.split(':')[0]), saved);
}
export function cookie(req, name) {
  return req.get('cookie')?.split(/;\s*/).find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
}
export const cookieOptions = (origin, extra = {}) => ({
  httpOnly: true, secure: new URL(origin).protocol === 'https:', sameSite: 'lax', ...extra,
});
export function requireJsonWrite(req, origin) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  const source = req.get('origin');
  requireThat(source === undefined || source === origin, 403, 'This request came from a different origin.');
  requireThat(req.is('application/json'), 415, 'Send this request as JSON.');
}
export function appFor({ frame = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; form-action " +
        (frame ? "'self' http: https:" : "'self'") + "; frame-ancestors 'none'; base-uri 'none'",
      'Cache-Control': 'no-store',
      'X-Correlation-ID': id(),
    });
    next();
  });
  app.use(express.json({ limit: '12mb' }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));
  return app;
}
export function finish(app) {
  app.use((_req, res) => res.status(404).json({ error: 'This page or resource does not exist.' }));
  app.use((error, _req, res, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
    const correlationId = res.get('X-Correlation-ID');
    if (status === 500) console.error('Unexpected application error', correlationId, error.name, error.code ?? '');
    res.status(status).json({
      error: status === 500 ? 'The application could not complete this request.' : error.message,
      correlationId,
      ...(error.details ? { details: error.details } : {}),
    });
  });
}
export async function remote(url, { method = 'GET', key, body, headers } = {}, fetchService = fetch) {
  let response;
  try {
    response = await fetchService(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    requireThat(false, 503, 'The connected service is unavailable. Retry after it recovers.');
  }
  const result = await response.json().catch(() => null);
  requireThat(result, 503, 'The connected service returned an invalid response.');
  requireThat(response.ok, response.status, result.error ?? 'The connected service rejected the action.');
  return result;
}
export const modes = ['demonstration', 'individual', 'team'];
export const pacing = ['manual', 'automatic', 'timed', 'independent'];
export const methods = ['representative', 'majority', 'unanimous', 'any_member'];
export const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
