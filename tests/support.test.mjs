import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as components from '../hub/public/components.mjs';

const source = readFileSync(new URL('../hub/public/app.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '');

test('Support prepares an admin-only draft without sharing the URL or student data', async () => {
  const root = { querySelector() {} };
  const copy = {}, feedback = {};
  const form = { querySelector: key => key.includes('copy') ? copy : feedback, reportValidity: () => true };
  const dialog = { querySelectorAll: () => [], querySelector: () => form, showModal() {} };
  const document = { querySelector: key => key === '#app' ? root : dialog, addEventListener() {} };
  const location = { hash: '#courses', search: '?secret=private' };
  const home = { user: { role: 'administrator', name: 'Admin' }, courses: [], users: [{ name: 'Private Student' }],
    supportEmail: 'support@fixture.example', build: 'test-build' };
  let copied;
  const support = await runInNewContext('(async () => {' + source + '; return { contactSupport, load };})()', {
    ...components, location, document, window: { addEventListener() {} }, URLSearchParams,
    navigator: { clipboard: { writeText: text => { copied = text; } } },
    FormData: class { constructor() { return [['subject', 'A & B'], ['details', 'Error #1?']]; } },
    setInterval() {}, fetch: async () => ({ ok: true, json: async () => home }),
  });
  assert.match(root.innerHTML, /Contact support/);
  support.contactSupport();
  assert.match(dialog.innerHTML, /support@fixture.example/);
  await form.onsubmit({ preventDefault() {}, submitter: {} });
  assert.match(location.href, /^mailto:support@fixture.example\?/);
  const draft = new URL(location.href);
  assert.equal(draft.searchParams.get('subject'), '[CaSim] A & B');
  assert.match(draft.searchParams.get('body'), /Error #1\?\s+Courses .*test-build/);
  assert.doesNotMatch(location.href, /private|student/i);
  await copy.onclick();
  assert.match(copied, /Error #1/);
  home.user.role = 'professor';
  await support.load();
  assert.doesNotMatch(root.innerHTML, /Contact support/);
});
