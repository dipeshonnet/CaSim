import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { secret } from '../lib/http.mjs';

const demo = process.argv.includes('--demo');
const signal = process.argv.includes('--signal');
const open = process.platform === 'win32' && process.argv.includes('--open');
const base = process.env.CASIM_RUN_DIR || (demo ? '.data/demo' : '.data/local');
const hubPort = Number(process.env.HUB_PORT || 4100);
const raptPort = Number(process.env.RAPT_PORT || 4101);
const signalPort = Number(process.env.SIGNAL_PORT || 4102);
const origin = `http://localhost:${hubPort}`;
const raptOrigin = `http://localhost:${raptPort}`;
const signalOrigin = `http://localhost:${signalPort}`;
const raptIdentity = 'rapt-flight-systems@1.0.0';
const signalIdentity = 'signal-station@1.0.0';

async function openNavigator() {
  const url = origin + '/#cases';
  try {
    const [code] = await once(spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
      stdio: 'ignore', windowsHide: true,
    }), 'exit');
    if (code === 0) return;
  } catch { /* Give the user the address if Windows cannot open it. */ }
  console.log(`Open ${url} in your browser.`);
}
if (open) {
  const health = await fetch(origin + '/api/v1/health', { signal: AbortSignal.timeout(1000), redirect: 'error' })
    .then(response => response.ok ? response.json() : null).catch(() => null);
  if (health?.ready === true && health.interfaceVersion === '1' && health.demo === demo) {
    await openNavigator();
    process.exit(0);
  }
}

mkdirSync(base, { recursive: true });
const localConfig = `${base}/local-config.json`;
if (!existsSync(localConfig)) {
  writeFileSync(localConfig, JSON.stringify({ password: secret(), raptKey: secret(), signalKey: secret() }), { flag: 'wx', mode: 0o600 });
}
const keys = JSON.parse(readFileSync(localConfig, 'utf8'));
const adminEmail = demo ? 'admin@casim.example' : (process.env.ADMIN_EMAIL || 'admin@casim.local');
const professorEmail = 'professor@casim.example';
const studentEmail = 'student@casim.example';
const apiBase = origin => `${origin}/releases/1.0.0/api/v1`;
const trusted = { [raptIdentity]: { apiBase: apiBase(raptOrigin), key: keys.raptKey } };
if (signal) trusted[signalIdentity] = { apiBase: apiBase(signalOrigin), key: keys.signalKey };
const children = [];
let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill();
}
function start(file, environment) {
  const child = spawn(process.execPath, [file], {
    env: { ...process.env, HUB_ORIGIN: origin, BIND_HOST: '127.0.0.1', ...environment }, stdio: 'inherit',
  });
  children.push(child);
  child.on('exit', (code, termination) => {
    if (!closing) { process.exitCode = code || (termination ? 1 : 0); stop(); }
  });
  return child;
}
const portFree = async port => {
  const { createServer } = await import('node:net');
  const server = createServer();
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  await new Promise(resolve => server.close(resolve));
};
await Promise.all([hubPort, raptPort, ...(signal ? [signalPort] : [])].map(portFree));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
start('cases/rapt/server.mjs', { PORT: raptPort, CASE_ORIGIN: raptOrigin, CASE_VERSION: '1.0.0', CASE_IDENTITY: raptIdentity,
  CASE_KEY: keys.raptKey, CASE_DATABASE: `${base}/rapt.sqlite` });
if (signal) start('cases/signal/server.mjs', { PORT: signalPort, CASE_ORIGIN: signalOrigin, CASE_VERSION: '1.0.0',
  CASE_IDENTITY: signalIdentity, CASE_KEY: keys.signalKey, CASE_DATABASE: `${base}/signal.sqlite` });
start('hub/server.mjs', {
  HUB_PORT: hubPort, HUB_DATABASE: `${base}/hub.sqlite`, ADMIN_EMAIL: adminEmail,
  ADMIN_PASSWORD: demo ? keys.password : (process.env.ADMIN_PASSWORD || keys.password),
  ADMIN_NAME: demo ? 'Alex Morgan' : (process.env.ADMIN_NAME || 'Platform administrator'),
  CASIM_LOCAL_MAILBOX: `${base}/mailbox`,
  TRUSTED_CASES: JSON.stringify(trusted),
  CASIM_DEMO_ACCOUNTS: demo ? JSON.stringify({ administrator: adminEmail, professor: professorEmail, student: studentEmail }) : '',
});
async function ready(url) {
  for (let attempt = 0; attempt < 40 && !closing; attempt++) {
    try { if ((await fetch(url)).ok) return; } catch { /* The service may still be binding its port. */ }
    await delay(250);
  }
  throw new Error(`The local service did not start at ${url}`);
}
try {
  await Promise.all([ready(origin + '/api/v1/health'), ready(raptOrigin + '/releases/1.0.0/launch'),
    ...(signal ? [ready(signalOrigin + '/releases/1.0.0/launch')] : [])]);
  if (demo && !existsSync(`${base}/fixture-ready`)) {
    const call = async (path, body, options = {}) => {
      const response = await fetch(origin + '/api/v1' + path, {
        method: options.method ?? (body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(options.cookie ? { Cookie: options.cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const out = await response.json();
      if (!response.ok) throw new Error(`Fixture call ${path} failed: ${out.error}`);
      return { out, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    };
    const { cookie } = await call('/auth/login',{ email: adminEmail, password: keys.password });
    const asAdmin = async (path, body, method) => (await call(path,body,{ cookie,method })).out;
    const work = await asAdmin('/home');
    const ensureUser = async (email,name,role) => work.users.find(item => item.email === email)
      ?? await asAdmin('/users',{ email,name,role,password:keys.password });
    const professor = await ensureUser(professorEmail,'Jordan Lee','professor');
    const students = await Promise.all([
      ensureUser(studentEmail,'Sam Rivera','student'),
      ensureUser('asha@casim.example','Asha Mehta','student'),
      ensureUser('noah@casim.example','Noah Bennett','student'),
      ensureUser('mina@casim.example','Mina Park','student'),
    ]);
    const ensureCourse = async (title,code) => work.courses.find(item => item.code === code) ??
      await asAdmin('/courses',{ title,code,term:'Spring 2027',section:'01' });
    const ethics = await ensureCourse('Business Ethics','ETH 301');
    const strategy = await ensureCourse('Decision Making and Strategy','MGT 410');
    let release = work.releases.find(item => item.caseId === 'rapt-flight-systems');
    if (!release) release = await asAdmin('/case-releases',{ identity:raptIdentity,apiBase:apiBase(raptOrigin) });
    if (!release.active) await asAdmin(`/case-releases/${release.id}/activate`,{});
    for (const course of [ethics,strategy]) {
      await asAdmin(`/courses/${course.id}/professors/${professor.id}`,{},'PUT');
      await asAdmin(`/courses/${course.id}/cases/${release.caseId}`,{},'PUT');
    }
    for (const student of students) await asAdmin(`/courses/${ethics.id}/students/${student.id}`,{},'PUT');
    await asAdmin(`/courses/${ethics.id}/teams`,{ teams:[
      { name:'Aster',capacity:4,members:students.slice(0,2).map(item => item.id) },
      { name:'Cedar',capacity:4,members:students.slice(2).map(item => item.id) },
    ] },'PUT');
    const demos = [
      { title:'Barracuda · Management briefing',mode:'demonstration',pacing:'manual' },
      { title:'Barracuda · Individual advice',mode:'individual',pacing:'independent' },
      { title:'Barracuda · Team exercise',mode:'team',pacing:'timed',method:'majority',roundSeconds:300 },
    ];
    for (const item of demos) if (!work.sessions.some(session => session.title === item.title)) {
      await asAdmin(`/courses/${ethics.id}/sessions`,{ ...item,caseId:release.caseId });
    }
    writeFileSync(`${base}/fixture-ready`, 'Fictional pilot data installed.\n');
  }
  console.log(demo ? `Open ${origin} and choose a fictional account.` : `Open ${origin}. Administrator: ${adminEmail}. Local settings: ${localConfig}`);
  if (open) await openNavigator();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  stop();
}
