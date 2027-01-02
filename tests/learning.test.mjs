import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { rapt } from '../cases/rapt/scenario.mjs';
import { signal } from '../cases/signal/scenario.mjs';

const script = readFileSync(new URL('../case-runtime/public/case.mjs', import.meta.url), 'utf8');
async function render(spec, index, ownHistory = [], audience = 'participant') {
  const main = { querySelectorAll: () => [] };
  const elements = { '#case': main, '#close-case': {}, '#status': {} };
  const state = { caseId: spec.id, caseTitle: spec.title, stage: spec.stages[index], audience, ownHistory,
    timeline: spec.stages.slice(0, index + 1).flatMap(stage => stage.evidence ?? []), proposals: [] };
  await runInNewContext('(async () => {' + script + '})()', {
    document: { querySelector: key => elements[key], body: { classList: { contains: key => key === spec.theme, toggle() {} } } },
    location: { pathname: '/session' }, AbortSignal, setInterval() {}, fetch: async () => ({ ok: true, json: async () => state }),
  });
  assert.equal(elements['#status'].textContent, undefined);
  return main.innerHTML;
}

test('Rapt reveals the speak-up prompt in round two and compares private advice', async () => {
  const initial = await render(rapt, 0);
  assert.match(initial, /Fair competition/);
  assert.doesNotMatch(initial, /Speaking up|Tanya|Dispatch bulletin/);
  const first = { stage: 'initial_advice', response: { choice: 'pause_for_review', explanation: 'Private reasoning' } };
  const final = { stage: 'revised_advice', response: { choice: 'withdraw', explanation: 'Changed view' } };
  assert.match(await render(rapt, 1, [first]), /Speaking up/);
  assert.match(await render(rapt, 2, [first, final]), /You changed your recommendation/);
  assert.doesNotMatch(await render(rapt, 2, [], 'projection'), /Private reasoning|You changed/);
});

test('Signal distinguishes an unreleased outcome from zero and two on-time loads', async () => {
  const initial = await render(signal, 0);
  assert.match(initial, /Fleet capacity/);
  assert.doesNotMatch(initial, /Rapt|of 2 priority loads on time/);
  for (const choice of signal.stages[0].prompt.choices) {
    const outcome = signal.evaluate('dispatch', { choice: choice.id });
    const html = await render(signal, 1, [{ stage: 'dispatch', outcome }]);
    assert.ok(html.includes(outcome.score + ' of 2 priority loads on time'));
  }
});

test('A temporary outage disables decisions and reconnects without replacing the unchanged form', async () => {
  let poll, offline = false, renders = 0;
  const main = { querySelectorAll: () => [], set innerHTML(value) { renders++; } };
  const elements = { '#case': main, '#close-case': {}, '#status': {} };
  const state = { caseId: rapt.id, caseTitle: rapt.title, stage: rapt.stages[0], revision: 1,
    audience: 'participant', ownHistory: [], timeline: [], proposals: [] };
  await runInNewContext('(async () => {' + script + '})()', {
    document: { querySelector: key => elements[key], body: { classList: { contains: key => key === rapt.theme, toggle() {} } } },
    location: { pathname: '/session' }, AbortSignal,
    setInterval(fn, ms) { if (ms === 1200) poll = fn; },
    fetch: async () => {
      if (offline) throw new Error('Network error');
      return { ok: true, json: async () => state };
    },
  });
  offline = true;
  await poll();
  assert.equal(main.inert, true);
  assert.match(elements['#status'].textContent, /Retrying automatically/);
  offline = false;
  await poll();
  assert.equal(main.inert, false);
  assert.equal(elements['#status'].textContent, 'Connection restored.');
  assert.equal(renders, 1);
});
