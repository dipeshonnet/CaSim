import { requireThat } from './http.mjs';

export const isLoopback = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);

function endpoint(value, label, allowLocal) {
  const url = typeof value === 'string' && URL.parse(value);
  const localHttp = allowLocal && url?.protocol === 'http:' && isLoopback(url.hostname);
  requireThat(url && !url.username && !url.password && !url.hash && (url.protocol === 'https:' || localHttp),
    500, `Configure ${label} with HTTPS. HTTP is only allowed on loopback for local development.`);
  return url;
}

export function serviceOrigin(value, label, allowLocal = true) {
  const url = endpoint(value, label, allowLocal);
  requireThat(url.href === url.origin + '/',
    500, `Configure ${label} without a path, query or fragment.`);
  return url.origin;
}

export function listenHost(origin, host) {
  if (!host) return '127.0.0.1';
  requireThat(!isLoopback(new URL(origin).hostname) || isLoopback(host), 500,
    'Set a public HTTPS origin before binding outside loopback.');
  return host;
}

export const configuredSecret = value => typeof value === 'string' && value.trim().length > 0
  && !/^replace-with-/i.test(value.trim());

export function requireCaseKey(key) {
  requireThat(configuredSecret(key) && key.length >= 32 && !/\s/.test(key),
    500, 'Configure a unique case service key of at least 32 characters without whitespace.');
}

export function trustedCases(services, local) {
  const keys = new Set();
  for (const service of Object.values(services)) {
    requireCaseKey(service?.key);
    const url = endpoint(service.apiBase, 'the case API', local);
    const versioned = /\/releases\/\d+\.\d+\.\d+\/api\/v1$/.test(url.pathname);
    requireThat(!keys.has(service.key) && url.href === url.origin + url.pathname && versioned,
      500, 'Configure versioned case endpoints and distinct service keys.');
    keys.add(service.key);
  }
  return services;
}

export function mailRelay(webhook, key, local) {
  const url = endpoint(webhook, 'CASIM_MAIL_WEBHOOK', local);
  requireThat(configuredSecret(key) && !/\s/.test(key), 500, 'Configure a unique CASIM_MAIL_KEY for the relay.');
  return { url: url.href, key };
}
