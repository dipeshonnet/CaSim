import express from 'express';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appFor, bearer, clean, cookie, cookieOptions, digest, email, escape, finish, id, methods, modes,
  now, pacing, passwordHash, remote, requireJsonWrite, requireThat, sameSecret, secret, verifyPassword } from '../lib/http.mjs';
import { openStore } from '../lib/store.mjs';
import { configuredSecret, isLoopback, listenHost, mailRelay, serviceOrigin, trustedCases } from '../lib/config.mjs';
import { enrolment } from './enrolment.mjs';
import { sessions } from './sessions.mjs';
import { courseReport, pdfFor, reportSession, workbookFor } from './reports.mjs';

const userView = ({ id, name, email, role, status, created }) => ({ id, name, email, role, status, created });
const releaseView = ({ created, ...release }) => ({ ...release, created });
const roles = ['administrator', 'professor', 'student'];
const cookieName = 'casim_hub';
const hour = 3600_000;

export async function createHub(config) {
  const { trusted = {}, database, clock = Date.now, build = 'casim-1.0.0' } = config;
  const origin = serviceOrigin(config.origin, 'HUB_ORIGIN');
  const local = isLoopback(new URL(origin).hostname);
  const trustedEndpoints = () => trustedCases(typeof trusted === 'function' ? trusted() : trusted, local);
  trustedEndpoints();
  const db = config.store ?? openStore(database, new URL('./migrations/', import.meta.url));
  const requestService = (url, options) => remote(url, options, config.fetchService);
  const clientIp = config.clientIp ?? (req => req.ip);
  const app = appFor({ frame: true });
  const audit = (actor, action, resource) => db.set('audit', {
    id: id(), actor: actor?.id ?? null, action, resource, created: now(),
  });
  const roster = enrolment({ db, origin, audit, clock, invitationQr: config.invitationQr });
  const dummyHash = await passwordHash(secret());
  const credentials = cookieOptions(origin, { maxAge: 8 * hour });
  function authentication(req) {
    const token = cookie(req, cookieName);
    const login = token && db.get('logins', digest(token));
    const user = login && login.expires > clock() && db.get('users', login.userId);
    return user?.status === 'active' ? { user, login } : null;
  }
  function signedIn(req) {
    const auth = authentication(req);
    requireThat(auth, 401, 'Sign in to continue.');
    return auth;
  }
  function admin(req) {
    const { user } = signedIn(req);
    requireThat(user.role === 'administrator', 403, 'This action requires a platform administrator.');
    return user;
  }
  function courseAccess(user, courseId, level = 'read') {
    if (user) user = db.get('users', user.id);
    requireThat(user?.status === 'active', 403, 'Your account does not have access.');
    const course = db.get('courses', courseId);
    requireThat(course, 404, 'Course not found.');
    const teacher = user.role === 'administrator' || user.role === 'professor' && course.professors.includes(user.id);
    const student = user.role === 'student' && roster.studentMembership(course, user.id)?.active;
    requireThat(level === 'teach' ? teacher : level === 'student' ? student : teacher || student, 403, 'Your account does not have access to this course.');
    return course;
  }
  function caseService(req) {
    const identity = req.get('x-case-identity');
    const endpoints = trustedEndpoints();
    const approved = identity && Object.hasOwn(endpoints, identity) && endpoints[identity];
    requireThat(approved && sameSecret(bearer(req), approved.key), 401, 'Invalid case service credentials.');
    return { identity, endpoints };
  }
  function pinnedService(release, endpoints = trustedEndpoints()) {
    const service = release && Object.hasOwn(endpoints, release.identity) && endpoints[release.identity];
    requireThat(service && service.apiBase === release.apiBase, 503, 'The pinned case release is unavailable.');
    return service;
  }
  async function callCase(releaseId, path, options) {
    const release = db.get('releases', releaseId);
    const service = pinnedService(release);
    return requestService(release.apiBase + path, { ...options, key: service.key, headers: { 'X-Case-Identity': release.identity } });
  }
  const engine = sessions({ db, callCase, courseAccess, audit, clock });
  const { sessionFor, summary } = engine;
  const api = express.Router();
  const janitor = () => {
    for (const kind of ['logins', 'launches', 'grants', 'imports', 'exports', 'verification', 'limits']) {
      for (const item of db.list(kind)) if (item.expires <= clock()) db.remove(kind, item.id);
    }
  };
  app.use('/api/v1', (req, _res, next) => {
    requireJsonWrite(req, origin);
    next();
  }, api);
  if (config.serveAssets !== false) {
    app.use(express.static(fileURLToPath(new URL('./public/', import.meta.url)), { index: 'index.html' }));
  }
  function rate(key, max, duration) {
    const item = db.get('limits', key);
    const next = item?.expires > clock() ? item : { id: key, count: 0, expires: clock() + duration };
    requireThat(next.count < max, 429, 'Too many attempts. Wait a few minutes and try again.');
    next.count++;
    db.set('limits', next);
  }
  function login(user, res) {
    const token = secret();
    db.set('logins', { id: digest(token), userId: user.id, expires: clock() + 8 * hour });
    res.cookie(cookieName, token, credentials);
  }
  async function account({ name, address, role, password }) {
    requireThat(roles.includes(role), 400, 'Select an account role.');
    requireThat(!roster.byEmail(address), 409, 'An account already uses this email address.');
    requireThat(typeof password === 'string' && password.length >= 12 && password.length <= 256, 400, 'Use a password of 12–256 characters.');
    const hash = await passwordHash(password);
    requireThat(!roster.byEmail(address), 409, 'An account already uses this email address.');
    return { id: id(), name: clean(name, 'Full name'), email: address, role, password: hash, status: 'active', created: now() };
  }
  if (!db.list('users').length) {
    requireThat(config.admin?.email && configuredSecret(config.admin.password), 500,
      'Configure the first administrator with a unique password before running CaSim.');
    db.set('users', await account({ name: config.admin.name || 'Platform administrator', address: email(config.admin.email),
      password: config.admin.password, role: 'administrator' }));
  }
  api.get('/health', (_req, res) => res.json({ ready: true, build, interfaceVersion: '1', demo: Boolean(config.demoAccounts) }));
  api.post('/auth/demo', (req, res) => {
    requireThat(config.demoAccounts && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip), 404, 'Demo sign-in is unavailable.');
    const demo = Object.hasOwn(config.demoAccounts, req.body.role) && config.demoAccounts[req.body.role];
    const user = demo && roster.byEmail(demo);
    requireThat(user?.role === req.body.role && user.status === 'active', 404, 'This fictional account is unavailable.');
    login(user, res);
    res.json(userView(user));
  });
  api.post('/auth/login', async (req, res) => {
    const address = email(req.body.email);
    rate(`login-ip:${clientIp(req)}`, 150, 5 * 60_000);
    rate(`login-user:${digest(address)}`, 10, 5 * 60_000);
    const user = roster.byEmail(address);
    const valid = await verifyPassword(req.body.password, user?.password ?? dummyHash);
    requireThat(valid && user?.status === 'active', 401, 'The email or password is incorrect.');
    login(user, res);
    res.json(userView(user));
  });
  api.post('/auth/logout', (req, res) => {
    const auth = authentication(req);
    if (auth) db.remove('logins', auth.login.id);
    res.clearCookie(cookieName, cookieOptions(origin));
    res.json({ ok: true });
  });
  api.get('/home', (req, res) => {
    const { user } = signedIn(req);
    const courses = db.list('courses').filter(course => user.role === 'administrator'
      || user.role === 'professor' && course.professors.includes(user.id)
      || user.role === 'student' && roster.studentMembership(course, user.id)?.active);
    const current = db.list('sessions').filter(session => courses.some(course => course.id === session.courseId)
      && (user.role !== 'student' || session.mode !== 'demonstration' && session.status !== 'ready'
        && session.respondents.some(entry => entry.members.includes(user.id)))).map(summary);
    res.json({ user: userView(user), build,
      supportEmail: user.role === 'administrator' ? (config.supportEmail?.trim() || 'dipeshonnet@gmail.com') : undefined,
      courses: courses.map(course => courseCard(course, user.role !== 'student')),
      sessions: current,
      releases: db.list('releases').filter(release => user.role === 'administrator' || release.active).map(release =>
        user.role === 'student' ? {
          caseId: release.caseId, title: release.title, subject: release.subject, description: release.description,
          learningObjective: release.learningObjective,
          version: release.version, active: release.active,
        } : releaseView(release)),
      users: user.role === 'administrator' ? db.list('users').map(userView) : undefined,
    });
  });
  function courseCard(course, staff) {
    const { id, title, code, section, term, archived, cases } = course;
    return { id, title, code, section, term, archived, cases, ...(staff ? {
      students: course.students.filter(item => item.active).length,
      professors: course.professors.map(id => db.get('users', id)).filter(Boolean).map(userView),
    } : {}) };
  }
  api.post('/users', async (req, res) => {
    const actor = admin(req);
    const user = await account({ name: req.body.name, address: email(req.body.email), role: req.body.role, password: req.body.password });
    db.tx(() => { db.set('users', user); audit(actor, 'user.create', user.id); });
    res.status(201).json(userView(user));
  });
  api.patch('/users/:userId', async (req, res) => {
    const actor = admin(req);
    const user = db.get('users', req.params.userId);
    requireThat(user, 404, 'Account not found.');
    if (req.body.name !== undefined) user.name = clean(req.body.name, 'Full name');
    if (req.body.status !== undefined) {
      requireThat(['active', 'suspended'].includes(req.body.status), 400, 'Choose an account status.');
      requireThat(user.id !== actor.id || req.body.status === 'active', 409, 'You cannot suspend your own account.');
      user.status = req.body.status;
    }
    if (req.body.password !== undefined) {
      requireThat(typeof req.body.password === 'string' && req.body.password.length >= 12 && req.body.password.length <= 256, 400, 'Use a password of 12–256 characters.');
      user.password = await passwordHash(req.body.password);
    }
    db.tx(() => {
      db.set('users', user);
      if (req.body.password || user.status === 'suspended') {
        for (const login of db.list('logins').filter(item => item.userId === user.id)) db.remove('logins', login.id);
      }
      audit(actor, 'user.update', user.id);
    });
    res.json(userView(user));
  });
  api.post('/courses', (req, res) => {
    const actor = admin(req);
    const course = { id: id(), title: clean(req.body.title, 'Course title'), code: clean(req.body.code, 'Course code', 30),
      term: clean(req.body.term, 'Term', 60), section: String(req.body.section ?? '').slice(0, 30), archived: false,
      professors: [], students: [], cases: [], teams: [], selectionOpen: false, created: now() };
    db.tx(() => { db.set('courses', course); audit(actor, 'course.create', course.id); });
    res.status(201).json(courseCard(course, true));
  });
  api.patch('/courses/:courseId', (req, res) => {
    const actor = admin(req);
    const course = courseAccess(actor, req.params.courseId, 'teach');
    if (req.body.title !== undefined) course.title = clean(req.body.title, 'Course title');
    if (req.body.term !== undefined) course.term = clean(req.body.term, 'Term');
    if (req.body.archived !== undefined) course.archived = req.body.archived === true;
    db.tx(() => { db.set('courses', course); audit(actor, 'course.update', course.id); });
    res.json(courseCard(course, true));
  });
  api.get('/courses/:courseId', (req, res) => {
    const { user } = signedIn(req);
    const course = courseAccess(user, req.params.courseId);
    const list = db.list('sessions').filter(session => session.courseId === course.id);
    if (user.role === 'student') {
      const ownTeams = teams => teams.map(team => ({ id: team.id, name: team.name, capacity: team.capacity,
        occupied: team.members.length, yours: team.members.includes(user.id) }));
      return res.json({ ...courseCard(course, false), teams: course.selectionOpen ? ownTeams(course.teams) : [],
        selectionOpen: course.selectionOpen,
        sessions: list.filter(session => session.mode !== 'demonstration' && (session.selectionOpen
          || session.respondents.some(entry => entry.members.includes(user.id)))).map(session => ({
          ...summary(session), teams: session.selectionOpen ? ownTeams(session.teams ?? []) : [], selectionOpen: session.selectionOpen,
          team: session.respondents.find(entry => entry.members.includes(user.id))?.label,
        })),
      });
    }
    res.json({ ...courseCard(course, true), teams: course.teams, selectionOpen: course.selectionOpen,
      roster: course.students.map(member => ({ ...member, user: userView(db.get('users', member.userId)) })),
      invitations: db.list('invites').filter(item => item.courseId === course.id).map(roster.publicInvite),
      sessions: list.map(summary),
    });
  });
  const staffCourse = req => {
    const { user } = signedIn(req);
    return { user, course: courseAccess(user, req.params.courseId, 'teach') };
  };
  for (const verb of ['put', 'delete']) {
    api[verb]('/courses/:courseId/professors/:userId', (req, res) => {
      const actor = admin(req);
      const course = courseAccess(actor, req.params.courseId, 'teach');
      const professor = db.get('users', req.params.userId);
      requireThat(professor?.role === 'professor' && (verb === 'delete' || professor.status === 'active'), 422, 'Select an active professor.');
      course.professors = course.professors.filter(id => id !== professor.id);
      if (verb === 'put') course.professors.push(professor.id);
      db.tx(() => { db.set('courses', course); audit(actor, 'course.assignment', course.id); });
      res.json(courseCard(course, true));
    });
    api[verb]('/courses/:courseId/cases/:caseId', (req, res) => {
      const { user, course } = staffCourse(req);
      const caseId = req.params.caseId;
      if (verb === 'put') requireThat(db.list('releases').some(release => release.caseId === caseId && release.active), 409, 'Verify and activate the release first.');
      course.cases = course.cases.filter(id => id !== caseId);
      if (verb === 'put') course.cases.push(caseId);
      db.tx(() => { db.set('courses', course); audit(user, 'course.case', course.id); });
      res.json(courseCard(course, true));
    });
  }
  api.put('/courses/:courseId/students/:userId', (req, res) => {
    const { user, course } = staffCourse(req);
    const student = db.get('users', req.params.userId);
    requireThat(student, 404, 'Student account not found.');
    db.tx(() => { roster.enrol(course, student, '', { reinstate: true }); audit(user, 'roster.add', course.id); });
    res.json({ ok: true });
  });
  api.delete('/courses/:courseId/students/:userId', (req, res) => {
    const { user, course } = staffCourse(req);
    const member = roster.studentMembership(course, req.params.userId);
    requireThat(member, 404, 'Membership not found.');
    member.active = false;
    course.teams.forEach(team => { team.members = team.members.filter(id => id !== member.userId); });
    db.tx(() => { db.set('courses', course); audit(user, 'roster.remove', course.id); });
    res.json({ ok: true });
  });
  api.post('/courses/:courseId/students', async (req, res) => {
    const { user, course } = staffCourse(req);
    const result = db.tx(() => roster.addStudent(course, user, req.body));
    res.json(await roster.inviteView(result));
  });
  api.post('/courses/:courseId/invitations', async (req, res) => {
    const { user, course } = staffCourse(req);
    res.json(await roster.inviteView(db.tx(() => roster.invitation(course, user, req.body))));
  });
  api.delete('/courses/:courseId/invitations/:inviteId', (req, res) => {
    const { user, course } = staffCourse(req);
    const invite = db.get('invites', req.params.inviteId);
    requireThat(invite?.courseId === course.id, 404, 'Invitation not found.');
    invite.revoked = true;
    db.tx(() => { db.set('invites', invite); audit(user, 'invitation.revoke', course.id); });
    res.json({ ok: true });
  });
  api.get('/invitations/info', (req, res) => {
    const { course, invite } = roster.fromToken(req.query.token);
    res.json({ title: course.title, term: course.term, personal: Boolean(invite.email), signedIn: Boolean(authentication(req)) });
  });
  api.post('/invitations/accept', (req, res) => {
    const { user } = signedIn(req);
    const { course, invite } = roster.fromToken(req.body.token);
    db.tx(() => roster.accept(course, invite, user));
    res.json({ courseId: course.id });
  });
  api.post('/invitations/verify-email', async (req, res) => {
    const { invite } = roster.fromToken(req.body.token);
    const address = email(req.body.email);
    requireThat(!invite.email || invite.email === address, 403, 'Use the address on the personal invitation.');
    rate(`verify-ip:${clientIp(req)}`, 25, hour);
    rate(`verify-user:${digest(address)}`, 4, hour);
    const code = secret();
    const record = db.set('verification', { id: digest(code), email: address, inviteId: invite.id, expires: clock() + 20 * 60_000 });
    try {
      if (config.deliverVerification) await config.deliverVerification({ email: address, code });
      else if (config.mailbox) {
        mkdirSync(config.mailbox, { recursive: true });
        writeFileSync(join(config.mailbox, id() + '.json'), JSON.stringify({ email: address, code, expires: record.expires }), { mode: 0o600 });
      } else requireThat(false, 503, 'Email delivery is unavailable. Ask your administrator for help.');
    } catch (error) {
      db.remove('verification', record.id);
      throw error;
    }
    res.json({ sent: true, local: Boolean(config.mailbox) });
  });
  api.post('/invitations/register', async (req, res) => {
    const { invite } = roster.fromToken(req.body.token);
    const address = email(req.body.email);
    const code = clean(req.body.code, 'Verification code', 100);
    const key = digest(code);
    const verification = db.get('verification', key);
    requireThat(verification?.email === address && verification.inviteId === invite.id && verification.expires > clock(),
      401, 'The email verification code is invalid or expired.');
    const user = await account({ address, name: req.body.name, password: req.body.password, role: 'student' });
    const current = roster.fromToken(req.body.token);
    db.tx(() => {
      requireThat(db.get('verification', key), 409, 'This code has already been used.');
      db.set('users', user);
      roster.accept(current.course, current.invite, user);
      db.remove('verification', key);
    });
    login(user, res);
    res.status(201).json({ user: userView(user), courseId: current.course.id });
  });
  api.post('/courses/:courseId/imports', async (req, res) => {
    const { course, user } = staffCourse(req);
    if (req.body.sessionId) {
      const session = sessionFor(req.body.sessionId);
      requireThat(session.courseId === course.id && session.status === 'ready' && session.mode === 'team', 409, 'Choose a team session in setup.');
    }
    res.json(await roster.preview(course, user, req.body));
  });
  api.post('/imports/:importId/confirm', async (req, res) => {
    const { user } = signedIn(req);
    const batch = db.get('imports', req.params.importId);
    requireThat(batch && batch.expires > clock(), 404, 'This import preview expired.');
    const course = courseAccess(user, batch.courseId, 'teach');
    if (batch.kind === 'roster') return res.json(roster.applyRoster(course, user, batch));
    const apply = () => db.tx(() => {
      const latest = db.get('imports', batch.id);
      if (latest.confirmed) return latest.result;
      const target = batch.targetSessionId ? sessionFor(batch.targetSessionId) : courseAccess(user, course.id, 'teach');
      requireThat(!batch.targetSessionId || target.status === 'ready', 409, 'The session has already started.');
      const freshCourse = courseAccess(user, course.id, 'teach');
      target.teams = roster.groups(freshCourse, roster.fromTeamsImport(freshCourse, latest, target.teams ?? []), target.teams ?? []);
      if (batch.targetSessionId) engine.save(target);
      else db.set('courses', target);
      latest.confirmed = true;
      latest.result = { teams: target.teams };
      db.set('imports', latest);
      audit(user, 'teams.import', target.id);
      return latest.result;
    });
    res.json(batch.targetSessionId ? await engine.busy(batch.targetSessionId, apply) : apply());
  });
  api.get('/courses/:courseId/roster-template', async (req, res) => {
    staffCourse(req);
    const { default: ExcelJS } = await import('exceljs');
    const template = new ExcelJS.Workbook();
    const roster = template.addWorksheet(req.query.kind === 'teams' ? 'Teams' : 'Roster');
    roster.addRow(req.query.kind === 'teams' ? ['email', 'team_name'] : ['full_name', 'email', 'student_id']);
    res.attachment('casim-template.xlsx').send(Buffer.from(await template.xlsx.writeBuffer()));
  });
  api.post('/courses/:courseId/random-teams', (req, res) => {
    const { course } = staffCourse(req);
    res.json({ teams: roster.randomGroups(course, req.body) });
  });
  api.put('/courses/:courseId/teams', (req, res) => {
    const { user, course } = staffCourse(req);
    course.teams = roster.groups(course, req.body.teams, course.teams);
    course.selectionOpen = req.body.selectionOpen === true;
    db.tx(() => { db.set('courses', course); audit(user, 'teams.save', course.id); });
    res.json({ teams: course.teams });
  });
  function selectTeam(user, target, teamId) {
    requireThat(target.selectionOpen && target.teams, 409, 'Team selection is closed.');
    const team = target.teams.find(team => team.id === teamId);
    requireThat(team, 404, 'Team not found.');
    requireThat(team.members.includes(user.id) || team.members.length < team.capacity, 409, 'This team is full. Choose another team.');
    for (const group of target.teams) group.members = group.members.filter(id => id !== user.id);
    team.members.push(user.id);
  }
  api.put('/courses/:courseId/my-team', (req, res) => {
    const { user } = signedIn(req);
    const course = courseAccess(user, req.params.courseId, 'student');
    selectTeam(user, course, req.body.teamId);
    db.tx(() => { db.set('courses', course); audit(user, 'teams.select', course.id); });
    res.json({ ok: true });
  });
  api.put('/sessions/:sessionId/teams', async (req, res) => {
    const { user } = signedIn(req);
    res.json(await engine.busy(req.params.sessionId, () => {
      const session = sessionFor(req.params.sessionId);
      const course = engine.canTeach(user, session);
      requireThat(session.status === 'ready' && session.mode === 'team' && req.body.revision === session.revision,
        409, 'Refresh team setup before saving.');
      session.teams = req.body.useCourseTeams ? null : roster.groups(course, req.body.teams, session.teams ?? []);
      session.selectionOpen = session.teams !== null && req.body.selectionOpen === true;
      db.tx(() => { engine.save(session); audit(user, 'teams.session', session.id); });
      return { teams: session.teams };
    }));
  });
  api.put('/sessions/:sessionId/my-team', async (req, res) => {
    const { user } = signedIn(req);
    await engine.busy(req.params.sessionId, () => {
      const session = sessionFor(req.params.sessionId);
      courseAccess(user, session.courseId, 'student');
      requireThat(session.status === 'ready', 409, 'The session has started.');
      selectTeam(user, session, req.body.teamId);
      db.tx(() => { engine.save(session); audit(user, 'teams.select', session.id); });
    });
    res.json({ ok: true });
  });
  api.get('/case-endpoints', (req, res) => {
    admin(req);
    res.json(Object.entries(trustedEndpoints()).map(([identity, service]) => ({ identity, apiBase: service.apiBase })));
  });
  async function verifyCandidate(identity, apiBase) {
    const endpoints = trustedEndpoints();
    const trustedRelease = Object.hasOwn(endpoints, identity) && endpoints[identity];
    requireThat(trustedRelease && trustedRelease.apiBase === apiBase, 422, 'Select an approved release endpoint and service identity.');
    const speak = (path, options) => requestService(apiBase + path, { ...options, key: trustedRelease.key, headers: { 'X-Case-Identity': identity } });
    const [manifest, health] = await Promise.all([speak('/manifest'), speak('/health')]);
    const supports = (actual, required) => Array.isArray(actual) && required.every(option => actual.includes(option));
    requireThat(manifest.identity === identity && manifest.apiBase === apiBase && manifest.interfaceVersion === '1',
      422, 'Interface version, API endpoint or service identity is incompatible.');
    requireThat(/^[a-z0-9][a-z0-9-]{1,79}$/.test(manifest.caseId) && /^\d+\.\d+\.\d+$/.test(manifest.version)
      && typeof manifest.scoring === 'boolean', 422, 'The release manifest has an invalid case identifier, version or scoring flag.');
    const expectedLaunch = apiBase.replace(/\/api\/v1$/, '/launch');
    requireThat(manifest.launchUrl === expectedLaunch, 422, 'The launch address must match the approved versioned endpoint.');
    requireThat(supports(manifest.modes, modes) && supports(manifest.pacing, pacing) && supports(manifest.methods, methods),
      422, 'The release must support all classroom modes, pacing options and submission methods.');
    requireThat(health.ready === true && health.identity === identity && health.version === manifest.version, 422, 'The case health identity or version is incorrect.');
    const launch = await requestService(expectedLaunch);
    requireThat(launch.ready === true && launch.identity === identity && launch.version === manifest.version, 422, 'The case launch endpoint is unavailable.');
    for (const mode of modes) {
      const result = await speak('/sessions', { method: 'POST', body: { sessionId: id(), mode, test: true } });
      requireThat(result.stage?.id && result.stage.title && result.caseRevision === 0, 422, `Compatibility check failed for ${mode}.`);
    }
    return { caseId: manifest.caseId, version: manifest.version, scoring: manifest.scoring, apiBase, identity,
      launchUrl: manifest.launchUrl, interfaceVersion: '1', modes, pacing, methods,
      title: clean(manifest.title, 'Case title'), subject: clean(manifest.subject, 'Case subject'),
      learningObjective: manifest.learningObjective == null ? undefined : clean(manifest.learningObjective, 'Learning objective', 120),
      description: clean(manifest.description, 'Case description', 500), comparison: manifest.comparison ?? null,
      rounds: Array.isArray(manifest.rounds) ? manifest.rounds.slice(0, 40).map(round => ({
        id: clean(round.id, 'Round ID', 120), title: clean(round.title, 'Round title'),
      })) : [],
    };
  }
  api.post('/case-releases', async (req, res) => {
    const user = admin(req);
    const candidate = await verifyCandidate(req.body.identity, req.body.apiBase);
    admin(req);
    const existing = db.list('releases').filter(item => item.caseId === candidate.caseId);
    requireThat(!existing.some(item => item.version === candidate.version), 409, 'This case release is already registered.');
    requireThat(!existing.length || req.body.upgrade === true, 409, 'Confirm that this endpoint is a new version of the existing case.');
    const release = { ...candidate, id: id(), created: now(), verified: now(), active: false, status: 'testing' };
    db.tx(() => { db.set('releases', release); audit(user, 'release.register', release.id); });
    res.status(201).json(releaseView(release));
  });
  for (const action of ['verify', 'activate', 'retire']) {
    api.post(`/case-releases/:releaseId/${action}`, async (req, res) => {
      const user = admin(req);
      const release = db.get('releases', req.params.releaseId);
      requireThat(release, 404, 'Release not found.');
      if (action !== 'retire') {
        const result = await verifyCandidate(release.identity, release.apiBase);
        requireThat(result.caseId === release.caseId && result.version === release.version, 409, 'The endpoint changed its release identifier.');
        admin(req);
        if (result.learningObjective) release.learningObjective = result.learningObjective;
        release.verified = now();
      }
      db.tx(() => {
        if (action === 'activate') {
          for (const item of db.list('releases').filter(item => item.caseId === release.caseId && item.active)) {
            db.set('releases', { ...item, active: false, status: 'pinned' });
          }
          release.active = true;
          release.status = 'active';
        } else if (action === 'retire') {
          requireThat(!db.list('sessions').some(session => session.releaseId === release.id
            && (session.status !== 'ended' || engine.pending(session).length)), 409, 'A session or pending event still needs this release.');
          release.active = false;
          release.status = 'retired';
        }
        db.set('releases', release);
        audit(user, `release.${action}`, release.id);
      });
      res.json(releaseView(release));
    });
  }
  api.post('/courses/:courseId/sessions', (req, res) => {
    const { user, course } = staffCourse(req);
    res.status(201).json(engine.create(user, course, req.body));
  });
  const hubView = (user, session) => user.role === 'student' ? 'participant' : 'professor';
  api.get('/sessions/:sessionId/context', (req, res) => {
    const { user } = signedIn(req);
    const session = sessionFor(req.params.sessionId);
    res.json(engine.view(user, session, hubView(user, session)));
  });
  api.get('/sessions/:sessionId/projection', (req, res) => {
    const { user } = signedIn(req);
    res.json(engine.view(user, sessionFor(req.params.sessionId), 'projection'));
  });
  api.get('/sessions/:sessionId/guide', async (req, res) => {
    const { user } = signedIn(req);
    const session = sessionFor(req.params.sessionId);
    engine.canTeach(user, session);
    requireThat(session.status !== 'ready', 409, 'Start the session to open the facilitator guide.');
    const result = await callCase(session.releaseId, `/sessions/${session.id}/controls`);
    engine.canTeach(signedIn(req).user, session);
    res.json({ guide: result.guide });
  });
  api.post('/sessions/:sessionId/actions', async (req, res) => {
    res.json(await engine.action(signedIn(req).user, req.params.sessionId, req.body));
  });
  for (const [path, type, verb] of [['proposals', 'proposal', 'post'], ['decisions', 'submit', 'post'], ['drafts', 'draft', 'put'], ['votes', 'vote', 'put']]) {
    api[verb](`/sessions/:sessionId/${path}`, async (req, res) => {
      const { user } = signedIn(req);
      const session = sessionFor(req.params.sessionId);
      res.json(await engine.work(user, session.id, hubView(user, session), { ...req.body, type }));
    });
  }
  api.put('/proposals/:proposalId/vote', async (req, res) => {
    const { user } = signedIn(req);
    res.json(await engine.work(user, clean(req.body.sessionId, 'Session ID'), 'participant', { ...req.body, proposalId: req.params.proposalId, type: 'vote' }));
  });
  async function launch(req) {
    const { user, login } = signedIn(req);
    const session = sessionFor(req.params.sessionId);
    const view = req.body.view || hubView(user, session);
    engine.authorize(user, session, view);
    requireThat(session.status !== 'ready', 409, 'Start the session before opening the simulation.');
    const release = db.get('releases', session.releaseId);
    pinnedService(release);
    const ready = await requestService(release.launchUrl).catch(() => null);
    requireThat(ready?.ready === true && ready.identity === release.identity && ready.version === release.version,
      503, 'This case is temporarily unavailable. Try again in a moment.');
    const code = secret();
    db.set('launches', { id: digest(code), userId: user.id, loginId: login.id, sessionId: session.id,
      identity: release.identity, view, expires: clock() + 60_000 });
    return { url: release.launchUrl, code };
  }
  api.post('/sessions/:sessionId/launch', async (req, res) => res.json(await launch(req)));
  api.post('/launches/exchange', async (req, res) => {
    const { identity, endpoints } = caseService(req);
    const code = clean(req.body.code, 'Launch code', 100);
    const lookup = digest(code);
    const record = db.get('launches', lookup);
    const login = record && db.get('logins', record.loginId);
    requireThat(record && record.identity === identity && record.expires > clock() && login?.expires > clock(), 401, 'This launch expired or was already used.');
    const session = sessionFor(record.sessionId);
    pinnedService(db.get('releases', session.releaseId), endpoints);
    const user = db.get('users', record.userId);
    const respondent = engine.authorize(user, session, record.view);
    const grant = secret();
    db.tx(() => {
      db.remove('launches', lookup);
      db.set('grants', { ...record, id: digest(grant), expires: Math.min(clock() + 8 * hour, login.expires) });
    });
    await engine.markJoined(user, session.id, record.view);
    res.json({ grant, sessionId: session.id, mode: session.mode, view: record.view, respondentId: respondent?.id });
  });
  function grantFor(req) {
    const { identity, endpoints } = caseService(req);
    const token = req.get('x-launch-grant');
    const grant = token && db.get('grants', digest(token));
    const login = grant && db.get('logins', grant.loginId);
    requireThat(grant && grant.identity === identity && grant.expires > clock() && grant.sessionId === req.params.sessionId
      && login?.expires > clock(), 401, 'Return to CaSim for a new launch.');
    const user = db.get('users', grant.userId);
    requireThat(user?.status === 'active', 403, 'Your account access changed.');
    const session = sessionFor(grant.sessionId);
    pinnedService(db.get('releases', session.releaseId), endpoints);
    return { user, grant, session };
  }
  api.get('/case-context/:sessionId', (req, res) => {
    const { user, grant, session } = grantFor(req);
    res.json(engine.view(user, session, grant.view));
  });
  api.post('/case-context/:sessionId', async (req, res) => {
    const { user, grant, session } = grantFor(req);
    res.json(await engine.work(user, session.id, grant.view, req.body));
  });
  api.get('/sessions/:sessionId/history', (req, res) => {
    const { user } = signedIn(req);
    const session = sessionFor(req.params.sessionId);
    engine.canTeach(user, session);
    res.json(reportSession(session));
  });
  api.post('/sessions/:sessionId/comparisons', async (req, res) => {
    const { user } = signedIn(req);
    res.json(await engine.busy(req.params.sessionId, () => {
      const session = sessionFor(req.params.sessionId);
      engine.canTeach(user, session);
      const { action, visibility, revision } = req.body;
      requireThat(['hide', 'preview', 'release'].includes(action), 400, 'Choose a comparison action.');
      requireThat(action === 'preview' || revision === session.revision, 409, 'Refresh the comparison before publishing.');
      if (action === 'hide') {
        session.comparison = null;
      } else {
        requireThat(['anonymous', 'named'].includes(visibility), 400, 'Choose named or anonymous visibility.');
        requireThat(action !== 'release' || visibility !== 'named' || req.body.confirm === true, 400, 'Confirm that names will be shown.');
        const scope = { stages: req.body.stages, respondents: req.body.respondents, excerpts: req.body.excerpts };
        for (const field of Object.values(scope)) requireThat(field === undefined || Array.isArray(field), 400, 'Choose a valid comparison scope.');
        if (scope.excerpts) for (const entry of scope.excerpts) {
          clean(entry.text, 'Redacted excerpt', 500);
          requireThat(req.body.approveExcerpts === true && session.respondents.some(item => item.id === entry.respondentId)
            && session.rounds.some(round => round.stage === entry.stage && round.submissions[entry.respondentId]?.status === 'accepted'),
            400, 'Review and approve excerpts from accepted decisions.');
        }
        const report = reportSession(session, visibility, scope);
        if (action === 'preview') return { report };
        requireThat(session.status === 'ended' || Boolean(session.stages.at(-1)?.discussion), 409, 'Open the class discussion before sharing comparisons.');
        session.comparison = { report, released: now(), releasedBy: user.id };
      }
      db.tx(() => { engine.save(session); audit(user, `comparison.${action}`, session.id); });
      return { report: session.comparison?.report };
    }));
  });
  api.get('/courses/:courseId/reports', (req, res) => {
    const { course } = staffCourse(req);
    res.json(courseReport(course, db.list('sessions'), req.query, req.query.visibility || 'private'));
  });
  api.post('/courses/:courseId/exports', (req, res) => {
    const { course, user } = staffCourse(req);
    const snapshot = courseReport(course, db.list('sessions'), req.body.filters ?? {}, req.body.visibility || 'private');
    const record = { id: id(), courseId: course.id, requestedBy: user.id, snapshot, expires: clock() + 24 * hour };
    db.tx(() => { db.set('exports', record); audit(user, 'report.snapshot', course.id); });
    res.status(201).json({ id: record.id, expires: record.expires, snapshot });
  });
  api.get('/exports/:exportId', async (req, res) => {
    const { user } = signedIn(req);
    const record = db.get('exports', req.params.exportId);
    requireThat(record && record.expires > clock(), 404, 'The export expired.');
    courseAccess(user, record.courseId, 'teach');
    requireThat(record.requestedBy === user.id || user.role === 'administrator', 403, 'This export belongs to another user.');
    const format = req.query.format;
    if (format === 'xlsx') {
      const bytes = await workbookFor(record.snapshot);
      courseAccess(signedIn(req).user, record.courseId, 'teach');
      res.attachment('casim-course-report.xlsx').send(Buffer.from(bytes));
    } else if (format === 'pdf') {
      const doc = pdfFor(record.snapshot);
      res.attachment('casim-course-report.pdf').type('application/pdf');
      doc.pipe(res);
      doc.end();
    } else res.json({ snapshot: record.snapshot, expires: record.expires });
  });
  api.get('/operations', (req, res) => {
    admin(req);
    res.json({ build, sessions: db.list('sessions').map(session => ({
      ...summary(session), waiting: engine.pending(session).length, caseStatus: session.deliveryError,
    })), audit: db.list('audit').slice(-30).reverse() });
  });
  app.get('/open/:sessionId/:view', (req, res) => {
    let title;
    try {
      requireThat(['professor', 'projection', 'participant'].includes(req.params.view), 404, 'Unknown view.');
      const session = sessionFor(req.params.sessionId);
      engine.authorize(signedIn(req).user, session, req.params.view);
      title = session.caseTitle;
    } catch (error) {
      if (![401, 403, 404, 409, 503].includes(error.status)) throw error;
      res.status(error.status);
    }
    res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Open simulation · CaSim</title><link rel="stylesheet" href="/styles.css"><main class="launch-page">
      <h1>${escape(title || "Opening case")}</h1><p id="message" role="status">Connecting to the simulation.</p>
      <button class="button primary" id="retry" hidden>Try again</button>
      <button class="button secondary" id="close-case">Close case</button></main><script type="module" src="/launch.mjs"></script></html>`);
  });
  finish(app);
  let ticking = false;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try { await engine.tick(); } catch (error) { console.error('Delivery worker error', error.name); }
    finally { ticking = false; }
  };
  const timer = config.background === false ? undefined : setInterval(tick, config.tickMs ?? 400);
  const expiry = config.background === false ? undefined : setInterval(janitor, 60_000);
  timer?.unref();
  expiry?.unref();
  return { app, db, engine, janitor, tick, close: () => { clearInterval(timer); clearInterval(expiry); db.close(); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.HUB_PORT || 4100);
  const origin = serviceOrigin(process.env.HUB_ORIGIN || `http://localhost:${port}`, 'HUB_ORIGIN');
  const host = listenHost(origin, process.env.BIND_HOST);
  const local = isLoopback(new URL(origin).hostname);
  const relay = process.env.CASIM_MAIL_WEBHOOK
    ? mailRelay(process.env.CASIM_MAIL_WEBHOOK, process.env.CASIM_MAIL_KEY, local) : null;
  const envEndpoints = JSON.parse(process.env.TRUSTED_CASES || '{}');
  const allowlist = process.env.TRUSTED_CASES_FILE;
  function trusted() {
    const fileEndpoints = allowlist ? JSON.parse(readFileSync(allowlist, 'utf8')) : {};
    return { ...envEndpoints, ...fileEndpoints };
  }
  const { app } = await createHub({
    origin, trusted, database: process.env.HUB_DATABASE || '.data/hub.sqlite', build: process.env.HUB_BUILD_ID,
    supportEmail: process.env.CASIM_SUPPORT_EMAIL,
    admin: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, name: process.env.ADMIN_NAME },
    mailbox: local ? process.env.CASIM_LOCAL_MAILBOX : undefined,
    demoAccounts: local && process.env.CASIM_DEMO_ACCOUNTS ? JSON.parse(process.env.CASIM_DEMO_ACCOUNTS) : undefined,
    deliverVerification: relay ? ({ email, code }) => remote(relay.url,
      { method: 'POST', key: relay.key, body: { email, code, template: 'casim_verify_email' } }) : undefined,
  });
  app.listen(port, host, () => console.log(`CaSim · ${origin}`));
}
