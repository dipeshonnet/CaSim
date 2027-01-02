const main = document.querySelector('#case');
const status = document.querySelector('#status');
document.querySelector('#close-case').onclick = () => {
  window.close();
  status.textContent = 'If the window stays open, close this tab manually.';
};
const endpoint = location.pathname + '/view';
const e = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const pretty = value => String(value ?? '').replaceAll('_', ' ');
const caseArtwork = document.body.classList.contains('rapt') ? 'rapt' : 'signal';
let state;
let loaded;
let editing;
let draft = {};
let sending = false;
const columns = { business: 'Business', reputation: 'Reputation', ethics: 'Ethics' };

async function call(body) {
  const response = await fetch(endpoint, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}
function studyTools(heading, prompts) {
  const selected = prompts[studyIndex] ?? prompts[0];
  return `<aside class="study"><h3>${heading}</h3>
    <div class="switches">${prompts.map(([label], i) => `<button type="button" data-study="${i}" aria-pressed="${selected === prompts[i]}">${label}</button>`).join('')}</div>
    <p aria-live="polite" id="study-question">${selected[1]}</p></aside>`;
}
let studyIndex = 0;
function studyPrompts() {
  if (state.caseId === 'signal-station') return [
    ['Road access', 'The road will close. Which departure assumption would you verify before committing both vehicles?'],
    ['Power cutoff', 'Work backwards from the loss of auxiliary power. What must happen before then, and what timing is missing?'],
    ['Fleet capacity', 'If only one vehicle were available, what would you need to know before prioritising a load?'],
  ];
  return [
    ['Fair competition', 'Ellen says the information was unsolicited. Does that settle whether using it would be fair? What would you verify?'],
    ['Pressure to win', 'How might Doug’s message influence what Ellen shares with the team? What should leadership reward?'],
    ['Ethics and law', 'Which question needs qualified legal advice? What responsibility does management have while it waits?'],
    ...(state.stage.id === 'revised_advice' ? [['Speaking up', 'Who needs to know about the concern? How could the team investigate without exposing the employee who raised it?']] : []),
  ];
}
function evidencePanel(timeline, stage, decisions) {
  const rapt = state.caseId === 'rapt-flight-systems';
  const signal = state.caseId === 'signal-station';
  const first = decisions.find(item => item.stage === 'initial_advice')?.response;
  const revised = rapt && stage?.id === 'revised_advice';
  const cards = [...timeline].reverse().map(item => `<article class="card ${item.kind === 'Reported account' ? 'account' : ''}">
    <p class="eyebrow">${e(item.kind)} &middot; ${e(item.source)}</p>
    <h3>${e(item.title)}</h3><p>${e(item.text)}</p></article>`).join('');
  return `<section class="evidence"><h2>${signal ? 'Dispatch bulletin' : rapt ? 'Bid review file' : 'Evidence timeline'}</h2>
    ${rapt && stage?.prompt ? studyTools('Examine the decision', studyPrompts()) : ''}
    <div class="stack">${cards}
    ${rapt ? `<article class="card"><p class="eyebrow">Case evidence &middot; Case, p. 2</p>
      <h3>Experience from a competitor</h3><p>Barry joined Rapt from ComFlight six months ago. Ellen credits his engineering expertise with speeding up the design.</p>
      <p class="probe">How would you distinguish professional skill from the use of confidential material? What evidence would you need?</p></article>` : ''}</div>
    ${signal && stage?.prompt ? studyTools('Test your assumptions', studyPrompts()) : ''}
    ${revised && first ? `<aside class="prior"><h3>Initial advice &middot; ${e(first.label)}</h3><p>${e(first.explanation)}</p>
      <b>Which new detail strengthens or challenges this reasoning?</b></aside>` : ''}
    </section>`;
}
function dispatchBoard() {
  return `<section class="board" aria-label="Dispatch constraints">
    <div><span>Priority cargo</span><strong>2 cold-chain loads</strong></div>
    <div><span>Access risk</span><strong>1 road closing</strong></div>
    <div><span>Pickup deadline</span><strong>Before power loss</strong></div>
    </section>`;
}
function decisionReview(decisions) {
  if (state.caseId !== 'rapt-flight-systems') return '';
  const [first, final] = ['initial_advice','revised_advice'].map(id => decisions.find(d => d.stage === id)?.response);
  if (!first || !final) return '';
  return `<section class="review"><h2>${first.choice === final.choice ? 'You kept your recommendation' : 'You changed your recommendation'}</h2>
    <div class="pair">${[first, final].map((response, i) => `<article class="card"><p class="eyebrow">${i ? 'Revised' : 'Initial'} advice</p>
      <h3>${e(response.label)}</h3><p>${e(response.explanation)}</p>${response.safeguards ? `<p><b>Safeguards</b> &middot; ${e(response.safeguards)}</p>` : ''}</article>`).join('')}</div>
    <p class="probe">Which value drove your final advice? Who bears the cost if your assumptions are wrong?</p></section>`;
}
function outcomeCard(outcome) {
  if (state.caseId === 'signal-station' && outcome.score != null) {
    return `<article class="card arrival"><p class="eyebrow">${e(outcome.label)}</p>
      <h3>${e(outcome.score)} of 2 priority loads on time</h3>
      <div class="pair">${[1,2].map(n => `<strong>Load ${n} &middot; ${n <= outcome.score ? 'On time' : 'Missed cutoff'}</strong>`).join('')}</div>
      <p>${e(outcome.question)} Which constraint best explains this result, and what data would confirm it?</p></article>`;
  }
  return `<article class="card outcome"><p class="eyebrow">${e(outcome.label)}</p><h3>${e(outcome.title)}</h3>
    ${outcome.score != null ? `<p class="score">Score <strong>${e(outcome.score)}</strong></p>` : ''}
    <div class="impact">${Object.entries(columns).filter(([key]) => outcome[key]).map(([key, name]) =>
      `<div><h4>${name}</h4><p>${e(outcome[key])}</p></div>`).join('')}</div>
    ${outcome.question ? `<p class="question">${e(outcome.question)}</p>` : ''}</article>`;
}
function comparison(report) {
  if (!report) return '';
  return `<section aria-label="Class comparison"><h2>Class comparison</h2>
    ${report.change ? `<p>${report.change.changed} of ${report.change.matched} matched responses changed${report.change.percent != null ? ` (${report.change.percent}%)` : ''}.</p>` : ''}
    ${report.participation.map(round => `<p><b>${e(round.title)}</b> · ${round.submitted}/${round.expected} responses · ${round.missing} missing</p>`).join('')}
    <div class="comparison">${report.rows.map(row => `<article><h3>${e(row.label)}</h3>${row.decisions.map(entry =>
      `<p>${e(entry.title)} · ${e(entry.choice ?? entry.status)}${entry.score != null ? ` · ${entry.score} points` : ''}</p>${entry.excerpt ? `<blockquote>${e(entry.excerpt)}</blockquote>` : ''}`).join('')}</article>`).join('')}</div></section>`;
}
function render() {
  const { stage, audience, timeline } = state;
  const projection = audience === 'projection';
  document.body.classList.toggle('projector', projection);
  const editable = state.canSubmit || state.canPropose;
  const decisions = state.ownHistory ?? [];
  const current = decisions.find(item => item.stage === stage?.id);
  const waiting = state.waiting && !state.transitioning;
  const review = projection ? '' : decisionReview(decisions);
  const signal = state.caseId === 'signal-station';
  const rapt = state.caseId === 'rapt-flight-systems';
  main.innerHTML = `<section class="hero ${caseArtwork}"><div><p class="eyebrow">${e(pretty(state.mode))} · ${e(pretty(state.pacing))}</p>
    <h1>${e(state.caseTitle)}</h1><p>${e(stage?.title ?? 'Waiting for class')}</p></div>
    <div class="flags"><span>${e(pretty(state.status))}</span><span id="countdown"></span></div></section>
    ${state.deliveryError ? `<p class="notice" role="status">${e(state.deliveryError)}</p>` : ''}
    ${state.status === 'paused' ? '<p class="notice">The professor has paused this session. Your recorded work is saved.</p>' : ''}
    ${state.transitioning ? `<p class="notice">${state.reopening ? 'The professor is reopening responses.' : 'The next stage is being prepared.'}</p>` : ''}
    ${state.teamLabel ? `<p class="context"><b>${e(state.teamLabel)}</b> · ${e(pretty(state.method))}</p>` : ''}
    ${signal && timeline?.length ? dispatchBoard() : ''}
    ${review}
    ${state.projectionOutcome ? outcomeCard(state.projectionOutcome) : ''}
    ${decisions.some(item => item.outcome) ? `<section><h2>Your follow-up</h2>${decisions.filter(item => item.outcome).map(item => outcomeCard(item.outcome)).join('')}</section>` : ''}
    ${timeline?.length ? `<div class="workspace ${stage?.prompt ? '' : 'read-only'}">${evidencePanel(timeline, stage, decisions)}
      ${stage?.prompt ? `<section><p class="eyebrow">${signal ? 'Dispatch order' : rapt ? 'Recommendation to the CEO' : 'Simulated management decision'}</p><h2>${e(stage.prompt.title)}</h2>
      <p>${e(state.storyRole)}</p>
      ${current ? `<div class="notice">${current.status === 'accepted' ? `Recorded · ${e(current.response.label)}` : 'No answer was recorded for this round.'}</div>` : ''}
      ${waiting ? '<p class="notice">Waiting at the shared checkpoint.</p>' : ''}
      ${state.voteRestarted ? '<p class="notice">The professor restarted this round’s team vote. Review the proposals and vote again.</p>' : ''}
      ${stage.prompt.choices.length ? `<form id="decision"><fieldset ${editable ? '' : 'disabled'}><legend>Options</legend>
        ${stage.prompt.choices.map(choice => `<label class="choice"><input type="radio" name="choice" value="${e(choice.id)}" required ${draft.choice === choice.id ? 'checked' : ''}>
          <span><b>${e(choice.label)}</b><small>${e(choice.detail)}</small></span></label>`).join('')}
        ${editable ? stage.prompt.fields.map(field => `<label class="field">${e(field.label)}<small>${e(field.hint)}</small>
        <textarea name="${e(field.id)}" required maxlength="3000" rows="3">${e(draft[field.id] ?? '')}</textarea></label>`).join('') : ''}
        </fieldset>${editable ? `<button>${state.canPropose ? (editing ? 'Save revised proposal' : 'Share proposal') : 'Review decision'}</button>` : ''}
        ${state.canSubmit && state.teamLabel ? '<button type="button" class="quiet" id="save-draft">Save team draft</button>' : ''}
        ${editing ? '<button type="button" class="quiet" id="cancel-edit">Cancel edit</button>' : ''}</form>` : ''}
      ${state.sharedDraft ? `<article class="card shared-draft"><h3>Team draft</h3><p><strong>${e(state.sharedDraft.response.label)}</strong></p>
        ${Object.entries(state.sharedDraft.response).filter(([key]) => !['choice','label'].includes(key)).map(([,value]) => `<p>${e(value)}</p>`).join('')}
        ${state.canSubmit ? '<button type="button" class="quiet" id="load-draft">Load draft</button>' : ''}</article>` : ''}
      ${!projection && state.proposals.length ? `<div class="proposals"><h3>Team proposals</h3><p>${state.approvalsNeeded} approvals required.</p>
        ${state.proposals.map(proposal => `<article class="card"><h4>${e(proposal.response.label)} · revision ${proposal.version}</h4>
          ${Object.entries(proposal.response).filter(([key]) => !['choice', 'label'].includes(key)).map(([, value]) => `<p>${e(value)}</p>`).join('')}
          <p>${proposal.votes} approvals${state.ownVote?.proposalId === proposal.id && state.ownVote?.version === proposal.version ? ' · Your vote' : ''}</p>
          ${state.canPropose ? `<button data-vote="${e(proposal.id)}">Support proposal</button>
            ${proposal.editable ? `<button class="quiet" data-edit="${e(proposal.id)}">Edit</button>` : ''}` : ''}</article>`).join('')}</div>` : ''}
      </section>` : ''}</div>` : ''}
    ${!projection && !review && decisions.length ? `<section><h2>Decision history</h2><div class="stack">${decisions.map(item => `<article class="card"><h3>${e(item.title)}</h3>
      <p>${e(item.response?.label ?? 'Missing decision')}</p>${Object.entries(item.response ?? {}).filter(([key]) => !['label','choice'].includes(key)).map(([key,value]) => `<p><b>${e(pretty(key))}</b> · ${e(value)}</p>`).join('')}</article>`).join('')}</div></section>` : ''}
    ${stage?.discussion ? `<section><h2>Discussion</h2><ol>${stage.discussion.map(question => `<li>${e(question)}</li>`).join('')}</ol></section>` : ''}
    ${comparison(state.comparison)}`;
  attach();
  countdown();
}
function countdown() {
  const node = document.querySelector('#countdown');
  if (!node || !state) return;
  const remaining = state.deadline != null ? state.deadline - state.serverTime - (Date.now() - loaded) : state.remainingMs;
  const seconds = remaining == null ? null : Math.max(0, Math.ceil(remaining / 1000));
  node.hidden = seconds === null;
  node.textContent = seconds === null ? '' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} remaining`;
}
function attach() {
  for (const button of main.querySelectorAll('[data-study]')) button.onclick = () => {
    studyIndex = Number(button.dataset.study);
    for (const option of main.querySelectorAll('[data-study]')) option.setAttribute('aria-pressed', String(option === button));
    document.querySelector('#study-question').textContent = studyPrompts()[studyIndex][1];
  };
  const form = document.querySelector('#decision');
  form?.addEventListener('input', () => { draft = Object.fromEntries(new FormData(form)); });
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    draft = Object.fromEntries(new FormData(form));
    if (state.canPropose) return send({ type: 'proposal', response: draft, ...editing });
    const { promptId } = state;
    const response = draft;
    const choice = state.stage.prompt.choices.find(item => item.id === response.choice);
    const dialog = document.createElement('dialog');
    dialog.innerHTML = `<form method="dialog"><h2>Confirm your response</h2><h3>${e(choice?.label)}</h3>
      ${state.stage.prompt.fields.map(field => `<p><b>${e(field.label)}</b><br>${e(response[field.id])}</p>`).join('')}
      <div class="actions"><button value="cancel" class="quiet" autofocus>Keep editing</button><button value="submit">Confirm decision</button></div></form>`;
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'submit') send({ type: 'submit', promptId, response, confirm: true });
      dialog.remove();
    });
    dialog.showModal();
  });
  document.querySelector('#cancel-edit')?.addEventListener('click', () => { editing = null; draft = {}; render(); });
  document.querySelector('#load-draft')?.addEventListener('click', () => { draft = { ...state.sharedDraft.response }; render(); });
  document.querySelector('#save-draft')?.addEventListener('click', () => {
    if (!form.reportValidity()) return;
    draft = Object.fromEntries(new FormData(form));
    send({ type: 'draft', response: draft, version: state.sharedDraft?.version ?? 0 });
  });
  for (const button of main.querySelectorAll('[data-edit]')) button.onclick = () => {
    const proposal = state.proposals.find(item => item.id === button.dataset.edit);
    editing = { proposalId: proposal.id, version: proposal.version };
    draft = { ...proposal.response };
    render();
    document.querySelector('#decision input')?.focus();
  };
  for (const button of main.querySelectorAll('[data-vote]')) button.onclick = () => {
    const proposal = state.proposals.find(item => item.id === button.dataset.vote);
    send({ type: 'vote', proposalId: proposal.id, version: proposal.version });
  };
}
async function send(command) {
  if (sending) return;
  sending = true;
  status.textContent = 'Saving…';
  try {
    const result = await call({ promptId: state.promptId, ...command, requestId: crypto.randomUUID() });
    status.textContent = result.accepted ? 'Decision recorded.' : 'Team input saved.';
    if (command.type !== 'vote') { draft = {}; editing = null; }
    await refresh(true);
  } catch (error) { status.textContent = error.message; }
  finally { sending = false; }
}
let loading = false;
let attempt = 0;
let disconnected = false;
async function refresh(force = false) {
  if (loading && !force) return;
  const current = ++attempt;
  loading = true;
  try {
    const next = await call();
    if (current !== attempt) return;
    if (disconnected) {
      disconnected = false;
      main.inert = false;
      status.textContent = 'Connection restored.';
    }
    const changed = next.revision !== state?.revision || next.audience !== state?.audience;
    if (next.promptId !== state?.promptId) { studyIndex = 0; draft = {}; editing = null; }
    if (changed && !force && main.contains(document.activeElement)
      && document.activeElement.matches('textarea, input') && next.promptId === state?.promptId && next.status === state?.status
      && next.canSubmit === state?.canSubmit && next.canPropose === state?.canPropose) return;
    state = next;
    loaded = Date.now();
    if (changed || force) render();
    else countdown();
  } catch (error) {
    if (current !== attempt) return;
    if ([401, 403, 404, 410].includes(error.status)) {
      main.innerHTML = '<h1>Case unavailable</h1><p>Close this window and reopen the case from your session.</p>';
      state = null;
      draft = {};
      editing = null;
      status.textContent = '';
      clearInterval(poll);
      return;
    }
    disconnected = true;
    main.inert = true;
    if (!state) main.innerHTML = '<h1>Case temporarily unavailable</h1>';
    status.textContent = 'Connection lost. Retrying automatically…';
  } finally {
    if (current === attempt) loading = false;
  }
}
const poll = main ? setInterval(refresh, 1200) : null;
if (main) await refresh(true);
if (main) setInterval(countdown, 250);
