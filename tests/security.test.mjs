import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { createCase } from '../case-runtime/server.mjs';
import { rapt } from '../cases/rapt/scenario.mjs';
import { createHub } from '../hub/server.mjs';
import { listenHost, mailRelay, serviceOrigin, trustedCases } from '../lib/config.mjs';
import { cookieOptions, secret } from '../lib/http.mjs';

const sample = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));
const hub = { origin: sample.HUB_ORIGIN, database: ':memory:',
  admin: { email: sample.ADMIN_EMAIL, password: secret() } };
const service = { origin: sample.CASE_ORIGIN, hubOrigin: hub.origin, database: ':memory:',
  version: sample.CASE_VERSION, identity: sample.CASE_IDENTITY, key: secret() };
const approved = { apiBase: service.origin + '/releases/1.0.0/api/v1', key: service.key };

test('Production origins require HTTPS and local listeners stay on loopback', async () => {
  const validHub = await createHub({ ...hub, trusted: { [service.identity]: approved } });
  validHub.close();
  const validCase = createCase(rapt, service);
  validCase.close();
  assert.equal(cookieOptions(service.origin).secure, true);
  assert.equal(serviceOrigin(hub.origin + '/', 'hub'), hub.origin);
  assert.equal(listenHost(hub.origin, '0.0.0.0'), '0.0.0.0');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const local = 'http://' + host + ':4100';
    assert.equal(serviceOrigin(local, 'hub'), local);
    assert.throws(() => listenHost(local, '0.0.0.0'), /loopback/);
  }
  const http = 'http://hub.example.org';
  await assert.rejects(createHub({ ...hub, origin: http }), /HUB_ORIGIN/);
  assert.throws(() => createCase(rapt, { ...service, origin: http }), /CASE_ORIGIN/);
  for (const hubOrigin of [http, 'http://localhost:4100', 'https://user@hub.example.org', hub.origin + '/path']) {
    assert.throws(() => createCase(rapt, { ...service, hubOrigin }), /HUB_ORIGIN/);
  }
});

test('Example credentials cannot initialize an administrator, case, allowlist or mail relay', async () => {
  await assert.rejects(createHub({ ...hub, admin: { ...hub.admin, password: sample.ADMIN_PASSWORD } }), /unique password/);
  assert.throws(() => createCase(rapt, { ...service, key: sample.CASE_KEY }), /service key/);
  await assert.rejects(createHub({ ...hub, trusted: JSON.parse(sample.TRUSTED_CASES) }), /service key/);
  for (const key of [undefined, ' ', sample.CASIM_MAIL_KEY]) {
    assert.throws(() => mailRelay(sample.CASIM_MAIL_WEBHOOK, key, false), /CASIM_MAIL_KEY/);
  }
});

test('Case allowlists require distinct keys and remote TLS even during local development', () => {
  assert.throws(() => trustedCases({ a: approved, b: approved }, false), /distinct/);
  for (const key of [[], 'short', ' '.repeat(32)]) {
    assert.throws(() => trustedCases({ a: { ...approved, key } }, false), /service key/);
  }
  const remote = { a: { ...approved, apiBase: approved.apiBase.replace('https:', 'http:') } };
  assert.throws(() => trustedCases(remote, true), /HTTPS/);
  const local = { a: { ...approved, apiBase: approved.apiBase.replace(service.origin, 'http://localhost:4101') } };
  assert.throws(() => trustedCases(local, false), /HTTPS/);
  assert.equal(trustedCases(local, true), local);
});

test('Verification mail uses authenticated HTTPS except for local loopback tests', () => {
  const key = secret();
  assert.deepEqual(mailRelay(sample.CASIM_MAIL_WEBHOOK, key, false), { url: sample.CASIM_MAIL_WEBHOOK, key });
  const local = 'http://127.0.0.1:5000/mail';
  assert.equal(mailRelay(local, key, true).url, local);
  assert.throws(() => mailRelay(local, key, false), /HTTPS/);
  assert.throws(() => mailRelay('http://mail.example.org', key, true), /HTTPS/);
});
