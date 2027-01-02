import express from 'express';
import { fileURLToPath } from 'node:url';
import { appFor, bearer, cookie, cookieOptions, digest, escape, finish, methods, modes, pacing,
  remote, requireJsonWrite, requireThat, sameSecret, secret } from '../lib/http.mjs';
import { openStore } from '../lib/store.mjs';
import { isLoopback, listenHost, requireCaseKey, serviceOrigin } from '../lib/config.mjs';

export function createCase(spec, config) {
  const { key, identity, version, database } = config;
  const origin = serviceOrigin(config.origin, 'CASE_ORIGIN');
  const hubOrigin = serviceOrigin(config.hubOrigin, 'HUB_ORIGIN', isLoopback(new URL(origin).hostname));
  requireCaseKey(key);
  const releasePath = `${config.basePath ?? ''}/releases/${version}`;
  const launchPath = releasePath + '/launch';
  const apiPath = releasePath + '/api/v1';
  const manifest = {
    caseId: spec.id, title: spec.title, subject: spec.subject, description: spec.description,
    learningObjective: spec.learningObjective,
    version, interfaceVersion: '1', identity, launchUrl: origin + launchPath, apiBase: origin + apiPath,
    modes, pacing, methods, scoring: spec.scoring, comparison: spec.comparison ?? null,
    rounds: spec.stages.filter(stage => stage.prompt).map(({ id, title }) => ({ id, title })),
  };
  const stages = new Map(spec.stages.map(stage => [stage.id, stage]));
  const first = spec.stages[0];
  const describe = ({ id, title, evidence, prompt, action, discussion, releaseOutcomes }) =>
    ({ id, title, evidence, prompt, action, discussion, releaseOutcomes });
  const state = config.store ?? openStore(database, new URL('./migrations/', import.meta.url));
  const app = appFor();
  const pruneBrowserGrants = () => {
    for (const browser of state.list('browsers')) if (browser.expires <= Date.now()) state.remove('browsers', browser.id);
  };
  const expiry = config.background === false ? undefined : setInterval(pruneBrowserGrants, 60_000);
  expiry?.unref();
  const browserCookie = `casim_case_${spec.id.replaceAll('-', '_')}_${version.replaceAll('.', '_')}`;
  if (config.serveAssets !== false) {
    app.use('/case-assets', express.static(fileURLToPath(new URL('./public/', import.meta.url))));
  }
  app.use(apiPath, (req, _res, next) => {
    requireThat(req.get('x-case-identity') === identity && sameSecret(bearer(req), key), 401, 'Invalid case service credentials.');
    next();
  });
  app.get(apiPath + '/manifest', (_req, res) => res.json(manifest));
  app.get(apiPath + '/health', (_req, res) => res.json({ ready: true, identity, version }));
  app.get(launchPath, (_req, res) => res.json({ ready: true, identity, version }));
  app.post(apiPath + '/sessions', (req, res) => {
    const { sessionId, test, mode } = req.body;
    requireThat(typeof sessionId === 'string' && modes.includes(mode), 400, 'Provide a session ID and valid mode.');
    if (!test && !state.get('runs', sessionId)) {
      state.set('runs', { id: sessionId, stage: first.id, sequence: 0, status: 'ready', mode });
    }
    res.json({ stage: describe(first), caseRevision: 0 });
  });
  function runFor(req) {
    const run = state.get('runs', req.params.sessionId);
    requireThat(run, 404, 'Case run is unavailable.');
    return run;
  }
  app.get(apiPath + '/sessions/:sessionId/controls', (req, res) => {
    const run = runFor(req);
    res.json({ stage: describe(stages.get(run.stage)), guide: spec.guide, caseRevision: run.sequence });
  });
  function validate(stageId, submitted) {
    const prompt = stages.get(stageId)?.prompt;
    requireThat(prompt && submitted && typeof submitted === 'object', 422, 'This stage has no valid decision.');
    const choice = prompt.choices.find(option => option.id === submitted.choice);
    requireThat(choice, 422, 'Choose one of the available recommendations.');
    const result = { choice: choice.id, label: choice.label };
    for (const field of prompt.fields) {
      const value = submitted[field.id];
      requireThat(typeof value === 'string' && value.trim().length > 0 && value.length <= 3000, 422,
        `${field.label} is required and allows up to 3,000 characters.`);
      result[field.id] = value.trim();
    }
    return result;
  }
  app.post(apiPath + '/sessions/:sessionId/validate', (req, res) => {
    const run = runFor(req);
    const { stage, response } = req.body;
    requireThat(run.stage === stage && run.status === 'live', 409, 'The case stage changed. Refresh the session.');
    res.json({ response: validate(stage, response) });
  });
  app.get(apiPath + '/sessions/:sessionId/receipts/:eventId', (req, res) => {
    const run = runFor(req);
    const receipt = state.get('receipts', req.params.eventId);
    requireThat(receipt?.sessionId === run.id, 404, 'No receipt for this event.');
    res.json(receipt);
  });
  app.post(apiPath + '/sessions/:sessionId/events', (req, res) => {
    const event = req.body;
    const fingerprint = digest(JSON.stringify(event));
    const receipt = state.tx(() => {
      const run = runFor(req);
      const prior = state.get('receipts', event.id);
      if (prior) {
        requireThat(prior.sessionId === run.id && prior.fingerprint === fingerprint, 409, 'Event ID was reused for another operation.');
        return prior;
      }
      requireThat(event.sessionId === run.id && event.sequence === run.sequence + 1, 409,
        `Expected case event sequence ${run.sequence + 1}.`);
      const receipt = { id: event.id, sessionId: run.id, sequence: event.sequence, caseRevision: event.sequence, fingerprint };
      const { type, payload } = event;
      switch (type) {
        case 'session.started': run.status = 'live'; break;
        case 'session.paused': run.status = 'paused'; break;
        case 'session.resumed': run.status = 'live'; break;
        case 'session.ended': run.status = 'ended'; break;
        case 'session.reopened': {
          const stage = stages.get(payload.stage);
          requireThat(run.status !== 'ready' && run.stage === payload.fromStage && stage?.prompt,
            409, 'The case cannot reopen this round.');
          run.stage = stage.id;
          run.status = 'live';
          receipt.stage = describe(stage);
          break;
        }
        case 'prompt.closed':
          requireThat(run.stage === payload.stage, 409, 'Case prompt is stale.');
          break;
        case 'decision.accepted': {
          requireThat(run.stage === payload.stage, 409, 'Case prompt is stale.');
          const answer = validate(payload.stage, payload.response);
          receipt.decisionId = payload.decisionId;
          receipt.outcome = spec.evaluate(payload.stage, answer);
          break;
        }
        case 'stage.released': {
          const stage = stages.get(run.stage);
          requireThat(run.status === 'live' && stage.action?.id === payload.action, 409, 'This teaching action is unavailable.');
          run.stage = stage.action.next;
          receipt.stage = describe(stages.get(run.stage));
          break;
        }
        default: requireThat(false, 400, 'Unsupported case event.');
      }
      run.sequence = event.sequence;
      state.set('runs', run);
      return state.set('receipts', receipt);
    });
    res.json(receipt);
  });
  const hub = (path, options = {}) => remote(`${hubOrigin}/api/v1${path}`, {
    ...options, key, headers: { 'X-Case-Identity': identity, ...options.headers },
  }, config.fetchService);
  app.post(launchPath, async (req, res) => {
    let context;
    try {
      context = await hub('/launches/exchange', { method: 'POST', body: { code: req.body.code } });
    } catch (error) {
      if (!req.get('accept')?.includes('text/html')) throw error;
      return res.status(error.status || 503).type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1"><title>Case unavailable</title>
        <link rel="stylesheet" href="/case-assets/case.css"><main class="shell"><h1>Case unavailable</h1>
        <p>Close this window and open the simulation again to get a fresh connection.</p>
        <button id="close-case">Close case</button><p id="status" role="status"></p></main>
        <script type="module" src="/case-assets/case.mjs"></script></html>`);
    }
    const local = secret();
    const browserId = secret();
    const path = `${launchPath}/${context.sessionId}/${browserId}`;
    state.set('browsers', { id: digest(local), browserId, grant: context.grant, sessionId: context.sessionId, expires: Date.now() + 8 * 3600_000 });
    res.cookie(browserCookie, local, cookieOptions(origin, { path, maxAge: 8 * 3600_000 }));
    res.redirect(303, path);
  });
  app.get(launchPath + '/:sessionId/:browserId', (_req, res) => {
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(spec.title)} · CaSim</title>
      <link rel="stylesheet" href="/case-assets/case.css"><script type="module" src="/case-assets/case.mjs"></script></head>
      <body class="${escape(spec.theme)}"><div class="shell"><header><button id="close-case">Close case</button><span>${escape(spec.subject)}</span></header>
      <main id="case"><h1>${escape(spec.title)}</h1><p>Opening your session…</p></main><p id="status" role="status"></p></div></body></html>`);
  });
  async function mediate(req, res) {
    requireJsonWrite(req, origin);
    const token = cookie(req, browserCookie);
    const local = token && state.get('browsers', digest(token));
    requireThat(local?.sessionId === req.params.sessionId && local.browserId === req.params.browserId && local.expires > Date.now(),
      401, 'Return to CaSim to reopen this session.');
    res.json(await hub(`/case-context/${local.sessionId}`, {
      method: req.method, body: req.method === 'POST' ? req.body : undefined,
      headers: { 'X-Launch-Grant': local.grant },
    }));
  }
  app.get(launchPath + '/:sessionId/:browserId/view', mediate);
  app.post(launchPath + '/:sessionId/:browserId/view', mediate);
  finish(app);
  return { app, state, manifest, pruneBrowserGrants, close: () => { clearInterval(expiry); state.close(); } };
}

export function serveCase(spec, defaultPort) {
  const port = Number(process.env.PORT || defaultPort);
  const origin = serviceOrigin(process.env.CASE_ORIGIN || `http://localhost:${port}`, 'CASE_ORIGIN');
  const host = listenHost(origin, process.env.BIND_HOST);
  const version = process.env.CASE_VERSION || '1.0.0';
  const identity = process.env.CASE_IDENTITY || `${spec.id}@${version}`;
  const key = process.env.CASE_KEY;
  const config = { origin, version, identity, key, hubOrigin: process.env.HUB_ORIGIN || 'http://localhost:4100',
    database: process.env.CASE_DATABASE || `.data/${spec.id}-${version}.sqlite` };
  const { app } = createCase(spec, config);
  app.listen(port, host, () => console.log(`${spec.title} ${version} · ${origin}`));
}
