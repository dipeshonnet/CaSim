import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as components from '../hub/public/components.mjs';
import { briefings } from '../hub/public/briefings.mjs';

const script = readFileSync(new URL('../hub/public/app.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '');

async function caseScreen(hash) {
  const root = {};
  const item = { caseId: 'sample', title: 'Test case', active: true };
  const session = { ...item, id: 'one', courseId: 'course', mode: 'individual', status: 'live', title: 'Pilot' };
  const responses = {
    '/api/v1/home': { user: { role: 'professor' }, courses: [], releases: [item], sessions: [session] },
    '/api/v1/sessions/one/context': session,
    '/api/v1/courses/course': {},
    '/api/v1/sessions/one/history': null,
  };
  const window = { addEventListener() {}, close() { this.closed = true; } };
  const document = {
    querySelector: key => key === '#app' ? root : {},
    addEventListener(name, handler) { this[name] = handler; },
  };
  const location = { hash, replace(next) { this.hash = next; } };
  await runInNewContext('(async () => {' + script + '; return load;})()', {
    ...components, briefings, window, document, location, URLSearchParams, AbortSignal,
    setInterval() {}, setTimeout() {}, clearTimeout() {},
    fetch: async path => ({ ok: true, json: async () => responses[path] }),
  }).then(load => { root.reload = load; });
  assert.match(root.innerHTML, /Close case/);
  assert.doesNotMatch(root.innerHTML, /app-shell|Case navigator|Course reports|href="#(overview|cases|reports|session|course)/);
  return { root, window, document, location };
}

test('Manage session stays inside the case and Close case closes its window', async () => {
  const { root, document, window, location } = await caseScreen('#case/sample');
  assert.match(root.innerHTML, /href="#case\/sample\/one"/);
  location.hash = '#case/sample/one';
  await root.reload();
  assert.match(root.innerHTML, /End session/);
  assert.doesNotMatch(root.innerHTML, /Course reports|app-shell/);
  location.hash = '#overview';
  await root.reload();
  assert.equal(location.hash, '#case/sample');
  await document.click({ target: { closest: selector => selector === '[data-action]' && { dataset: { action: 'close-case' } } }, preventDefault() {} });
  assert.equal(window.closed, true);
});

test('Direct case session links stay isolated and reject other cases', async () => {
  assert.match((await caseScreen('#case/sample/one')).root.innerHTML, /End session/);
  assert.match((await caseScreen('#case/other/one')).root.innerHTML, /Session unavailable for this case/);
});

test('Missing releases offer retry and close without leaving the case window', async () => {
  const { root } = await caseScreen('#case/missing');
  assert.match(root.innerHTML, /Case unavailable/);
  assert.match(root.innerHTML, /Try again/);
  assert.doesNotMatch(root.innerHTML, /Manage session|Open simulation/);
});
