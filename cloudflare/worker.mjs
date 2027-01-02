import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { createServer } from 'node:http';
import QRCode from 'qrcode';
import { createHub } from '../hub/server.mjs';
import { createCase } from '../case-runtime/server.mjs';
import { rapt } from '../cases/rapt/scenario.mjs';
import { signal } from '../cases/signal/scenario.mjs';
import { mailRelay } from '../lib/config.mjs';
import { remote, requireThat } from '../lib/http.mjs';
import caseScript from '../case-runtime/public/case.mjs';
import caseStyles from '../case-runtime/public/case.css';
import { durableStore } from './store.mjs';

const cases = [
  { name: 'rapt', binding: 'RAPT', spec: rapt },
  { name: 'signal', binding: 'SIGNAL', spec: signal },
];
const basePath = name => '/cases/' + name;
const caseIdentity = spec => spec.id + '@1.0.0';
const caseKey = (env, binding) => env[binding + '_CASE_KEY'];
const object = (env, binding) => env[binding].getByName('casim');
const caseFor = pathname => cases.find(({ name }) => pathname.startsWith(basePath(name) + '/'));
const minute = 60_000;

function serviceFetch(env, url, options) {
  const address = new URL(url);
  if (address.origin !== env.HUB_ORIGIN) return fetch(url, options);
  const service = caseFor(address.pathname);
  return object(env, service?.binding ?? 'HUB').fetch(new Request(url, options));
}

function verificationSender(env) {
  if (env.CASIM_MAIL_WEBHOOK) {
    const relay = mailRelay(env.CASIM_MAIL_WEBHOOK, env.CASIM_MAIL_KEY, false);
    return ({ email, code }) => remote(relay.url, {
      method: 'POST', key: relay.key, body: { email, code, template: 'casim_verify_email' },
    });
  }
  if (!env.CASIM_MAIL_FROM || !(env.CASIM_RESEND_API_KEY || env.CASIM_EMAIL)) return;
  return async ({ email, code }) => {
    const message = {
      to: email,
      subject: 'Your CaSim verification code',
      text: [
        'Enter this code on the CaSim invitation page to verify your email address:',
        code,
        'This code expires after 20 minutes. If you did not request it, you can ignore this email.',
      ].join('\n\n'),
    };
    try {
      let messageId;
      if (env.CASIM_RESEND_API_KEY) {
        const result = await remote('https://api.resend.com/emails', {
          method: 'POST',
          key: env.CASIM_RESEND_API_KEY,
          body: { ...message, from: `CaSim <${env.CASIM_MAIL_FROM}>` },
        });
        messageId = result.id;
      } else {
        const result = await env.CASIM_EMAIL.send({
          ...message, from: { email: env.CASIM_MAIL_FROM, name: 'CaSim' },
        });
        messageId = result.messageId;
      }
      requireThat(messageId, 503, 'The mail provider did not confirm receipt.');
      console.info('CaSim verification email accepted', messageId);
    } catch (error) {
      console.error('CaSim verification email failed', error.code ?? error.status ?? error.name);
      requireThat(false, 503, 'Email delivery is temporarily unavailable. Ask your instructor for help or try again later.');
    }
  };
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    const service = caseFor(pathname);
    if (service) return object(env, service.binding).fetch(request);
    if (pathname === '/case-assets/case.mjs' || pathname === '/case-assets/case.css') {
      const script = pathname.endsWith('.mjs');
      return new Response(request.method === 'HEAD' ? null : script ? caseScript : caseStyles, {
        headers: { 'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
          'X-Content-Type-Options': 'nosniff' },
      });
    }
    return object(env, 'HUB').fetch(request);
  },
};

class ApplicationObject extends DurableObject {
  async wakeAt(timestamp) {
    await this.ctx.blockConcurrencyWhile(async () => {
      const next = await this.ctx.storage.getAlarm();
      if (next === null || next > timestamp) await this.ctx.storage.setAlarm(timestamp);
    });
  }

  async fetch(request) {
    const { fetch } = await this.application;
    const changesData = request.method !== 'GET' && request.method !== 'HEAD';
    if (!changesData) return fetch(request);
    await this.wakeAt(Date.now() + this.recheckAfter);
    try {
      return await fetch(request);
    } finally {
      await this.wakeAt(Date.now() + this.recheckAfter);
    }
  }

  bridge(application) {
    const server = createServer(application.app);
    return { ...application, fetch: httpServerHandler(server).fetch };
  }
}

export class HubObject extends ApplicationObject {
  recheckAfter = 400;

  constructor(ctx, env) {
    super(ctx, env);
    this.application = ctx.blockConcurrencyWhile(async () => {
      const generated = Object.fromEntries(cases.map(({ name, binding, spec }) => [caseIdentity(spec), {
        key: caseKey(env, binding), apiBase: env.HUB_ORIGIN + basePath(name) + '/releases/1.0.0/api/v1',
      }]));
      return this.bridge(await createHub({
        origin: env.HUB_ORIGIN,
        store: durableStore(ctx.storage, true),
        trusted: { ...JSON.parse(env.TRUSTED_CASES || '{}'), ...generated },
        build: env.HUB_BUILD_ID,
        background: false,
        serveAssets: false,
        fetchService: (url, options) => serviceFetch(env, url, options),
        clientIp: req => req.get('cf-connecting-ip') || req.ip,
        invitationQr: async link => 'data:image/svg+xml;base64,' +
          Buffer.from(await QRCode.toString(link, { type: 'svg', width: 220 })).toString('base64'),
        supportEmail: env.CASIM_SUPPORT_EMAIL,
        admin: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, name: env.ADMIN_NAME },
        deliverVerification: verificationSender(env),
      }));
    });
  }

  async alarm() {
    const { db, tick, janitor, engine } = await this.application;
    await this.wakeAt(Date.now() + minute);
    janitor();
    await tick();
    let next = Date.now() + minute;
    for (const session of db.list('sessions')) {
      const event = engine.pending(session)[0];
      const deadline = session.status === 'live' && session.stages.at(-1)?.action?.timed
        ? session.rounds.at(-1)?.deadline : null;
      if (event) next = Math.min(next, event.nextAttempt);
      if (deadline != null && !event && !session.transition) next = Math.min(next, deadline);
    }
    await this.wakeAt(Math.max(Date.now() + this.recheckAfter, next));
  }
}

class CaseObject extends ApplicationObject {
  recheckAfter = minute;

  constructor(ctx, env, { name, spec, binding }) {
    super(ctx, env);
    this.application = ctx.blockConcurrencyWhile(async () => this.bridge(createCase(spec, {
      origin: env.HUB_ORIGIN,
      hubOrigin: env.HUB_ORIGIN,
      identity: caseIdentity(spec),
      version: '1.0.0',
      key: caseKey(env, binding),
      basePath: basePath(name),
      store: durableStore(ctx.storage),
      background: false,
      serveAssets: false,
      fetchService: (url, options) => serviceFetch(env, url, options),
    })));
  }

  async alarm() {
    const { state, pruneBrowserGrants } = await this.application;
    pruneBrowserGrants();
    const browsers = state.list('browsers');
    if (browsers.length) {
      const next = browsers.reduce((earliest, browser) => Math.min(earliest, browser.expires), Infinity);
      await this.wakeAt(next);
    }
  }
}

export class RaptObject extends CaseObject {
  constructor(ctx, env) { super(ctx, env, cases[0]); }
}

export class SignalObject extends CaseObject {
  constructor(ctx, env) { super(ctx, env, cases[1]); }
}
