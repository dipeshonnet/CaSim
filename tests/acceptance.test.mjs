import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { createHub } from '../hub/server.mjs';
import { createCase } from '../case-runtime/server.mjs';
import { rapt } from '../cases/rapt/scenario.mjs';
import { signal } from '../cases/signal/scenario.mjs';
import { digest, id, secret } from '../lib/http.mjs';

const password = 'Fictional fixture passphrase!';
const raptId = rapt.id;
const allMethods = ['representative', 'majority', 'unanimous', 'any_member'];
const options = ['pause_for_review', 'continue_separately', 'withdraw'];
const [pause, continueBid, withdraw] = options;
let time = Date.now();
const clock = () => time;
let temp, hub, hubListener, config, origin, primary, upgraded, second, incompatible;
let admin, professor, other, course, otherCourse, release, alternate, students, mail = [];
const startServer = async (app, port = 0) => {
  const server = app.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
};
const stopServer = server => new Promise((resolve,reject) => {
  if (!server?.listening) return resolve();
  server.close(error => error ? reject(error) : resolve());
  server.closeAllConnections?.();
});
async function reserve() {
  const server = createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const { port } = server.address();
  await stopServer(server);
  return { port, origin:`http://127.0.0.1:${port}` };
}
async function independentCase(spec, version) {
  const { port, origin } = await reserve();
  const setup = { origin, hubOrigin: config?.origin ?? hubOrigin, version, identity:`${spec.id}@${version}`,
    key:secret(), database:join(temp,`${spec.id}-${version}.sqlite`) };
  const service = createCase(spec,setup);
  const server = await startServer(service.app,port);
  return { setup, ...service, server, port };
}
let hubOrigin;
async function http(path, { body, auth, method, expected, target, headers } = {}) {
  const response = await fetch((target ?? origin + '/api/v1') + path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'), redirect:'manual',
    headers: { 'Content-Type':'application/json',...(auth ? { Cookie:auth } : {}),...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const mime = response.headers.get('content-type');
  const result = mime?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  if (expected) assert.equal(response.status,expected,`${method ?? 'request'} ${path}: ${result.error ?? ''}`);
  else assert.ok(response.ok,`${path} returned ${response.status}: ${result.error ?? ''}`);
  return { result, cookie:response.headers.get('set-cookie')?.split(';')[0], location:response.headers.get('location') };
}
const get = async (auth,path,status) => (await http(path,{ auth,expected:status })).result;
const post = async (auth,path,body = {},status) => (await http(path,{ auth,body,expected:status })).result;
const put = async (auth,path,body = {},status) => (await http(path,{ auth,body,method:'PUT',expected:status })).result;
const drop = async (auth,path,status) => (await http(path,{ auth,body:{},method:'DELETE',expected:status })).result;
const signIn = async email => (await http('/auth/login',{ body:{ email,password } })).cookie;
async function makeUser(name, role, custom) {
  const email = custom ?? `${name.toLowerCase().replaceAll(' ','-')}@fixture.example`;
  const user = await post(admin,'/users',{ name,email,role,password });
  return { ...user, auth:await signIn(email) };
}
const register = (entry, upgrade = false, expected) => post(admin,'/case-releases',{
  identity:entry.setup.identity,apiBase:entry.manifest.apiBase,upgrade,
},expected);
const selectCase = (courseId, caseId) => put(admin,`/courses/${courseId}/cases/${caseId}`);
const activate = item => post(admin,`/case-releases/${item.id}/activate`);
const context = (session, auth=professor.auth) => get(auth,`/sessions/${session.id}/context`);
const report = session => get(professor.auth,`/sessions/${session.id}/history`);
const create = (mode='demonstration', pacing='manual', method, extra={}) => post(professor.auth,`/courses/${course.id}/sessions`,
  { caseId:raptId, mode,pacing,method,roundSeconds:30,...extra });
const action = async (session, action, extra={}, expected) => {
  const state = await context(session);
  return post(professor.auth,`/sessions/${session.id}/actions`,{
    action,revision:state.revision,caseRevision:state.caseRevision,requestId:id(),...extra,
  },expected);
};
const answer = (choice, explanation='Evidence warrants investigation.') => ({
  choice,explanation,safeguards:'Restrict document access and protect anyone who raised a concern.',
});
const submit = async (session,choice,auth=professor.auth,extra={},status) => {
  const state = await context(session,auth);
  return post(auth,`/sessions/${session.id}/decisions`,{
    promptId:state.promptId,requestId:id(),confirm:true,response:answer(choice),...extra,
  },status);
};
const waitEvents = () => hub.engine.tick();
const project = session => get(professor.auth,`/sessions/${session.id}/projection`);
async function launch(session, auth, view, forCase = primary) {
  const launch = await post(auth,`/sessions/${session.id}/launch`,{ view });
  assert.equal(launch.url,forCase.manifest.launchUrl);
  const response = await fetch(launch.url,{
    method:'POST',redirect:'manual',headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
    body:new URLSearchParams({ code:launch.code }),
  });
  assert.equal(response.status,303,await response.clone().text());
  const location = response.headers.get('location');
  const target = forCase.setup.origin + location;
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const page = await fetch(target,{ headers:{ Cookie:cookie } });
  assert.equal(page.status,200);
  assert.match(await page.text(),new RegExp(forCase.manifest.title));
  const state = (await http('/view',{ target,auth:cookie })).result;
  return { launch,target,cookie,state };
}
async function exportSnapshot(visibility, session) {
  const snapshot = await post(professor.auth,`/courses/${course.id}/exports`,{ filters:{ sessionId:session.id,mode:'team' },visibility });
  const files = {};
  for (const format of ['xlsx','pdf']) files[format] = await get(professor.auth,`/exports/${snapshot.id}?format=${format}`);
  return { snapshot, files };
}
const workbook = async (heading,rows) => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Import');
  sheet.addRow(heading);
  sheet.addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
};

before(async () => {
  mkdirSync('.data',{ recursive:true });
  temp = mkdtempSync(join('.data','acceptance-'));
  const reserved = await reserve();
  hubOrigin = reserved.origin;
  origin = hubOrigin;
  primary = await independentCase(rapt,'1.0.0');
  upgraded = await independentCase(rapt,'1.1.0');
  second = await independentCase(signal,'1.0.0');
  incompatible = await independentCase({ ...signal,id:'invalid-candidate' },'1.0.0');
  const manifestPath = new URL(incompatible.manifest.apiBase).pathname + '/manifest';
  await stopServer(incompatible.server);
  const { default: express } = await import('express');
  const bad = express();
  bad.get(manifestPath,(_req,res) => res.json({ ...incompatible.manifest,interfaceVersion:'2' }));
  bad.get(manifestPath.replace('manifest','health'),(_req,res) => res.json({ ready:true,identity:incompatible.setup.identity,version:'1.0.0' }));
  incompatible.server = await startServer(bad,incompatible.port);
  config = {
    origin,clock,tickMs:2_147_000_000,build:'acceptance-hub-build',
    supportEmail:'support@fixture.example',
    database:join(temp,'hub.sqlite'),admin:{ email:'admin@fixture.example',name:'Test Administrator',password },
    deliverVerification: message => { mail.push(message); },
    trusted:Object.fromEntries([primary,upgraded,second,incompatible].map(service =>
      [service.setup.identity,{ key:service.setup.key,apiBase:service.manifest.apiBase }])),
  };
  hub = await createHub(config);
  hubListener = await startServer(hub.app,reserved.port);
  admin = await signIn(config.admin.email);
});
after(async () => {
  for (const service of [primary,upgraded,second,incompatible]) {
    if (!service) continue;
    await stopServer(service.server);
    service.close();
  }
  await stopServer(hubListener);
  hub?.close();
});

test('P1 — independent registry verifies Rapt, rejects duplicates and incompatible contracts', async () => {
  assert.deepEqual((await get(admin,'/home')).courses,[]);
  assert.equal((await get(admin,'/home')).supportEmail,config.supportEmail);
  assert.equal((await get(admin,'/health')).build,'acceptance-hub-build');
  release = await register(primary);
  assert.equal(release.status,'testing');
  assert.equal(release.active,false);
  assert.equal(release.learningObjective,rapt.learningObjective);
  await register(primary,false,409);
  await register(incompatible,false,422);
  await post(admin,'/case-releases',{ identity:'fake',apiBase:'http://127.0.0.1:9' },422);
  assert.equal((await get(admin,'/home')).releases.length,1);
  await activate(release);
  const { learningObjective, ...legacyRelease } = hub.db.get('releases',release.id);
  hub.db.set('releases',legacyRelease);
  assert.equal((await post(admin,`/case-releases/${release.id}/verify`)).learningObjective,learningObjective);
});
test('P2 — two courses, separate professors, shared student and audited access changes', async () => {
  professor = await makeUser('Jordan Lee','professor');
  other = await makeUser('Taylor Reed','professor');
  students = await Promise.all(['Sam Rivera','Mina Park','Noah Bennett','Asha Mehta','Devi Singh','Terry Hall']
    .map(name => makeUser(name,'student')));
  course = await post(admin,'/courses',{ code:'ETH 301',title:'Business Ethics',term:'Spring 2027' });
  otherCourse = await post(admin,'/courses',{ code:'MGT 220',title:'Decision Making',term:'Spring 2027' });
  await put(admin,`/courses/${course.id}/professors/${professor.id}`);
  await put(admin,`/courses/${otherCourse.id}/professors/${other.id}`);
  await selectCase(course.id,raptId);
  await selectCase(otherCourse.id,raptId);
  await put(professor.auth,`/courses/${course.id}/students/${students[0].id}`);
  await put(other.auth,`/courses/${otherCourse.id}/students/${students[0].id}`);
  await drop(other.auth,`/courses/${otherCourse.id}/students/${students[0].id}`);
  assert.equal((await get(students[0].auth,'/home')).courses.length,1);
  assert.equal((await get(students[0].auth,'/home')).supportEmail,undefined);
  assert.equal((await get(professor.auth,'/home')).supportEmail,undefined);
  assert.equal((await get(students[0].auth,'/home')).releases[0].learningObjective,rapt.learningObjective);
  await put(other.auth,`/courses/${otherCourse.id}/students/${students[0].id}`);
  assert.equal((await get(students[0].auth,'/home')).courses.length,2);
  assert.equal((await get(professor.auth,'/home')).courses[0].id,course.id);
  await get(other.auth,`/courses/${course.id}`,403);
  await get(professor.auth,`/courses/${otherCourse.id}/reports`,403);
  await post(professor.auth,'/case-releases',{},403);
  await drop(professor.auth,`/courses/${course.id}/cases/${raptId}`);
  assert.deepEqual((await get(other.auth,`/courses/${otherCourse.id}`)).cases,[raptId]);
  await selectCase(course.id,raptId);
  assert.ok((await get(admin,'/operations')).audit.some(item => item.action === 'roster.remove'));
});
test('Browser writes require JSON and reject a foreign origin even with an authorization header', async () => {
  const headers = { Origin:'https://other.example',Authorization:'Bearer fixture' };
  await http('/auth/logout',{ auth:admin,body:{},headers,expected:403 });
  await get(admin,'/home',200);
  await http('/auth/logout',{ auth:admin,body:{},headers:{ 'Content-Type':'text/plain',Authorization:'Bearer fixture' },expected:415 });
  await get(admin,'/home',200);
  const login = await http('/auth/login',{ body:{ email:config.admin.email,password },headers:{ Origin:origin } });
  await http('/auth/logout',{ auth:login.cookie,body:{},headers:{ Origin:origin },expected:200 });
});
test('P3 — full demonstration, all nine recommendations, pause/resume, handoff and private guide', async () => {
  for (const firstChoice of options) for (const finalChoice of options) {
    const demo = await create();
    await action(demo,'start');
    const view = await project(demo);
    assert.equal(view.timeline.length,2);
    assert.doesNotMatch(JSON.stringify(view),/three pages marked private|Private facilitator guide|respondents/i);
    if (firstChoice === pause && finalChoice === pause) {
      const projection = await launch(demo,professor.auth,'projection');
      const teacherCase = await launch(demo,professor.auth,'professor');
      assert.equal(projection.state.audience,'projection');
      assert.equal(teacherCase.state.audience,'professor');
      const browser = { target:teacherCase.target,auth:teacherCase.cookie };
      await http('/view',{ ...browser,body:{},headers:{ Origin:origin },expected:403 });
      await http('/view',{ ...browser,body:{},headers:{ 'Content-Type':'application/x-www-form-urlencoded' },expected:415 });
      const path = `/sessions/${demo.id}/launch`;
      const pending = await post(professor.auth,path,{ view:'professor' });
      const identity = primary.setup.identity;
      const approved = config.trusted[identity];
      try {
        delete config.trusted[identity];
        await post(professor.auth,path,{ view:'professor' },503);
        config.trusted[identity] = { ...approved,apiBase:second.manifest.apiBase };
        await http('/view',{ ...browser,expected:503 });
        await http('/launches/exchange',{ body:{ code:pending.code },expected:503,
          headers:{ Authorization:`Bearer ${approved.key}`,'X-Case-Identity':identity } });
      } finally {
        config.trusted[identity] = approved;
      }
      assert.equal((await http('/view',browser)).result.audience,'professor');
      assert.match((await get(professor.auth,`/sessions/${demo.id}/guide`)).guide[0],/Barry/);
      await get(students[0].auth,`/sessions/${demo.id}/guide`,403);
      await action(demo,'pause');
      await submit(demo,firstChoice,professor.auth,{},409);
      await action(demo,'resume');
      await post(students[0].auth,`/sessions/${demo.id}/actions`,{ action:'pause' },403);
      const replay = await fetch(projection.launch.url,{ method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({ code:projection.launch.code }) });
      assert.equal(replay.status,401);
    }
    const accepted = await submit(demo,firstChoice);
    await waitEvents();
    assert.ok(accepted.accepted);
    assert.equal((await context(demo)).stage.id,'initial_advice');
    await action(demo,'reveal_tanya_report');
    assert.equal((await project(demo)).stage.id,'revised_advice');
    await submit(demo,finalChoice);
    await waitEvents();
    await action(demo,'show_simulated_outcomes');
    const outcome = (await project(demo)).projectionOutcome;
    assert.equal(outcome.key,finalChoice);
    assert.ok(outcome.business && outcome.reputation && outcome.ethics);
    assert.equal(outcome.score,null);
    await action(demo,'open_discussion');
    assert.equal((await project(demo)).stage.discussion.length,4);
    await action(demo,'end');
    const saved = await report(demo);
    assert.deepEqual(saved.rows[0].decisions.map(item => item.choiceId),[firstChoice,finalChoice]);
    assert.equal(saved.change.changed,Number(firstChoice !== finalChoice));
  }
});
test('P4 — seven-row import, workbook parity, QR invitation and private individual reconnect', async () => {
  const rosterRows = [
    [students[1].name,students[1].email,'0042'],[students[2].name,students[2].email,'0043'],
    ['Carey Fox','carey@fixture.example','0044'],['Morgan Bell','morgan@fixture.example','0045'],
    [students[0].name,students[0].email,'0041'],[students[1].name,students[1].email,'0042'],['Invalid Row','','0046'],
  ];
  const heading = ['full_name','email','student_id'];
  const csv = Buffer.from([heading,...rosterRows].map(row => row.join(',')).join('\n')).toString('base64');
  const preview = await post(professor.auth,`/courses/${course.id}/imports`,{ filename:'roster.csv',content:csv });
  assert.deepEqual(preview.rows.map(row => row.status), ['enrol','enrol','invite','invite','already enrolled','duplicate','error']);
  assert.equal(preview.rows[0].data.student_id,'0042');
  const result = await post(professor.auth,`/imports/${preview.id}/confirm`);
  assert.equal(result.enrolled,2);
  assert.equal(result.invited,2);
  assert.equal((await post(professor.auth,`/imports/${preview.id}/confirm`)).invitations.length,0);
  const xlsx = await post(professor.auth,`/courses/${course.id}/imports`,{ filename:'same.xlsx',content:await workbook(heading,rosterRows) });
  assert.deepEqual(xlsx.rows.map(row => row.status),['already enrolled','already enrolled','already invited','already invited','already enrolled','duplicate','error']);
  const shared = await post(professor.auth,`/courses/${course.id}/invitations`,{ days:7 });
  assert.match(shared.qr,/^data:image\/png;base64,/);
  const token = new URL(shared.link).searchParams.get('invite');
  await post(undefined,'/invitations/verify-email',{ token,email:'carey@fixture.example' });
  const registration = await http('/invitations/register',{ body:{ token,email:'carey@fixture.example',name:'Carey Fox',password,code:mail.at(-1).code } });
  assert.equal(registration.result.courseId,course.id);
  const personal = new URL(result.invitations[0].link).searchParams.get('invite');
  await post(registration.cookie,'/invitations/accept',{ token:personal });
  assert.equal((await get(professor.auth,`/courses/${course.id}`)).roster.filter(item => item.user.email === 'carey@fixture.example').length,1);
  await drop(professor.auth,`/courses/${course.id}/invitations/${shared.invite.id}`);
  await post(registration.cookie,'/invitations/accept',{ token },404);
  const individual = await create('individual','independent');
  await action(individual,'start');
  const first = await launch(individual,students[0].auth,'participant');
  await submit(individual,pause,students[0].auth);
  await submit(individual,continueBid,students[1].auth);
  await waitEvents();
  assert.equal((await context(individual,students[0].auth)).waiting,true);
  await action(individual,'reveal_tanya_report',{},409);
  await action(individual,'reveal_tanya_report',{confirm:true});
  await submit(individual,withdraw,students[0].auth);
  await submit(individual,pause,students[1].auth);
  await waitEvents();
  const reconnect = (await http('/view',{ target:first.target,auth:first.cookie })).result;
  assert.equal(reconnect.ownHistory.at(-1).outcome.key,withdraw);
  assert.equal((await context(individual,students[1].auth)).ownHistory.at(-1).outcome.key,pause);
  assert.ok(!JSON.stringify(reconnect).includes(students[1].name));
  assert.equal((await context(individual)).joined,1);
  await drop(professor.auth,`/courses/${course.id}/students/${students[0].id}`);
  await http('/view',{ target:first.target,auth:first.cookie,expected:403 });
  await put(professor.auth,`/courses/${course.id}/students/${students[0].id}`);
  await action(individual,'end',{confirm:true});
  const late = (await get(professor.auth,`/courses/${course.id}`)).roster.find(item => item.user.email === 'carey@fixture.example');
  await drop(professor.auth,`/courses/${course.id}/students/${late.userId}`);
});
test('P5 — team allocation, workbook conflicts, roster snapshots and collective decisions', async () => {
  for (const student of students) await put(professor.auth,`/courses/${course.id}/students/${student.id}`);
  const random = await post(professor.auth,`/courses/${course.id}/random-teams`,{count:4});
  assert.deepEqual(random.teams.map(team => team.members.length),[2,2,1,1]);
  assert.equal(new Set(random.teams.flatMap(team => team.members)).size,6);
  const bad = await post(professor.auth,`/courses/${course.id}/imports`,{
    filename:'teams.xlsx',kind:'teams',content:await workbook(['email','team_name'],[[students[0].email,'Atlas'],[students[0].email,'Bay']]),
  });
  assert.deepEqual(bad.rows.map(row => row.status),['error','error']);
  await post(professor.auth,`/imports/${bad.id}/confirm`,{},422);
  const good = await post(professor.auth,`/courses/${course.id}/imports`,{
    filename:'teams.xlsx',kind:'teams',content:await workbook(['email','team_name'],students.map(person => [person.email,'Tern'])),
  });
  await post(professor.auth,`/imports/${good.id}/confirm`);
  await post(professor.auth,`/imports/${good.id}/confirm`);
  const groups = (await get(professor.auth,`/courses/${course.id}`)).teams;
  assert.equal(groups.length,1);
  assert.equal(groups[0].members.length,6);
  const draft = await create('team','manual','any_member');
  await put(professor.auth,`/sessions/${draft.id}/teams`,{ revision:0,selectionOpen:true,teams:[
    { name:'Atlas',capacity:1,members:[] }, { name:'Bay',capacity:5,members:[] },
  ] });
  const view = await get(students[0].auth,`/courses/${course.id}`);
  const lastSeat = view.sessions.find(item => item.id === draft.id).teams[0].id;
  await put(students[0].auth,`/sessions/${draft.id}/my-team`,{teamId:lastSeat});
  await put(students[1].auth,`/sessions/${draft.id}/my-team`,{teamId:lastSeat},409);
  const temporary = await context(draft);
  const temporaryTeams = temporary.teams.map((team,index) => index ? { ...team,members:students.slice(1).map(item => item.id) } : team);
  await put(professor.auth,`/sessions/${draft.id}/teams`,{ revision:temporary.revision,teams:temporaryTeams });
  await action(draft,'start');
  assert.deepEqual((await context(draft)).respondents.map(item => item.label),['Atlas','Bay']);
  await submit(draft,pause,students[0].auth);
  await submit(draft,withdraw,students[1].auth);
  await waitEvents();
  await action(draft,'end');
  for (const method of allMethods) {
    const run = await create('team','manual',method);
    await action(run,'start');
    const original = await context(run);
    assert.equal(original.respondents[0].members.length,6);
    const cmds = students.map(person => ({ auth:person.auth, promptId:original.promptId }));
    if (method === 'any_member') {
      const [a,b] = await Promise.all([submit(run,pause,students[0].auth),submit(run,withdraw,students[1].auth)]);
      assert.equal(a.decisionId,b.decisionId);
    } else if (method === 'representative') {
      await submit(run,pause,students[1].auth,{},403);
      await put(students[0].auth,`/sessions/${run.id}/drafts`,{
        version:0,promptId:original.promptId,requestId:id(),response:answer(pause),
      });
      await action(run,'representative',{ respondentId:original.respondents[0].id,studentId:students[1].id });
      assert.equal((await context(run,students[1].auth)).sharedDraft.response.choice,pause);
      await submit(run,pause,students[1].auth);
    } else {
      const propose = (person,choice,additional={}) => post(person.auth,`/sessions/${run.id}/proposals`,
        { promptId:original.promptId,requestId:id(),response:answer(choice),...additional });
      await propose(students[0],pause);
      await propose(students[1],continueBid);
      await propose(students[2],withdraw);
      const [a,b,c] = (await context(run,students[0].auth)).proposals;
      const vote = (index,proposal,version = proposal.version,expected) => put(cmds[index].auth,`/proposals/${proposal.id}/vote`,
        { sessionId:run.id,requestId:id(),promptId:cmds[index].promptId,version },expected);
      if (method === 'majority') {
        await vote(0,a); await vote(1,a); await vote(2,a); await vote(3,b); await vote(4,b); await vote(5,c);
        assert.equal((await context(run)).accepted,0);
        assert.ok((await vote(3,a)).accepted);
      } else {
        await vote(0,a);
        await propose(students[0],pause,{ proposalId:a.id,version:1 });
        await vote(0,a,1,409);
        for (let i=0;i<5;i++) await vote(i,a,2);
        assert.equal((await context(run)).accepted,0);
        assert.ok((await vote(5,a,2)).accepted);
      }
    }
    await waitEvents();
    assert.equal((await context(run)).accepted,1);
    assert.equal(hub.db.get('sessions',run.id).events.filter(item => item.type === 'decision.accepted').length,1);
    await action(run,'end');
  }
  assert.equal((await get(professor.auth,`/courses/${course.id}`)).teams[0].name,'Tern');
});
test('P5 — the same six teams each produce one response under all four submission methods', async () => {
  await put(professor.auth,`/courses/${course.id}/teams`,{ teams:students.map((person,index) =>
    ({ name:`Pilot team ${index+1}`,members:[person.id] })) });
  for(const method of allMethods) {
    const run = await create('team','manual',method);
    await action(run,'start');
    const { promptId, eligible } = await context(run);
    assert.equal(eligible,6);
    for(const person of students) {
      if(['majority','unanimous'].includes(method)) {
        await post(person.auth,`/sessions/${run.id}/proposals`,{ promptId,requestId:id(),response:answer(pause) });
        const [proposal] = (await context(run,person.auth)).proposals;
        await put(person.auth,`/sessions/${run.id}/votes`,{ promptId,requestId:id(),version:proposal.version,proposalId:proposal.id });
      } else await submit(run,pause,person.auth);
    }
    await waitEvents();
    assert.equal((await context(run)).accepted,6);
    assert.equal(hub.db.get('sessions',run.id).events.filter(item=>item.type==='decision.accepted').length,6);
    await action(run,'end');
  }
});
test('P6 — four pacing modes across four team submission rules, pause clocks and missed deadlines', async () => {
  await put(professor.auth,`/courses/${course.id}/teams`,{ teams:[
    { name:'North',members:students.slice(0,3).map(item => item.id) },{ name:'South',members:students.slice(3).map(item => item.id) },
  ] });
  for (const mode of ['manual','automatic','timed','independent']) for (const method of allMethods) {
    const run = await create('team',mode,method);
    await action(run,'start');
    const initial = await context(run);
    assert.equal(initial.stage.id,'initial_advice');
    assert.equal(initial.eligible,2);
    const finalise = async (persons,choice) => {
      if (['representative','any_member'].includes(method)) return submit(run,choice,persons[0].auth);
      const view = await context(run,persons[0].auth);
      await post(persons[0].auth,`/sessions/${run.id}/proposals`,{ promptId:view.promptId, requestId:id(),response:answer(choice) });
      const [proposal] = (await context(run,persons[0].auth)).proposals;
      for (const person of persons.slice(0,method === 'majority' ? 2 : 3)) await put(person.auth,`/sessions/${run.id}/votes`,{
        promptId:view.promptId,requestId:id(),proposalId:proposal.id,version:proposal.version,
      });
    };
    await finalise(students.slice(0,3),pause);
    await waitEvents();
    assert.equal((await context(run)).stage.id,'initial_advice');
    assert.doesNotMatch(JSON.stringify(await context(run,students[0].auth)),/Tanya raises a concern/);
    if (mode === 'timed') {
      time += 10_000;
      await action(run,'pause');
      assert.equal((await context(run)).remainingMs,20_000);
      time += 90_000;
      await waitEvents();
      assert.equal((await context(run)).status,'paused');
      await action(run,'resume');
      time += 20_000;
      await waitEvents();
      const round = hub.db.get('sessions',run.id).rounds[0];
      assert.equal(Object.values(round.submissions).filter(item => item.status === 'missing').length,1);
      await submit(run,continueBid,students[3].auth,{promptId:initial.promptId},409);
    } else {
      await finalise(students.slice(3),continueBid);
      await waitEvents();
      if (mode !== 'automatic') {
        assert.equal((await context(run)).stage.id,'initial_advice');
        await action(run,'reveal_tanya_report');
      }
    }
    assert.equal((await context(run)).stage.id,'revised_advice');
    await finalise(students.slice(0,3),withdraw);
    await waitEvents();
    const own = await context(run,students[0].auth);
    assert.equal(own.ownHistory.at(-1).outcome?.key,mode === 'independent' ? withdraw : undefined);
    await action(run,'end',{confirm:true});
  }
});
test('A professor can reopen an ended round for missing responses after a case outage', async () => {
  const run = await create('individual','timed');
  await action(run,'start');
  const initial = await context(run);
  const [present,late] = students;
  const browser = await launch(run,late.auth,'participant');
  const recorded = await submit(run,pause,present.auth);
  time += 5_000;
  await action(run,'pause');
  time += 10_000;
  await action(run,'end',{confirm:true});
  const ended = await context(run);
  assert.equal(ended.reopenRound.missing,initial.eligible - 1);
  assert.equal((await context(run,late.auth)).canSubmit,false);
  const command = { action:'reopen',revision:ended.revision,requestId:id() };
  const path = `/sessions/${run.id}/actions`;
  await post(late.auth,path,command,403);
  await stopServer(primary.server);
  try {
    await post(professor.auth,path,command);
    await post(professor.auth,path,command);
    const pending = await context(run);
    assert.equal(pending.status,'ended');
    assert.equal(pending.reopening,true);
    assert.equal(pending.pendingEvents,1);
    assert.equal((await context(run,late.auth)).canSubmit,false);
  } finally {
    primary.server = await startServer(primary.app,primary.port);
  }
  time += 60_000;
  await action(run,'retry');
  const reopened = await context(run);
  assert.equal(reopened.status,'live');
  assert.equal(reopened.ended,null);
  assert.equal(reopened.promptId,initial.promptId);
  assert.equal(reopened.deadline - time,30_000);
  assert.equal(reopened.accepted,1);
  assert.equal(reopened.missing,0);
  assert.equal((await context(run,present.auth)).canSubmit,false);
  const lateView = (await http('/view',{target:browser.target,auth:browser.cookie})).result;
  assert.equal(lateView.canSubmit,true);
  assert.deepEqual(lateView.ownHistory,[]);
  time += 2_000;
  await http('/view',{target:browser.target,auth:browser.cookie,body:{
    type:'submit',promptId:lateView.promptId,requestId:id(),confirm:true,response:answer(continueBid),
  }});
  await waitEvents();
  const history = await report(run);
  assert.equal(history.rows.find(row => row.label === late.name).decisions[0].elapsedSeconds,7);
  assert.equal((await context(run,present.auth)).ownHistory[0].id,recorded.decisionId);
  assert.equal(history.participation[0].submitted,2);
  await action(run,'end',{confirm:true});
});

test('Reopening rolls back unused stages and preserves work in the reopened round', async () => {
  const run = await create('team','timed','any_member');
  const [north,south] = [students[0],students[3]];
  await action(run,'start');
  const initial = await context(run);
  const draftPath = `/sessions/${run.id}/drafts`;
  const draft = { promptId:initial.promptId,requestId:id(),version:0,response:answer(continueBid) };
  await put(south.auth,draftPath,draft);
  await submit(run,pause,north.auth);
  await waitEvents();
  time += 30_000;
  await waitEvents();
  const advanced = await context(run);
  assert.equal(advanced.stage.id,'revised_advice');
  assert.equal(advanced.reopenRound.missing,1);
  await action(run,'reopen');
  assert.equal((await context(run)).promptId,initial.promptId);
  assert.equal((await context(run,south.auth)).sharedDraft.response.choice,continueBid);
  await submit(run,withdraw,south.auth,{promptId:advanced.promptId},409);
  await action(run,'reveal_tanya_report',{confirm:true});
  const next = await context(run);
  assert.notEqual(next.promptId,advanced.promptId);
  await put(north.auth,draftPath,{ ...draft,promptId:next.promptId,requestId:id() });
  assert.equal((await context(run)).reopenRound,null);
  await action(run,'reopen',{},409);
  await submit(run,pause,north.auth);
  await waitEvents();
  await action(run,'show_simulated_outcomes',{confirm:true});
  await action(run,'open_discussion');
  const discussion = await context(run);
  await post(professor.auth,`/sessions/${run.id}/comparisons`,{ action:'release',visibility:'anonymous',revision:discussion.revision });
  await action(run,'end');
  await action(run,'reopen');
  const reopened = await context(run);
  assert.equal(reopened.status,'live');
  assert.equal(reopened.promptId,next.promptId);
  assert.equal(reopened.comparison,undefined);
  assert.equal((await context(run,south.auth)).canSubmit,true);
  await submit(run,withdraw,south.auth);
  await waitEvents();
  await action(run,'end');
  assert.equal((await context(run)).reopenRound,null);
});

test('P7 — six-team 40% comparison and reconciled named/anonymous Excel and PDF snapshots', async () => {
  const teams = students.map((person,index) => ({ name:`Secret Team ${index + 1}`,members:[person.id] }));
  await put(professor.auth,`/courses/${course.id}/teams`,{ teams });
  const run = await create('team','manual','any_member',{title:'Six-team reporting exercise'});
  await action(run,'start');
  const first = [continueBid,pause,continueBid,continueBid,pause];
  const final = [pause,pause,withdraw,continueBid,pause,continueBid];
  for(let i=0;i<first.length;i++) await submit(run,first[i],students[i].auth);
  await waitEvents();
  await action(run,'reveal_tanya_report',{confirm:true});
  for(let i=0;i<final.length;i++) await submit(run,final[i],students[i].auth);
  await waitEvents();
  await action(run,'show_simulated_outcomes');
  await action(run,'open_discussion');
  const privateReport = await report(run);
  assert.equal(privateReport.participation[0].submitted,5);
  assert.equal(privateReport.participation[1].submitted,6);
  assert.deepEqual(Object.values(privateReport.participation[1].distribution).sort(),[1,2,3]);
  assert.deepEqual([privateReport.change.changed,privateReport.change.matched,privateReport.change.percent],[2,5,40]);
  for (const visibility of ['anonymous','named']) {
    const publish = () => post(professor.auth,`/sessions/${run.id}/comparisons`,{
      action:'release',visibility,revision:hub.db.get('sessions',run.id).revision,confirm:visibility === 'named',
    });
    const released = await publish();
    assert.equal((await project(run)).comparison.change.percent,40);
    assert.equal(released.report.rows[0].label,visibility === 'anonymous' ? 'Team A' : 'Secret Team 1');
    assert.doesNotMatch(JSON.stringify(released),/Evidence warrants investigation|authorId|studentId|Private facilitator guide/);
    const result = await exportSnapshot(visibility,run);
    assert.equal(result.snapshot.snapshot.reports[0].change.percent,40);
    assert.equal(result.files.pdf.subarray(0,4).toString(),'%PDF');
    const spreadsheet = new ExcelJS.Workbook();
    await spreadsheet.xlsx.load(result.files.xlsx);
    assert.deepEqual(spreadsheet.worksheets.map(sheet => sheet.name),['Summary','Participation','Decisions','Case metrics']);
    const values = JSON.stringify(spreadsheet.worksheets.map(sheet => sheet.getSheetValues()));
    assert.match(values,/2 of 5 \(40%\)/);
    assert.equal(values.includes('Secret Team'),visibility === 'named');
    assert.doesNotMatch(values,/Sam Rivera|@fixture.example|Evidence warrants investigation/);
    const output = process.env.CASIM_EVIDENCE_DIR;
    if (output) {
      for (const format of ['xlsx','pdf']) {
        const path = join(output,format);
        mkdirSync(path,{recursive:true});
        writeFileSync(join(path,`rapt-${visibility}.${format}`),result.files[format]);
      }
    }
  }
  await post(professor.auth,`/sessions/${run.id}/comparisons`,{ action:'hide',revision:hub.db.get('sessions',run.id).revision });
  assert.equal((await project(run)).comparison,undefined);
  await action(run,'end');
  await get(other.auth,`/sessions/${run.id}/history`,403);
});
test('P8 — Signal Station in every mode, zero versus missing, Rapt upgrade/outage and backup restore', async () => {
  const old = await create('demonstration','timed',undefined,{title:'Rapt pinned release'});
  await action(old,'start');
  const commandState = await context(old);
  const command = { promptId:commandState.promptId,requestId:id(),confirm:true,response:answer(pause) };
  const first = await post(professor.auth,`/sessions/${old.id}/decisions`,command);
  const again = await post(professor.auth,`/sessions/${old.id}/decisions`,command);
  assert.deepEqual(again,first);
  const queued = hub.db.get('sessions',old.id).events.find(item => item.type === 'decision.accepted');
  const { id:eventId,sessionId,sequence,type,payload } = queued;
  const body = { id:eventId,sessionId,sequence,type,payload };
  const headers = { Authorization:`Bearer ${primary.setup.key}`,'X-Case-Identity':primary.setup.identity };
  const lostReceipt = await http(`/sessions/${old.id}/events`,{ target:primary.manifest.apiBase,body,headers });
  assert.equal(lostReceipt.result.decisionId,first.decisionId);
  const stableBuild = (await get(admin,'/health')).build;
  alternate = await register(second);
  await activate(alternate);
  await selectCase(course.id,signal.id);
  for (const mode of ['demonstration','individual','team']) {
    const run = await create(mode,'manual','any_member',{caseId:signal.id});
    await action(run,'start');
    const actor = mode === 'demonstration' ? professor : students[0];
    const spoke = await launch(run,actor.auth,mode === 'demonstration' ? 'professor' : 'participant',second);
    assert.equal(spoke.state.stage.title,'Storm response desk');
    assert.match(spoke.state.storyRole, /dispatch/);
    assert.doesNotMatch(spoke.state.storyRole, /Rapt|bid lead/);
    assert.equal((await context(run)).action.id,'publish_dispatch_log');
    await submit(run,'hold_fleet',actor.auth);
    if (mode !== 'demonstration') await submit(run,'manual_window',students[1].auth);
    await waitEvents();
    await action(run,'publish_dispatch_log',{confirm:true});
    const result = await report(run);
    assert.equal(result.rows.find(row => row.decisions[0].score === 0).decisions[0].metrics[0].value,0);
    if (mode !== 'demonstration') {
      assert.equal(result.rows.filter(row => row.decisions[0].status === 'missing').length,4);
      assert.ok(result.rows.some(row => row.decisions[0].score === 2));
    }
    await action(run,'open_operations_review');
    await action(run,'end');
  }
  assert.equal((await get(admin,'/health')).build,stableBuild);
  const next = await register(upgraded,true);
  await activate(next);
  assert.equal((await create()).version,'1.1.0');
  assert.equal((await context(old)).version,'1.0.0');
  await post(admin,`/case-releases/${release.id}/retire`,{},409);
  await stopServer(primary.server);
  await post(professor.auth, '/sessions/' + old.id + '/launch', { view:'professor' }, 503);
  time += 30_000;
  await waitEvents();
  const waiting = await context(old);
  assert.equal(waiting.transitioning,true);
  assert.equal(waiting.stage.id,'initial_advice');
  assert.equal(waiting.deliveryError,'Waiting for the case service to recover.');
  assert.equal((await report(old)).rows[0].decisions[0].choiceId,pause);
  primary.server = await startServer(primary.app,primary.port);
  await action(old,'retry');
  assert.equal((await context(old)).stage.id,'revised_advice');
  assert.equal((await context(old)).deadline - time,30_000);
  await launch(old,professor.auth,'professor',primary);
  await action(old,'end',{confirm:true});
  assert.equal((await post(admin,`/case-releases/${release.id}/retire`)).status,'retired');
  assert.equal((await context(old)).reopenRound,null);
  await action(old,'reopen',{},409);
  const paused = await create('demonstration','timed',undefined,{title:'Timer recovery'});
  await action(paused,'start');
  time += 12_000;
  await action(paused,'pause');
  assert.equal((await context(paused)).remainingMs,18_000);
  const backup = join(temp,'hub-backup.sqlite');
  await hub.db.backup(backup);
  const previous = await report(old);
  await stopServer(primary.server);
  await stopServer(hubListener);
  hub.close();
  hub = await createHub({ ...config,database:backup });
  hubListener = await startServer(hub.app,Number(new URL(origin).port));
  assert.deepEqual(await report(old),previous);
  time += 90_000;
  assert.equal((await context(paused)).remainingMs,18_000);
  await action(paused,'resume');
  assert.equal((await context(paused)).deadline - time,18_000);
  time += 18_000;
  await waitEvents();
  assert.equal((await context(paused)).stage.id,'revised_advice');
  await action(paused,'end',{confirm:true});
});

test('Q-01 and Q-06 — 100 simultaneous submissions and expiry of temporary hub records', async t => {
  const participants = Array.from({length:100},(_,index) => {
    const token = secret();
    const user = { id:id(),name:`Load Student ${index}`,email:`load${index}@fixture.example`,role:'student',status:'active' };
    return { auth:`casim_hub=${token}`,user,login:{ id:digest(token),userId:user.id,expires:clock()+3600_000 } };
  });
  const item = hub.db.get('courses',course.id);
  hub.db.tx(() => {
    for (const person of participants) {
      hub.db.set('users',person.user);
      hub.db.set('logins',person.login);
      item.students.push({ userId:person.user.id,active:true,joined:new Date().toISOString() });
    }
    hub.db.set('courses',item);
  });
  const run = await create('individual','manual',undefined,{title:'100-participant load rehearsal'});
  await action(run,'start');
  const state = await context(run);
  const observed = [];
  let completed = false;
  const start = performance.now();
  const monitor = (async () => {
    while (!completed) {
      const accepted = (await context(run)).accepted;
      while (observed.length < accepted) observed.push(performance.now()-start);
      await new Promise(resolve => setTimeout(resolve,30));
    }
  })();
  let results;
  try {
    results = await Promise.all(participants.map(person => post(person.auth,`/sessions/${run.id}/decisions`,{
      promptId:state.promptId,requestId:id(),confirm:true,response:answer(pause),
    })));
    await new Promise(resolve => setTimeout(resolve,100));
  } finally { completed = true; await monitor; }
  assert.equal(results.filter(item => item.accepted).length,100);
  assert.equal(observed.length,100);
  assert.ok(observed[94] < 2000,`p95 visible at ${Math.round(observed[94])} ms`);
  t.diagnostic(`95th accepted response visible ${Math.round(observed[94])} ms after batch start.`);
  await waitEvents();
  await action(run,'end',{confirm:true});
  const expiredId = id();
  hub.db.set('exports',{id:expiredId,expires:clock()-1});
  hub.janitor();
  assert.equal(hub.db.get('exports',expiredId),undefined);
});
