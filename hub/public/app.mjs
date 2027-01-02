import { briefings } from './briefings.mjs';
import { button, check, date, dialogFooter, e, empty, field, icon, initials, link, logo, pill, pretty, select, table } from './components.mjs';

const root = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toaster = document.querySelector('#toast');
const inviteToken = new URLSearchParams(location.search).get('invite');
const participation = ['demonstration', 'individual', 'team'];
const navigatorTitle = 'Case navigator';
let home, course, session, history, importResult, reports, filters = {}, teamDraft, reportScope;
let tab = 'overview';
let noticeTimer;
let paintId = 0;
let updating = false;
const staff = () => home?.user.role !== 'student';
const admin = () => home?.user.role === 'administrator';
const courses = () => home.courses.map(item => [item.id, `${item.code} · ${item.title}`]);
const learningObjective = item => item.learningObjective || item.subject;
const activeCases = () => home.releases.filter(item => item.active).sort((a, b) => a.title.localeCompare(b.title));
const caseOptions = () => activeCases().map(item => [item.caseId, item.title]);
const route = () => (location.hash.slice(1) || 'overview').split('/');
const windowCaseId = route()[0] === 'case' ? route()[1] || '' : null;
const managingSession = () => route()[0] === 'session' || (route()[0] === 'case' && Boolean(route()[2]));
function renderCase(title, html) {
  document.title = title + ' | Case';
  root.innerHTML = `<main class="case-brief" id="content" tabindex="-1">
    <div class="section-header">${route()[2] ? link('Case briefing', '#case/' + windowCaseId, null, 'text') : '<span></span>'}
      <div class="toolbar">${admin() ? button('Contact support', 'support', { glyph: 'support', variant: 'text' }) : ''}
      ${button('Close case', 'close-case')}</div></div>${html}</main>`;
}
function unavailable(message) {
  session = null;
  return renderCase('Case unavailable', pageHeading('Case unavailable', message,
    button('Try again', 'retry-case', { variant: 'primary' })));
}
const go = path => { if (location.hash === '#' + path) load(); else location.hash = path; };
const data = form => Object.fromEntries(new FormData(form));
const reqId = () => crypto.randomUUID();
const params = query => new URLSearchParams(Object.entries(query).filter(([, value]) => value)).toString();
const originPath = value => '/api/v1' + value;

async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(originPath(path), { method, signal: method === 'GET' && windowCaseId !== null ? AbortSignal.timeout(10000) : undefined, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await response.json();
  if (!response.ok) throw Object.assign(new Error(out.error), { status: response.status });
  return out;
}
function toast(message, error = false) {
  clearTimeout(noticeTimer);
  toaster.textContent = message;
  toaster.className = error ? 'visible error' : 'visible';
  noticeTimer = setTimeout(() => { toaster.className = ''; }, error ? 7000 : 4200);
}
function modal(title, content, submit, { label = 'Save', description = '', keep = false } = {}) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="dialog-header"><div><h2>${e(title)}</h2>${description ? `<p>${e(description)}</p>` : ''}</div>
    <button class="icon-button" type="button" aria-label="Close" data-close>${icon('x')}</button></div>${submit ? `<form>
      <div class="dialog-body">${content}<p class="form-error" role="alert"></p></div>${dialogFooter(label)}</form>` : `<div class="dialog-body">${content}</div>`}`;
  for (const close of dialog.querySelectorAll('[data-close]')) close.onclick = () => dialog.close();
  const form = dialog.querySelector('form');
  if (form && submit) form.onsubmit = async event => {
    event.preventDefault();
    const submitter = event.submitter;
    submitter.disabled = true;
    form.querySelector('.form-error').textContent = '';
    try {
      const result = await submit(data(form), form);
      if (result !== false && !keep && form.isConnected) dialog.close();
    } catch (error) { form.querySelector('.form-error').textContent = error.message; }
    finally { submitter.disabled = false; }
  };
  dialog.showModal();
  return dialog.querySelector('form');
}
const confirm = (title, message, work, label = 'Confirm') => modal(title, `<p>${e(message)}</p>`, work, { label });
const refresh = async (message) => { if (message) toast(message); await load(); };
const memberName = id => course?.roster?.find(item => item.userId === id)?.user?.name ?? 'Student';
const courseName = id => home.courses.find(item => item.id === id)?.title ?? 'Course';

function shell(title, template, active) {
  document.title = `${title} · CaSim`;
  const navigation = [
    ['overview', 'Overview', 'grid'], ['courses', 'Courses', 'book'], ['cases', navigatorTitle, 'layers'],
    ['sessions', 'Sessions', 'play'], ...(staff() ? [['reports', 'Reports', 'chart']] : []),
    ...(admin() ? [['users', 'Users', 'users'], ['operations', 'Operations', 'settings']] : []),
  ];
  const user = home.user;
  root.innerHTML = `<div class="app-shell"><aside class="sidebar" id="sidebar"><a class="brand" href="#overview">${logo()}</a>
    <nav class="sidebar-links" aria-label="Workspace">${navigation.map(([path, label, glyph]) => `<a class="nav-link ${active === path ? 'current' : ''}"
      ${active === path ? 'aria-current="page"' : ''} href="#${path}">${icon(glyph, 18)}<span>${label}</span></a>`).join('')}
      ${admin() ? `<button type="button" class="nav-link" data-action="support">${icon('support', 18)}<span>Contact support</span></button>` : ''}</nav>
    <div class="sidebar-bottom"><div class="avatar">${e(initials(user.name))}</div><div><strong>${e(user.name)}</strong><small>${e(pretty(user.role))}</small></div>
      <button class="signout" data-action="logout" type="button" aria-label="Sign out" title="Sign out">${icon('logout', 17)}</button></div>
    </aside><div class="page"><header class="topbar"><div class="crumb"><button type="button" class="icon-button menu" data-action="menu" aria-label="Toggle navigation">${icon('menu')}</button>
      <span>Workspace</span>${icon('chevron', 14)}<b>${e(title)}</b></div><div class="top-user"><span class="avatar pale">${e(initials(user.name))}</span><span>${e(user.name)}</span></div></header>
      <main id="content" tabindex="-1">${template}</main></div></div>`;
}
const pageHeading = (title, subtitle, actions = '') => `<div class="page-heading"><div><h1>${e(title)}</h1>
  ${subtitle ? `<p>${e(subtitle)}</p>` : ''}</div><div class="toolbar">${actions}</div></div>`;
const actionRow = (label, content) => `<div class="section-header"><h2>${e(label)}</h2>${content ?? ''}</div>`;
const windowLink = (label, href, glyph, variant, name = label) => link(label, href, glyph, variant,
  `target="_blank" rel="noopener" data-open-window aria-label="${e(name)} (opens in a new window)" title="Opens in a new window"`);
const caseLink = (item, variant) => windowLink('Open case', `#case/${item.caseId}`, 'arrowup', variant, `Open case: ${item.title}`);
const simulationLink = (item, view, label, variant, glyph = 'arrowup') =>
  windowLink(label, `/open/${item.id}/${view}`, glyph, variant, `${label}: ${item.title}`);
const caseCard = release => `<article class="panel case-card"><div class="section-header">
    <h3>${e(release.title)}</h3><small>v${e(release.version)}</small></div>
  ${release.subject !== learningObjective(release) ? `<p class="case-subject">${e(release.subject)}</p>` : ''}
  <p class="case-description">${e(release.description)}</p><div class="case-footer">${caseLink(release, 'secondary')}</div></article>`;
function sessionsTable(list, compact = false) {
  if (!list.length) return empty('No sessions yet', staff() ? 'Choose a case in an assigned course to set up a session.' : 'Sessions your professor opens for you appear here.', 'play');
  return table(compact ? ['Session', 'Course', 'Mode', 'Status', ''] : ['Session', 'Course', 'Mode', 'Pacing', 'Status', ''], list.map(item => [
    `<strong>${e(item.title)}</strong><small>${e(item.caseTitle)} · v${e(item.version)}</small>`, e(courseName(item.courseId)), e(pretty(item.mode)),
    ...(!compact ? [e(pretty(item.pacing))] : []), pill(item.status),
    staff() ? link('Open', `#session/${item.id}`, 'chevron', 'text') : simulationLink(item, 'participant', 'Join', 'text'),
  ]));
}
function overview() {
  const stats = [
    ['Courses', home.courses.length, 'book', 'courses', 'blue'], ['Available cases', activeCases().length, 'layers', 'cases', 'warm'],
    ['Live sessions', home.sessions.filter(item => ['live','paused'].includes(item.status)).length, 'play', 'sessions', 'green'],
    ...(admin() ? [['Platform users', home.users.length, 'users', 'users', 'purple']] : []),
  ];
  return pageHeading('Overview', 'Manage courses and run classroom case simulations.',
    admin() ? button('Add user', 'add-user', { glyph: 'plus' }) + button('Add course', 'add-course', { glyph: 'plus', variant: 'primary' })
      : staff() ? link('View courses', '#courses', 'arrow', 'primary') : '') +
    `<div class="stats">${stats.map(([label, value, glyph, page, color]) =>
      `<a href="#${page}" class="stat"><span class="stat-icon ${color}">${icon(glyph, 19)}</span><span><b>${value}</b><small>${label}</small></span>${icon('chevron', 15)}</a>`).join('')}</div>
    <section class="panel pad">${actionRow('Recent sessions', link('View sessions', '#sessions', 'arrow', 'text'))}
      ${sessionsTable([...home.sessions].reverse().slice(0, 5), true)}</section>`;
}
function coursesPage() {
  return pageHeading('Courses', 'Open a course to manage its cases, roster and sessions.',
    admin() ? button('Add course', 'add-course', { glyph: 'plus', variant: 'primary' }) : '') +
    (home.courses.length ? `<div class="card-grid">${home.courses.map(item => `<article class="panel course-card">
      <div class="section-header"><span class="stat-icon blue">${icon('book', 21)}</span>${pill(item.archived ? 'Archived' : 'Active')}</div>
      <p class="eyebrow">${e(item.code)} · ${e(item.term)}</p><h2>${e(item.title)}</h2>
      ${staff() ? `<p>${item.students} students · ${item.cases.length} selected cases</p>` : ''}
      ${staff() ? `<p class="subtle">${e(item.professors.map(person => person.name).join(', ') || 'Professor assignment pending')}</p>` : ''}
      ${link('Open course', `#course/${item.id}`, 'arrow', 'text')}</article>`).join('')}</div>` :
      `<section class="panel">${empty('No courses available', admin() ? 'Add a course to start preparing the classroom.' : 'Assigned or enrolled courses appear here.')}</section>`);
}
function caseNavigator() {
  const groups = Map.groupBy(activeCases(), learningObjective);
  const objectives = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  return pageHeading(navigatorTitle, 'Browse cases by learning objective. Cases open in a new window.',
    admin() ? button('Register application', 'register-case', { glyph: 'plus', variant: 'primary' }) : '') +
    (objectives.length ? `<div class="case-groups">${objectives.map((objective, index) => `
      <section aria-labelledby="case-objective-${index}"><h2 id="case-objective-${index}">${e(objective)}</h2>
        <div class="case-grid">${groups.get(objective).map(caseCard).join('')}</div></section>`).join('')}</div>` :
      `<section class="panel">${empty('No active cases', 'An administrator activates case releases for course selection.', 'layers')}</section>`) +
    (admin() && home.releases.length ? `<section class="panel pad top-space">${actionRow('Release registry')}
      ${table(['Application', 'Version', 'Status', 'Verified', 'Actions'], home.releases.map(item => [
        `<strong>${e(item.title)}</strong><small>${e(item.identity)}</small>`, e(item.version), pill(item.status), date(item.verified),
        `<div class="toolbar">${button('Check', 'release:verify:' + item.id, { variant: 'text' })}
          ${!item.active ? button('Activate', 'release:activate:' + item.id) : ''}
          ${item.status !== 'retired' ? button('Retire', 'release:retire:' + item.id, { variant: 'text' }) : ''}</div>`,
      ]))}</section>` : '');
}
function caseDetails(item) {
  const id = item.caseId;
  const brief = briefings.get(id);
  const sessions = home.sessions.filter(entry => entry.caseId === id).reverse();
  return `<header class="brief-hero ${brief?.theme ?? ''}">
      <span>${e(learningObjective(item))}</span><h1>${e(item.title)}</h1><p>${e(item.description)}</p>
    </header>
    ${brief ? `<section class="panel pad top-space brief-task"><h2>${e(brief.heading)}</h2>
      <p>${e(brief.task)}</p><h3>What to consider</h3><p>${e(brief.focus)}</p></section>` : ''}
    ${sessions.length ? `<section class="panel pad top-space"><h2>Case sessions</h2>
      ${sessions.map(entry => `<div class="list-line"><div><strong>${e(entry.title)}</strong>
        <small>${e(courseName(entry.courseId))} &middot; ${e(pretty(entry.status))}</small></div>
        <div class="toolbar">${staff() ? link('Manage session', '#case/' + id + '/' + entry.id, 'chevron', 'text') : ''}
        ${entry.status !== 'ready' ? simulationLink(entry, staff() ? 'professor' : 'participant', 'Open simulation', 'primary') : ''}</div>
      </div>`).join('')}</section>` : ''}
    <footer class="toolbar top-space">
      ${staff() && courses().length ? button('Select for a course', 'pick-case:' + id, { glyph: 'plus' }) : ''}
    </footer>`;
}
function rosterPage() {
  return `<section class="panel pad">${actionRow('Course roster', `<div class="toolbar">${button('Add student', 'add-student', { glyph: 'plus', variant: 'primary' })}
    ${button('Import roster', 'import:roster', { glyph: 'download' })}${button('Course invitation', 'invite', { glyph: 'arrowup' })}</div>`)}
    ${course.roster.length ? table(['Student', 'Email', 'Student ID', 'Membership', ''], course.roster.map(member => [
      `<strong>${e(member.user.name)}</strong>`, e(member.user.email), e(member.studentNumber || '—'),
      pill(member.active ? member.user.status === 'active' ? 'Active' : 'Suspended' : 'Removed'),
      button(member.active ? 'Remove' : 'Reinstate', `roster:${member.active ? 'delete' : 'put'}:${member.userId}`, { variant: 'text' }),
    ])) : empty('No students enrolled', 'Add a student, import a roster or share a course invitation.', 'users')}</section>
    <section class="panel pad top-space">${actionRow('Invitations')}
    ${course.invitations.length ? table(['Recipient', 'Expires', 'Status', ''], course.invitations.map(item => [
      e(item.email || 'Shared course link'), date(item.expires),
      pill(item.revoked ? 'Revoked' : item.reconciled ? 'Accepted' : item.expires < Date.now() ? 'Expired' : 'Pending'),
      !item.revoked ? button('Revoke', `revoke:${item.id}`, { variant: 'text' }) : '',
    ])) : '<p class="subtle">No invitations created.</p>'}</section>`;
}
function studentTeams(groups, prefix) {
  return groups.map(team => `<div class="list-line"><div><strong>${e(team.name)}</strong><small>${team.occupied} / ${team.capacity} places</small></div>
    ${team.yours ? pill('Your team') : team.occupied >= team.capacity ? pill('Full') : button('Choose team', `choose-team:${prefix}:${team.id}`)}</div>`).join('');
}
function coursePage() {
  const tabs = staff() ? [['overview','Overview'], ['students','Students'], ['teams','Teams'], ['sessions','Sessions'], ['results','Results']]
    : [['overview','Overview'], ['sessions','Sessions']];
  const section = tab === 'students' && staff() ? rosterPage() : tab === 'teams' && staff() ?
    `<section class="panel pad">${actionRow('Reusable course teams', `<div class="toolbar">${button('Edit teams', 'edit-teams', { glyph: 'users', variant: 'primary' })}
      ${button('Import assignments', 'import:teams', { glyph: 'download' })}</div>`)}
      <p class="subtle">Self-selection is ${course.selectionOpen ? 'open' : 'closed'}.</p>${teamsTable(course.teams)}</section>`
    : tab === 'sessions' ? `<section class="panel pad">${actionRow('Sessions', staff() ? button('Create session', 'new-session', { glyph: 'plus', variant: 'primary' }) : '')}
      ${sessionsTable(course.sessions.filter(item => !item.selectionOpen || staff()))}${!staff() ? course.sessions.filter(item => item.selectionOpen).map(item =>
        `<section><h3>${e(item.title)} · Select a team</h3>${studentTeams(item.teams, item.id)}</section>`).join('') : ''}</section>`
    : tab === 'results' && staff() ? `<section class="panel pad">${actionRow('Course results', link('Open reports', `#reports/${course.id}`, 'chart', 'primary'))}
      ${sessionsTable(course.sessions.filter(item => item.status === 'ended'))}</section>`
    : `<div class="detail-grid"><section class="panel pad">${actionRow('Selected cases', staff() ? button('Select case', 'select-case', { glyph: 'plus' }) : '')}
      ${course.cases.length ? course.cases.map(id => {
        const item = activeCases().find(item => item.caseId === id);
        return `<div class="list-line"><div><strong>${e(item?.title ?? id)}</strong><small>${e(item?.subject ?? 'Release unavailable')}</small></div>
          <div class="toolbar">${item ? caseLink(item, 'text') : ''}${staff() ? button('Remove', `remove-case:${id}`, { variant: 'text' }) : ''}</div></div>`;
      }).join('') : empty('No cases selected', staff() ? 'Choose a case from the active registry.' : 'Your professor will select a case.', 'layers')}</section>
      ${staff() ? `<section class="panel pad">${actionRow('Teaching team', admin() ? button('Assign professor', 'professor', { glyph: 'plus' }) : '')}
      ${course.professors.length ? course.professors.map(person => `<div class="list-line"><div><strong>${e(person.name)}</strong><small>${e(person.email)}</small></div>
      ${admin() ? button('Remove', `remove-professor:${person.id}`, { variant: 'text' }) : ''}</div>`).join('') : '<p class="subtle">No professor assigned.</p>'}</section>`
      : course.selectionOpen ? `<section class="panel pad"><h2>Course team selection</h2>${studentTeams(course.teams, 'course')}</section>` : ''}</div>
      <section class="panel pad top-space">${actionRow('Recent sessions', staff() ? button('Create session', 'new-session', { glyph: 'plus', variant: 'primary' }) : '')}
      ${sessionsTable([...course.sessions].reverse().slice(0, 4), true)}</section>`;
  return pageHeading(course.title, `${course.code} · ${course.term}${course.section ? ` · Section ${course.section}` : ''}`,
    admin() ? button('Edit course', 'edit-course') : '') +
    `<nav class="tabs" aria-label="Course sections">${tabs.map(([key, label]) => `<a class="${tab === key ? 'current' : ''}"
      href="#course/${e(course.id)}/${key}" ${tab === key ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>${section}`;
}
function teamsTable(teams) {
  return teams.length ? table(['Team', 'Members', 'Capacity', 'Representative'], teams.map(team => [
    `<strong>${e(team.name)}</strong>`, e(team.members.map(memberName).join(', ') || 'Unassigned'), team.capacity, e(team.representative ? memberName(team.representative) : '—'),
  ])) : empty('No teams saved', 'Create teams or import team assignments.', 'users');
}
function userPage() {
  return pageHeading('Users', 'Manage platform accounts and access.', button('Add user', 'add-user', { glyph: 'plus', variant: 'primary' })) +
    `<section class="panel pad">${actionRow('Platform accounts', `<label class="search">${icon('search', 18)}<input id="user-search" type="search" placeholder="Search users" aria-label="Search users"></label>`)}
    ${table(['Name', 'Email', 'Role', 'Status', ''], home.users.map(user => [
      `<span class="name-cell"><span class="avatar pale">${e(initials(user.name))}</span><strong>${e(user.name)}</strong></span>`,
      e(user.email), e(pretty(user.role)), pill(user.status), button('Edit', `edit-user:${user.id}`, { variant: 'text' }),
    ]))}</section>`;
}
function countdownMarkup(s) {
  if (s.deadline == null && s.remainingMs == null) return '';
  const seconds = Math.max(0, Math.ceil((s.deadline == null ? s.remainingMs : s.deadline - s.serverTime) / 1000));
  return `<span class="pill timer">${icon('clock', 15)} ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} remaining</span>`;
}
function sessionPage(standalone) {
  const s = session;
  const classView = simulationLink(s, 'projection', 'Projector', 'secondary', 'monitor') +
    simulationLink(s, 'professor', 'Open case', 'secondary');
  if (!staff()) return pageHeading(s.title, `${s.caseTitle} · ${pretty(s.mode)} · ${pretty(s.pacing)}`,
    simulationLink(s, 'participant', 'Open simulation', 'primary')) + `<section class="panel pad"><div class="section-header">
      <h2>${e(s.stage?.title || 'Your session')}</h2>${pill(s.status)}${countdownMarkup(s)}</div>
      <p>${s.teamLabel ? `Your team is ${e(s.teamLabel)}. ` : ''}${e(s.stage?.title ? 'Open the simulation to view your evidence and decisions.' : 'Waiting for the professor to release the first stage.')}</p></section>`;
  const controls = s.reopening ? '' : s.status === 'ready' ? button('Start session', 'class:start', { glyph: 'play', variant: 'primary' }) :
    s.status === 'live' ? button('Pause', 'class:pause') + button('End session', 'class:end') :
    s.status === 'paused' ? button('Resume', 'class:resume', { variant: 'primary' }) + button('End session', 'class:end') : '';
  const stats = [['Joined', s.joined, 'users'], ['Eligible respondents', s.eligible, 'layers'],
    ['Accepted', s.accepted, 'chart'], ['Voting', s.voting, 'clock']];
  return pageHeading(s.title, `${courseName(s.courseId)} · ${pretty(s.mode)} · ${pretty(s.pacing)}${s.method ? ` · ${pretty(s.method)}` : ''}`,
    (s.status !== 'ready' ? classView : '') + controls +
    (s.reopenRound ? button('Reopen to Live', 'class:reopen', { glyph: 'play', variant: 'primary' }) : '')) +
    (s.status === 'ready' ? `<div class="detail-grid"><section class="panel pad"><h2>Classroom setup</h2>
      <dl class="modes"><div><dt>Case release</dt><dd>${e(s.caseTitle)} · v${e(s.version)}</dd></div><div><dt>Participation</dt><dd>${e(pretty(s.mode))}</dd></div>
      <div><dt>Pacing</dt><dd>${e(pretty(s.pacing))}</dd></div></dl></section>
      <section class="panel pad"><h2>Before you start</h2><p>${e(s.mode === 'demonstration' ? 'Open the projector and record one response after class discussion.'
        : s.mode === 'team' ? 'Every active student needs a team. Use your saved course teams or create a temporary grouping.'
          : 'Students in the current roster are admitted automatically when the session starts.')}</p>
      ${s.mode === 'team' ? button('Set up teams', 'session-teams', { glyph: 'users' }) + button('Import teams', 'import-session-teams', { glyph: 'download' }) : ''}
      ${s.teams ? teamsTable(s.teams) : ''}</section></div>` :
    `<div class="stats">${stats.map(([label,value,glyph]) => `<div class="stat"><span class="stat-icon blue">${icon(glyph,18)}</span><span><b>${value}</b><small>${label}</small></span></div>`).join('')}</div>
      <div class="detail-grid"><section class="panel pad"><div class="section-header"><h2>${e(s.stage?.title || 'Case stage')}</h2>${pill(s.status)}</div>
      <div class="stage-meta">${countdownMarkup(s)}<span>${s.accepted} of ${s.eligible} responses · ${s.missing} missing</span></div>
      ${s.stage?.prompt ? `<p>${e(s.stage.prompt.title)}</p>` : ''}
      ${s.pacing === 'independent' ? `<p>${s.checkpoint} respondents waiting at the checkpoint.</p>` : ''}
      ${s.transitioning ? `<p class="notice">${s.reopening ? 'Waiting for the case to reopen responses.' : 'Waiting for the case to acknowledge the next stage.'}</p>` : ''}
      ${s.deliveryError ? `<p class="notice">${e(s.deliveryError)}</p>` : ''}
      <div class="toolbar">${s.action && s.status === 'live' && !s.transitioning && !s.pendingEvents ? button(s.action.label, `class:${s.action.id}`, { glyph: 'arrow', variant: 'primary' }) : ''}
        ${s.deadline && s.status === 'live' && !s.reopening ? button('Extend timer', 'extend') : ''}
        ${s.pendingEvents ? button('Retry case delivery', 'class:retry') : ''}</div>
      ${s.action ? `<p class="subtle">${e(s.action.effect)}</p>` : ''}</section>
      <section class="panel pad"><h2>Facilitation</h2><p>Review the private guide, manage participants or share a comparison.</p>
      <div class="toolbar">${button('Facilitator guide', 'guide', { glyph: 'book' })}${button('Comparison', 'comparison', { glyph: 'chart' })}
      ${s.mode !== 'demonstration' && ['live','paused'].includes(s.status) && !s.reopening ? button('Manage participants', 'participants', { glyph: 'users' }) : ''}</div></section></div>
      <section class="panel pad top-space">${actionRow('Private decision history', standalone ? '' : link('Course reports', `#reports/${s.courseId}/${s.id}`, 'arrow', 'text'))}
      ${history ? reportDetails(history, true) : ''}</section>`);
}
function reportDetails(report, expandable = false) {
  const choiceSummaries = report.participation.map(round => `<div class="report-round"><div><h4>${e(round.title)}</h4>
      <p>${round.submitted}/${round.expected} submitted · ${round.missing} missing · ${round.pending} awaiting</p></div>
      <div class="bar-group">${Object.entries(round.distribution).map(([choice, count]) => `<span><b>${e(choice)}</b> ${count} (${Math.round(count / round.submitted * 100)}%)</span>`).join('')}</div></div>`).join('');
  return `${report.change ? `<p class="notice"><strong>${e(report.change.percent == null ? 'Unavailable' : report.change.percent + '%')}</strong>
    changed their recommendation · ${report.change.changed} of ${report.change.matched} matched respondents</p>` : ''}
    ${choiceSummaries}
    ${report.rows.length ? table(['Respondent', 'Decisions'], report.rows.map(row => [
      `<strong>${e(row.label)}</strong>`, row.decisions.length ? row.decisions.map(entry => `<div class="report-entry">
        <b>${e(entry.title)}</b> · ${e(entry.choice ?? entry.status)}${entry.delivery === 'pending' ? ' · Outcome pending' : ''}
        ${entry.score != null ? ` · Score ${e(entry.score)}` : ''}
        ${entry.metrics?.length ? `<small>${entry.metrics.map(metric => `${e(metric.label)}: ${e(metric.value)} ${e(metric.unit ?? '')}`).join(' · ')}</small>` : ''}
        ${entry.excerpt ? `<blockquote>${e(entry.excerpt)}</blockquote>` : ''}
        ${expandable && entry.response ? `<details><summary>Evidence, reasoning and outcome</summary>
          ${entry.evidence?.map(item => `<p><b>${e(item.title)}</b> · ${e(item.source)}<br>${e(item.text)}</p>`).join('') ?? ''}
          ${Object.entries(entry.response).filter(([key]) => !['label','choice'].includes(key)).map(([key,value]) => `<p><b>${e(pretty(key))}</b> · ${e(value)}</p>`).join('')}
          ${entry.consequence ? `<p><b>${e(entry.consequence.label)}</b> · ${e(entry.outcome)}</p>
            ${['business','reputation','ethics'].filter(key => entry.consequence[key]).map(key => `<p><b>${e(pretty(key))}</b> · ${e(entry.consequence[key])}</p>`).join('')}` : ''}
          <p>${entry.elapsedSeconds} seconds to submit</p></details>` : ''}</div>`).join('') : 'No decisions yet',
    ])) : '<p class="subtle">No respondents recorded.</p>'}`;
}
function reportsPage() {
  const selected = home.courses.find(item => item.id === filters.courseId);
  const visible = filters.visibility ?? 'private';
  const list = home.sessions.filter(item => item.courseId === filters.courseId);
  return pageHeading('Reports', 'Review classroom participation, decisions and case metrics.',
    selected ? button('Prepare exports', 'export', { glyph: 'download', variant: 'primary' }) : '') +
    `<section class="panel pad"><form id="report-filters" class="filters">
      ${select('Course', 'courseId', [['','Choose a course'], ...courses()], filters.courseId)}
      ${select('Case', 'caseId', [['','All cases'], ...new Map(list.map(item => [item.caseId, item.caseTitle]))], filters.caseId)}
      ${select('Session', 'sessionId', [['','All sessions'], ...list.map(item => [item.id, item.title])], filters.sessionId)}
      ${select('Release', 'version', [['','All releases'], ...new Set(list.map(item => item.version))], filters.version)}
      ${select('Participation', 'mode', [['','All modes'], ...participation], filters.mode)}
      ${select('Visibility', 'visibility', ['private','anonymous','named'], visible)}
      ${field('From', 'from', { type: 'date', optional: true, value: filters.from })}
      ${field('Through', 'to', { type: 'date', optional: true, value: filters.to })}
      <button class="button primary">Apply filters</button></form></section>
      ${reports?.compatible?.length > 1 ? `<section class="panel pad top-space"><h2>Comparable rounds</h2>
        ${table(['Case','Mode','Release','Round','Sessions','Submitted','Missing'], reports.compatible.map(item => [
          e(item.case), e(pretty(item.mode)), e(item.version), e(item.stage), item.sessions, `${item.submitted} / ${item.expected}`, item.missing]))}</section>` : ''}
      ${reports?.metricGroups?.length ? `<section class="panel pad top-space"><h2>Case metrics</h2>
        ${table(['Case','Mode','Metric','Definition','Observations','Result'], reports.metricGroups.map(item => [
          e(item.case), e(pretty(item.mode)), e(item.label), e(item.definitionVersion), item.observations,
          e(item.average != null ? `${item.average} ${item.unit}` : Object.entries(item.distribution).map(([key,value]) => `${key} (${value})`).join(', '))]))}</section>` : ''}
      ${reports?.reports.length ? reports.reports.map(report => `<section class="panel pad top-space">
        ${actionRow(report.title, pill(report.visibility))}<p class="subtle">v${e(report.version)} · ${e(pretty(report.mode))} · ${date(report.started)} · Sample ${report.sample}</p>
        <p class="subtle">Joined ${report.joined ?? '—'} of ${report.eligibleStudents ?? '—'} students</p>${reportDetails(report, visible === 'private')}</section>`).join('') :
        `<section class="panel top-space">${empty(selected ? 'No matching sessions' : 'Choose a course', selected ? 'Try choosing a different reporting period or case.' : 'Select a course to view its results.', 'chart')}</section>`}`;
}
let signInRoute = '#overview';
function guidancePage() {
  document.title = 'Guidance | CaSim';
  const areas = [
    ['grid', 'Overview', 'Check your courses and recent sessions when you sign in.'],
    ['book', 'Courses', 'Open your class to find its cases and sessions. Professors can also manage enrolment and teams here.'],
    ['layers', 'Case navigator', 'Browse cases by learning objective. Open a briefing to see what you will practise. For a live exercise, go to Sessions.'],
    ['play', 'Sessions', 'Find a live exercise or revisit a previous one. A session is one run of a case for a specific class.'],
    ['chart', 'Reports', 'Professors and administrators can filter sessions, prepare a snapshot and download an Excel or PDF report.'],
    ['users', 'Users', 'Administrators manage accounts and roles here. Course membership is managed under Courses.'],
    ['settings', 'Operations', 'Administrators can check case delivery, pending events and recent audit activity.']
  ];
  root.innerHTML = `<main class="guidance">
    <header><a class="brand auth-brand" href="${e(signInRoute)}">${logo()}</a>
      ${link(inviteToken ? 'Return to invitation' : 'Sign in', signInRoute, 'arrow', 'primary')}</header>
    <div class="guide-intro"><h1 tabindex="-1">Guidance</h1>
      <p>In CaSim, your class works through a case, makes decisions and discusses the results. Choose your role to see how to get started.</p></div>
    <section aria-label="Getting started by role" class="guide-roles">
      <details open><summary>Student</summary><ol>
        <li>Open your course invitation. Sign in or select <strong>Create a student account</strong> if offered, then confirm enrolment.</li>
        <li>Go to <strong>Sessions</strong> and choose your class exercise. Once it starts, select <strong>Open simulation</strong>.</li>
        <li>Read the evidence and follow the prompt. Submit your own answer in individual mode. In team mode, agree on one response together before submitting.</li>
        <li>Check that your response was recorded. Follow your professor’s instructions for the next round or discussion.</li>
      </ol></details>
      <details><summary>Professor</summary><ol>
        <li>Browse <strong>Case navigator</strong> and choose a case that fits your learning objective.</li>
        <li>Open your course and add the case. For individual work, enrol students first. For team work, assign each active student to one team.</li>
        <li>Select <strong>Create session</strong> and choose the participation mode. Use demonstration mode to lead the exercise and enter a class response yourself.</li>
        <li>Start the session. Keep the dashboard open for controls and use <strong>Projector</strong> for the classroom display. Close each round before revealing the next stage.</li>
        <li>Discuss the results, then open <strong>Reports</strong> to review or export the session.</li>
      </ol></details>
      <details><summary>Administrator</summary><ol>
        <li>Use <strong>Users</strong> to set up professor accounts. Create a course under <strong>Courses</strong> and assign its professor.</li>
        <li>To add a prepared case application, open <strong>Case navigator</strong>, select <strong>Register application</strong> and choose an approved endpoint.</li>
        <li>Select <strong>Register and verify</strong>. Test the release before selecting <strong>Activate</strong> to make it available for new sessions.</li>
        <li>Check <strong>Operations</strong> if a session is waiting for the case service.</li>
      </ol></details>
    </section>
    <section><h2>Find your way around</h2><p>Your role determines which sections you see after signing in.</p>
      <dl>${areas.map(([glyph, name, detail]) => `<div><dt>${icon(glyph, 18)}${name}</dt><dd>${detail}</dd></div>`).join('')}</dl>
    </section>
    <section><h2>Common questions</h2>
      <details><summary>Why can’t I see my course?</summary><p>Check that you signed in with the account you used to join. Reopen your invitation to confirm enrolment. If the link has expired, ask your professor for a new one.</p></details>
      <details><summary>Why can I only see the case briefing?</summary><p>The briefing introduces the case. Go to <strong>Sessions</strong> and select <strong>Open simulation</strong> after your professor starts the exercise. If the window does not appear, allow pop-ups for CaSim and try again.</p></details>
      <details><summary>What if I missed a round?</summary><p>Tell your professor which round you missed. If the professor reopens it, participants who still owe a response can submit. Previously recorded answers are preserved.</p></details>
    </section>
  </main>`;
  window.scrollTo(0, 0);
  root.querySelector('h1').focus({ preventScroll: true });
}
async function loginPage(token = paintId) {
  document.title = 'Sign in · CaSim';
  let info;
  if (inviteToken) {
    try { info = await api('/invitations/info?token=' + encodeURIComponent(inviteToken)); }
    catch (error) { toast(error.message, true); }
  }
  const demo = (await api('/health').catch(() => ({}))).demo;
  if (token !== paintId) return;
  signInRoute = location.hash || '#overview';
  root.innerHTML = `<main class="auth"><section class="auth-form"><div class="auth-links"><a class="brand auth-brand" href="/">${logo()}</a>
    ${link('Guidance', '#guidance', 'book', 'text')}</div>
    <div><h1>${info ? `Join ${e(info.title)}` : 'Sign in to CaSim'}</h1><p>${info ? e(info.term) : 'Open your classroom workspace.'}</p>
    <form id="login">${field('Email address','email',{ type: 'email', auto: 'username' })}${field('Password','password',{ type: 'password', auto: 'current-password' })}
      <p class="form-error" role="alert"></p><button class="button primary wide">Sign in ${icon('arrow', 18)}</button></form>
    ${info ? button('Create a student account', 'invite-register', { variant: 'text' }) : ''}
    ${demo && !info ? `<div class="local-signin"><p>Fictional classroom accounts</p><div class="toolbar">
      ${button('Administrator', 'demo:administrator')}${button('Professor', 'demo:professor')}${button('Student', 'demo:student')}</div></div>` : ''}</div>
    <small>Case simulation hub</small></section><aside class="auth-art"><div>
      <h2>Classroom case simulations</h2><p>Browse by learning objective and run exercises for a class, individuals or teams.</p></div></aside></main>`;
  root.querySelector('#login').onsubmit = async event => {
    event.preventDefault();
    try { await api('/auth/login', data(event.currentTarget)); await load(); }
    catch (error) { root.querySelector('.form-error').textContent = error.message; }
  };
}
function contactSupport() {
  if (!admin()) return;
  const address = home.supportEmail;
  const areas = { overview: 'Overview', courses: 'Courses', course: 'Course', cases: 'Case navigator',
    case: 'Case briefing', sessions: 'Sessions', session: 'Session management', reports: 'Reports',
    users: 'Users', operations: 'Operations' };
  const area = managingSession() ? areas.session : areas[route()[0]] || 'Other';
  const context = [area, 'CaSim build ' + home.build].join(' · ');
  const form = modal('Contact support', `
    <p>To <strong>${e(address)}</strong></p>
    <label class="field">Subject<input name="subject" required maxlength="90" placeholder="Briefly describe the issue"></label>
    <label class="field">What happened?<textarea name="details" required maxlength="1200" rows="6"
      placeholder="What were you trying to do? Include the steps and any error message."></textarea></label>
    <p class="subtle">Leave out passwords, invitation links and student information.</p>
    <p class="subtle">Included in the email: ${e(context)}</p>
    <p>Review and send the draft in your email app. If it doesn’t open, copy the details into webmail.</p>
    ${button('Copy details', 'copy', { variant: 'secondary' })}
    <span role="status" class="subtle"></span>`, values => {
      const { subject, body } = message(values);
      const to = encodeURIComponent(address).replace('%40', '@');
      location.href = 'mailto:' + to + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
      return false;
    }, { label: 'Open email draft' });
  function message(values) {
    if (!values.subject.trim() || !values.details.trim()) throw new Error('Enter a subject and describe the issue.');
    return { subject: '[CaSim] ' + values.subject.trim(), body: values.details.trim() + '\r\n\r\n' + context };
  }
  form.querySelector('[data-action="copy"]').onclick = async () => {
    if (!form.reportValidity()) return;
    const feedback = form.querySelector('[role="status"]');
    try {
      const { subject, body } = message(data(form));
      await navigator.clipboard.writeText('To: ' + address + '\nSubject: ' + subject + '\n\n' + body);
      feedback.textContent = 'Copied for webmail.';
    } catch {
      feedback.textContent = 'Select and copy the details manually.';
    }
  };
}
async function operations() {
  const out = await api('/operations');
  return pageHeading('Operations', `Hub build ${out.build}`) + `<section class="panel pad"><h2>Case delivery</h2>${out.sessions.length ?
    table(['Session','Release','Status','Pending','Service status'], out.sessions.map(item =>
      [e(item.title), e(item.version), pill(item.status), e(item.waiting), e(item.caseStatus ?? 'Ready')])) : empty('No existing sessions','Event delivery begins when a session starts.','settings')}
    </section><section class="panel pad top-space"><h2>Recent audit activity</h2>${table(['Time (UTC)','Action','Resource'], out.audit.map(item =>
      [e(item.created), e(item.action), e(item.resource)]))}</section>`;
}
async function load(options = {}) {
  const token = ++paintId;
  const [page, key, child] = route();
  if (windowCaseId !== null && (page !== 'case' || key !== windowCaseId)) {
    location.replace('#case/' + windowCaseId);
    return;
  }
  const standalone = page === 'case';
  const id = standalone && child ? child : key;
  if (page === 'guidance') return guidancePage();
  try {
    home = await api('/home');
  } catch (error) {
    if (token !== paintId) return;
    if (standalone) return unavailable(error.status === 401
      ? 'Sign in from the main window and try again.' : 'Unable to reach the case. Check your connection and try again.');
    if (error.status === 401) { home = null; await loginPage(token); return; }
    root.innerHTML = `<main class="launch-page"><h1>CaSim</h1><p role="alert">${e(error.message)}</p><a href="/">Reload workspace</a></main>`;
    return;
  }
  if (token !== paintId) return;
  if (inviteToken && !standalone) {
    const info = await api('/invitations/info?token=' + encodeURIComponent(inviteToken)).catch(error => ({ error: error.message }));
    if (token !== paintId) return;
    root.innerHTML = `<main class="launch-page"><a class="brand auth-brand" href="/">${logo()}</a><h1>${e(info.title ?? 'Course invitation')}</h1>
      <p>${e(info.error ?? info.term)}</p>${info.error ? '' : button('Confirm enrolment', 'accept-invite', { variant: 'primary' })}
      ${button('Sign out', 'logout', { variant: 'text' })}</main>`;
    return;
  }
  try {
    let title, html, active = page;
    if (page === 'course') {
      course = await api('/courses/' + id);
      tab = child ?? 'overview';
      title = course.title;
      active = 'courses';
      html = coursePage();
    } else if (managingSession()) {
      if (standalone && (!staff() || !home.sessions.some(s => s.caseId === key && s.id === id))) return unavailable('Session unavailable for this case.');
      const updated = await api(`/sessions/${id}/context`);
      if (token !== paintId) return;
      if (options.poll && session?.id === id && session?.revision === updated.revision) {
        const timer = root.querySelector('.stage-meta .timer') || root.querySelector('.section-header .timer');
        if (timer) timer.outerHTML = countdownMarkup(updated);
        return;
      }
      session = updated;
      if (staff()) {
        [course, history] = await Promise.all([api('/courses/' + session.courseId), api(`/sessions/${id}/history`)]);
      }
      title = session.title;
      active = 'sessions';
      html = sessionPage(standalone);
    } else if (page === 'reports' && staff()) {
      if (!options.preserveFilters && id && (filters.courseId !== id || child)) filters = { courseId: id, sessionId: child, visibility: 'private' };
      if (!filters.courseId && courses().length === 1) filters.courseId = courses()[0][0];
      reports = filters.courseId ? await api(`/courses/${filters.courseId}/reports?${params(filters)}`) : null;
      title = 'Reports'; html = reportsPage();
    } else if (page === 'cases') {
      title = navigatorTitle; html = caseNavigator();
    } else if (page === 'case') {
      const item = activeCases().find(item => item.caseId === id);
      if (!item) return unavailable('This case has no active release. If it remains unavailable, contact your course administrator.');
      title = item.title;
      html = caseDetails(item);
    } else if (page === 'courses') {
      title = 'Courses'; html = coursesPage();
    } else if (page === 'sessions') {
      title = 'Sessions'; html = pageHeading('Sessions', 'Open a live session or revisit an earlier exercise.') +
        `<section class="panel pad">${sessionsTable([...home.sessions].reverse())}</section>`;
    } else if (page === 'users' && admin()) {
      title = 'Users'; html = userPage();
    } else if (page === 'operations' && admin()) {
      title = 'Operations'; html = await operations();
    } else {
      title = 'Overview'; active = 'overview'; html = overview();
    }
    if (token !== paintId) return;
    if (standalone) return renderCase(title, html);
    shell(title, html, active);
    root.querySelector('#report-filters')?.addEventListener('submit', event => {
      event.preventDefault();
      const next = data(event.currentTarget);
      if (next.courseId !== filters.courseId) { next.sessionId = ''; next.version = ''; next.caseId = ''; }
      filters = next;
      load({ preserveFilters: true });
    });
    root.querySelector('#user-search')?.addEventListener('input', event => {
      const value = event.currentTarget.value.toLowerCase().trim();
      for (const row of root.querySelectorAll('tbody tr')) row.hidden = !row.textContent.toLowerCase().includes(value);
    });
  } catch (error) {
    if (token !== paintId) return;
    if (standalone) return unavailable(error.status < 500 ? error.message : 'Unable to load the session. Please try again in a moment.');
    shell('Workspace', `<section class="panel pad"><h1>Page unavailable</h1><p role="alert">${e(error.message)}</p>${link('Return to overview', '#overview', 'arrow')}</section>`, '');
  }
}
function accountForm(person) {
  const role = person ? select('Status','status',['active','suspended'],person.status) : select('Role', 'role', ['professor','student','administrator']);
  modal(person ? 'Edit user' : 'Add user',
    field('Full name','name',{ value: person?.name }) + (!person ? field('Email address','email',{ type: 'email' }) : '') + role +
    field(person ? 'New password' : 'Temporary password','password',{ type: 'password', optional: Boolean(person), minlength: 12, auto: 'new-password' }),
    async values => {
      if (!values.password) delete values.password;
      await api(person ? '/users/' + person.id : '/users', values, person ? 'PATCH' : 'POST');
      await refresh(person ? 'Account updated.' : 'User added.');
    }, { label: person ? 'Save changes' : 'Add user' });
}
function courseForm(edit) {
  modal(edit ? 'Edit course' : 'Add course', field('Course title','title',{ value: edit?.title, hint: 'Business Ethics' }) +
    (!edit ? field('Course code','code',{ hint: 'ETH 301' }) : '') + field('Term','term',{ value: edit?.term, hint: 'Spring 2027' }) +
    (!edit ? field('Section','section',{ optional: true }) : check('Archive the course', 'archived', edit.archived)),
    async values => {
      const item = await api(edit ? '/courses/' + edit.id : '/courses',
        edit ? { ...values, archived: values.archived === 'on' } : values, edit ? 'PATCH' : 'POST');
      toast(edit ? 'Course updated.' : 'Course added.');
      go('course/' + item.id);
    }, { label: edit ? 'Save changes' : 'Add course' });
}
function invitationResult(result) {
  if (!result.link) {
    toast(result.status === 'enrolled' ? 'Student enrolled.' : 'An invitation is already pending.');
    return;
  }
  modal('Course invitation', `<div class="invite-view">${result.qr ? `<img src="${e(result.qr)}" alt="QR code for the course invitation" width="180" height="180">` : ''}
    <label class="field">Invitation link<input readonly value="${e(result.link)}"></label>
    ${button('Copy invitation link', 'copy', { glyph: 'arrowup', variant: 'primary' })}</div>`);
  dialog.querySelector('[data-action="copy"]').onclick = async () => {
    await navigator.clipboard.writeText(result.link);
    toast('Invitation link copied.');
  };
}
function registrationForm(sent = false, entered = {}) {
  modal('Create a student account', field('Full name','name',{ value: entered.name }) +
    field('Email address','email',{ type: 'email', value: entered.email }) +
    (sent ? field('Verification code','code') + field('Password','password',{ type: 'password', minlength: 12, auto: 'new-password' }) : ''),
    async values => {
      if (!sent) {
        const result = await api('/invitations/verify-email', { token: inviteToken, email: values.email });
        registrationForm(true, values);
        if (result.local) toast('Verification is ready in the local test mailbox.');
      } else {
        const result = await api('/invitations/register', { ...values, token: inviteToken });
        location.href = '/#course/' + result.courseId;
      }
    }, { label: sent ? 'Create account and join' : 'Send verification code',
      description: sent ? 'Enter the verification code sent to your email.' : 'Verify the email address you want to use for this course.' });
}
function sessionForm() {
  const available = caseOptions().filter(([id]) => course.cases.includes(id));
  if (!available.length) return toast('Select an active case in this course first.', true);
  const form = modal('Create session',
    select('Case','caseId',available,'',available.length > 1 ? 'Choose a case' : '') +
    field('Session title','title',{ optional: true }) + select('Participation','mode',participation) +
    select('Pacing','pacing',['manual','automatic','timed','independent']) +
    `<div id="team-method" hidden>${select('Team submission','method', [['representative','Representative'],['majority','Majority vote'],
      ['unanimous','Unanimous agreement'],['any_member','Any member']])}</div>
    <div id="round-duration" hidden>${field('Default seconds per round','roundSeconds',{ type:'number',min:1,max:7200,value:300 })}<div id="round-overrides"></div></div>`,
    async values => {
      const roundSecondsByStage = Object.fromEntries(Object.entries(values).filter(([key,value]) => key.startsWith('seconds:') && value)
        .map(([key,value]) => [key.slice(8),Number(value)]));
      const item = await api(`/courses/${course.id}/sessions`, { ...values, roundSecondsByStage });
      toast('Session created.');
      go('session/' + item.id);
    }, { label: 'Create session', description: course.title });
  form.mode.onchange = () => { form.querySelector('#team-method').hidden = form.mode.value !== 'team'; };
  form.pacing.onchange = () => { form.querySelector('#round-duration').hidden = form.pacing.value !== 'timed'; };
  const renderOverrides = () => {
    const item = activeCases().find(item => item.caseId === form.caseId.value);
    form.querySelector('#round-overrides').innerHTML = item?.rounds?.length > 1 ?
      `<details><summary>Set individual round lengths</summary>${item.rounds.map(round =>
        field(`${round.title} (seconds)`,`seconds:${round.id}`,{ type:'number',min:1,max:7200,optional:true })).join('')}</details>` : '';
  };
  form.caseId.onchange = renderOverrides;
  renderOverrides();
}
function teamsEditor(temporary, supplied) {
  const groups = supplied ?? (temporary ? session.teams ?? course.teams : course.teams);
  teamDraft = { temporary, teams: structuredClone(groups), open: temporary ? session.selectionOpen : course.selectionOpen, useCourse: temporary && session.teams === null && !supplied };
  if (!teamDraft.teams.length) teamDraft.teams.push({ name: 'Team 1', capacity: 4, members: [] });
  renderTeamEditor();
}
function renderTeamEditor() {
  const students = course.roster.filter(item => item.active && item.user.status === 'active');
  const draft = teamDraft;
  const form = modal(draft.temporary ? 'Temporary session teams' : 'Edit course teams', `
    ${draft.temporary ? check('Use the saved course teams', 'useCourse', draft.useCourse) : ''}
    ${check('Allow student self-selection before launch', 'selectionOpen', draft.open)}
    <div class="toolbar team-toolbar">${button('Add team', 'team-add', { glyph: 'plus' })}${button('Random allocation', 'team-random', { glyph: 'users' })}</div>
    <div class="team-grid">${draft.teams.map((team,index) => `<div class="team-box">
      <div class="columns">${field('Team name','team-' + index,{ value: team.name })}
      ${field('Capacity','capacity-' + index,{ type:'number', min:1, max:500, value:team.capacity || Math.max(4, team.members.length) })}</div>
      <details><summary>Members (${team.members.length})</summary>
      ${students.map(member => check(member.user.name, `member-${index}-${member.userId}`, team.members.includes(member.userId))).join('') || '<p>No active students.</p>'}</details>
      ${select('Representative','rep-' + index,[['','First assigned member'],...students.map(item => [item.userId,item.user.name])],team.representative)}
      ${button('Remove team', 'team-remove:' + index, { variant:'text' })}</div>`).join('')}</div>`,
  async (_values, form) => {
    captureTeams(form);
    const payload = { teams:draft.teams, selectionOpen: draft.open, useCourseTeams: draft.useCourse, revision: session?.revision };
    await api(draft.temporary ? `/sessions/${session.id}/teams` : `/courses/${course.id}/teams`, payload, 'PUT');
    await refresh('Team allocation saved.');
  }, { label: 'Save teams', description: course.title });
  form.addEventListener('change', event => {
    const match = event.target.name?.match(/^member-(\d+)-(.+)$/);
    if (!match || !event.target.checked) return;
    for (const input of form.querySelectorAll('input[type=checkbox]')) {
      if (input !== event.target && input.name.startsWith('member-') && input.name.endsWith('-' + match[2])) input.checked = false;
    }
  });
}
function captureTeams(form) {
  const values = data(form);
  teamDraft.open = values.selectionOpen === 'on';
  teamDraft.useCourse = values.useCourse === 'on';
  teamDraft.teams = teamDraft.teams.map((team,index) => ({ id:team.id, name:values['team-' + index],
    capacity:Number(values['capacity-' + index]), representative:values['rep-' + index],
    members:Object.keys(values).filter(name => name.startsWith(`member-${index}-`)).map(name => name.slice(`member-${index}-`.length)) }));
}
function fileImport(kind, targetSession) {
  modal(kind === 'teams' ? 'Import team assignments' : 'Import course roster', `
    <p>Preview ${kind === 'teams' ? 'team assignments by email and team name' : 'students by full name, email and optional student ID'} before applying.</p>
    ${link('Download template', originPath(`/courses/${course.id}/roster-template?kind=${kind}`), 'download', 'text')}
    <label class="field">Spreadsheet <input name="file" type="file" accept=".csv,.xlsx" required></label>
    <details><summary>Match custom column names</summary>${field('Email column','email',{ value:'email' })}
      ${kind === 'teams' ? field('Team name column','team_name',{ value:'team_name' }) :
        field('Full name column','full_name',{ value:'full_name' }) + field('Student identifier column','student_id',{ value:'student_id', optional:true })}</details>`,
  async (_values, form) => {
    const file = form.file.files[0];
    if (file.size > 5_000_000) throw new Error('Choose a file smaller than 5 MB.');
    const content = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const { file: ignored, ...columns } = data(form);
    importResult = await api(`/courses/${course.id}/imports`, { filename: file.name, content, columns, kind, sessionId: targetSession });
    modal('Review import', table(['Row','Email','Result','Notes'], importResult.rows.map(row =>
      [row.row,e(row.data.email),pill(row.status),e(row.message ?? row.data.team_name ?? '')])), async () => {
      const result = await api(`/imports/${importResult.id}/confirm`, {});
      await refresh(kind === 'teams' ? 'Team assignments imported.' : `${result.enrolled} enrolled · ${result.invited} invited.`);
      if (result.invitations?.length) modal('Private invitation links', result.invitations.map(item =>
        `<label class="field">${e(item.email)}<input readonly value="${e(item.link)}"></label>`).join(''));
    }, { label: 'Confirm import', description: course.title });
  }, { label: 'Preview rows' });
}
function caseWindow() {
  const opened = window.open('', '_blank', 'popup,width=1200,height=850');
  if (opened) opened.opener = null;
  return opened;
}
async function classAction(action, extra = {}) {
  await api(`/sessions/${session.id}/actions`, { action, revision: session.revision, caseRevision: session.caseRevision, requestId: reqId(), ...extra });
  await refresh('Session updated.');
}
async function comparisonDialog(visibility = 'anonymous', scope = {}) {
  const out = await api(`/sessions/${session.id}/comparisons`, { action:'preview', visibility, ...scope });
  reportScope = scope;
  const form = modal('Class comparison', `
    ${select('Visibility','visibility',['anonymous','named'],visibility)}
    <p class="subtle">Preview the classroom view before release. Distinctive answers can identify a small group even when names are hidden.</p>
    <details><summary>Choose rounds, respondents and excerpts</summary>
      <fieldset><legend>Rounds</legend>${history.participation.map(item => check(item.title,`stage:${item.stage}`, !scope.stages?.length || scope.stages.includes(item.stage))).join('')}</fieldset>
      <fieldset><legend>Respondents</legend>${session.respondents.map(item => check(item.label,`person:${item.id}`, !scope.respondents?.length || scope.respondents.includes(item.id))).join('')}</fieldset>
      ${select('Excerpt respondent','excerptPerson',[['','No excerpt'],...session.respondents.map(item => [item.id,item.label])],scope.excerpts?.[0]?.respondentId)}
      ${select('Excerpt round','excerptStage',history.participation.map(item => [item.stage,item.title]),scope.excerpts?.[0]?.stage)}
      ${field('Redacted excerpt','excerpt',{ optional:true,value:scope.excerpts?.[0]?.text })}
      ${check('I reviewed this excerpt for private information','approveExcerpts',scope.approveExcerpts)}
    </details>
    <div class="toolbar">${button('Update preview','comparison-preview')}${session.comparison ? button('Hide comparison','comparison-hide') : ''}</div>
    ${reportDetails(out.report)}${visibility === 'named' ? check('Show student or team names to the class','confirm') : ''}`,
  async values => {
    const next = comparisonScope(values);
    if (values.visibility !== visibility || JSON.stringify(next) !== JSON.stringify(reportScope)) {
      await comparisonDialog(values.visibility, next);
      return false;
    }
    await api(`/sessions/${session.id}/comparisons`, { action:'release', visibility, revision:session.revision, confirm:values.confirm === 'on', ...next });
    await refresh('Comparison released to the class.');
  }, { label: 'Release to class' });
  form.visibility.onchange = async () => {
    try { await comparisonDialog(form.visibility.value, comparisonScope(data(form))); }
    catch (error) { toast(error.message,true); }
  };
}
function comparisonScope(values) {
  const stages = Object.keys(values).filter(key => key.startsWith('stage:')).map(key => key.slice(6));
  const respondents = Object.keys(values).filter(key => key.startsWith('person:')).map(key => key.slice(7));
  if (history.participation.length && !stages.length) throw new Error('Select at least one round for the comparison.');
  if (session.respondents.length && !respondents.length) throw new Error('Select at least one respondent for the comparison.');
  const result = {};
  if (stages.length && stages.length !== history.participation.length) result.stages = stages;
  if (respondents.length && respondents.length !== session.respondents.length) result.respondents = respondents;
  if (values.excerptPerson && values.excerpt) {
    result.excerpts = [{ respondentId:values.excerptPerson, stage:values.excerptStage, text:values.excerpt }];
    result.approveExcerpts = values.approveExcerpts === 'on';
  }
  return result;
}
function participantDialog() {
  const members = course.roster.filter(item => item.active).map(item => [item.userId,item.user.name]);
  const enrolled = new Set(session.respondents.flatMap(item => item.members));
  const teams = session.respondents.map(item => [item.id,item.label]);
  const form = modal('Manage participants', select('Action','manageAction', [
    ['admit','Admit a late arrival'], ...(session.method === 'representative' ? [['representative','Transfer representative']] : []),
    ...(['majority','unanimous'].includes(session.method) ? [['restart_vote','Restart an unresolved vote']] : []),
  ]) + '<div id="manage-fields"></div>', async values => {
    await classAction(values.manageAction,{ studentId:values.studentId, respondentId:values.respondentId, confirm:values.confirm === 'on' });
  }, { label:'Apply change' });
  const update = () => {
    const action = form.manageAction.value;
    form.querySelector('#manage-fields').innerHTML = (action === 'admit' ? select('Student','studentId',members.filter(([id]) => !enrolled.has(id)))
      : action === 'representative' ? select('New representative','studentId',members) : check('Clear current ballots and capture the updated eligible membership','confirm')) +
      (session.mode === 'team' ? select('Team','respondentId',teams) : '');
  };
  form.manageAction.onchange = update;
  update();
}
const actions = {
  'retry-case': () => load(),
  'close-case': () => {
    window.close();
    toast('If the window stays open, close this tab manually.');
  },
  support: contactSupport,
  menu: () => document.querySelector('#sidebar').classList.toggle('expanded'),
  logout: async () => { await api('/auth/logout',{}); home = null; await loginPage(); },
  demo: async role => { await api('/auth/demo',{ role }); await load(); },
  'accept-invite': async () => { const result = await api('/invitations/accept',{ token:inviteToken }); location.href = '/#course/' + result.courseId; },
  'invite-register': () => registrationForm(),
  'add-user': () => accountForm(),
  'edit-user': id => accountForm(home.users.find(item => item.id === id)),
  'add-course': () => courseForm(),
  'edit-course': () => courseForm(course),
  professor: () => modal('Assign professor', select('Professor','userId',home.users.filter(item => item.role === 'professor' && item.status === 'active')
    .map(item => [item.id,`${item.name} · ${item.email}`])), async values => {
    await api(`/courses/${course.id}/professors/${values.userId}`,{},'PUT'); await refresh('Professor assigned.');
  }, { label:'Assign professor' }),
  'remove-professor': id => confirm('Remove teaching assignment?', 'This professor will lose access to the course and its sessions.', async () => {
    await api(`/courses/${course.id}/professors/${id}`,{},'DELETE'); await refresh('Teaching assignment removed.');
  }),
  'select-case': () => {
    const available = caseOptions().filter(([id]) => !course.cases.includes(id));
    if (!available.length) return toast('No additional active cases are available.', true);
    modal('Select case', select('Case application','caseId',available,'',available.length > 1 ? 'Choose a case' : ''), async values => {
      await api(`/courses/${course.id}/cases/${values.caseId}`,{},'PUT'); await refresh('Case added to the course.');
    }, { label:'Select case' });
  },
  'pick-case': id => modal('Select for a course', select('Course','courseId',courses()), async values => {
    await api(`/courses/${values.courseId}/cases/${id}`,{},'PUT'); await refresh('Case added to the course.');
  }, { label:'Add to course' }),
  'remove-case': id => confirm('Remove case from the course?', 'Current sessions and historical reports will remain available. New sessions require an active course selection.', async () => {
    await api(`/courses/${course.id}/cases/${id}`,{},'DELETE'); await refresh('Case removed from this course.');
  }),
  'register-case': async () => {
    const endpoints = await api('/case-endpoints');
    const list = endpoints.map((item,index) => [String(index), `${item.identity} · ${item.apiBase}`]);
    if (!list.length) return toast('No trusted endpoints are configured.',true);
    modal('Register case application', select('Approved endpoint','endpoint',list) + check('Register a new version of an existing case','upgrade'), async values => {
      await api('/case-releases',{ ...endpoints[Number(values.endpoint)], upgrade:values.upgrade === 'on' });
      toast('Compatibility verified. The release is in testing.'); go('cases');
    }, { label:'Register and verify' });
  },
  release: async (action,id) => {
    const work = async () => { await api(`/case-releases/${id}/${action}`,{}); await refresh(`Release ${action === 'verify' ? 'verified' : action === 'retire' ? 'retired' : 'activated'}.`); };
    if (action === 'verify') await work();
    else confirm(`${pretty(action)} release?`, action === 'activate' ? 'This version will be available for new sessions.' : 'This version will stop accepting new sessions.',work,pretty(action));
  },
  'add-student': () => modal('Add student', field('Email address','email',{type:'email'}) + field('Full name for a new student','name',{optional:true}) +
    field('Student ID','studentNumber',{optional:true}), async values => {
      const result = await api(`/courses/${course.id}/students`,values); await load(); invitationResult(result);
    }, { label:'Add student' }),
  invite: () => modal('Create course invitation', field('Expires in days','days',{type:'number',min:1,max:30,value:7}), async values => {
    const result = await api(`/courses/${course.id}/invitations`,values); await load(); invitationResult(result);
  }, { label:'Create link and QR code', description:course.title }),
  revoke: id => confirm('Revoke this invitation?', 'The link and QR code will stop accepting new enrolments.', async () => {
    await api(`/courses/${course.id}/invitations/${id}`,{},'DELETE'); await refresh('Invitation revoked.');
  }),
  roster: (verb,id) => confirm(verb === 'delete' ? 'Remove this student?' : 'Reinstate this student?',
    'This change applies to the selected course.', async () => { await api(`/courses/${course.id}/students/${id}`,{},verb.toUpperCase()); await refresh('Course roster updated.'); }),
  import: kind => fileImport(kind),
  'import-session-teams': () => fileImport('teams',session.id),
  'edit-teams': () => teamsEditor(false),
  'session-teams': () => teamsEditor(true),
  'team-add': () => { captureTeams(dialog.querySelector('form')); teamDraft.teams.push({ name:`Team ${teamDraft.teams.length + 1}`,capacity:4,members:[] }); renderTeamEditor(); },
  'team-remove': index => { captureTeams(dialog.querySelector('form')); teamDraft.teams.splice(Number(index),1); renderTeamEditor(); },
  'team-random': () => {
    captureTeams(dialog.querySelector('form'));
    modal('Random allocation', field('Number of teams','count',{ type:'number',min:1,optional:true,value:Math.max(1,teamDraft.teams.length) }) +
      field('Maximum team size if no count','capacity',{ type:'number',min:1,optional:true }) +
      `<details><summary>Select students</summary>${course.roster.filter(item => item.active).map(item => check(item.user.name,`selected:${item.userId}`,true)).join('')}</details>`,
    async values => {
      const members = Object.keys(values).filter(key => key.startsWith('selected:')).map(key => key.slice(9));
      const result = await api(`/courses/${course.id}/random-teams`,{ count:values.count,capacity:values.capacity,members });
      teamsEditor(teamDraft.temporary,result.teams);
    },{ label:'Preview groups' });
  },
  'choose-team': async (scope,id) => {
    await api(scope === 'course' ? `/courses/${course.id}/my-team` : `/sessions/${scope}/my-team`,{teamId:id},'PUT');
    await refresh('Team selected.');
  },
  'new-session': sessionForm,
  class: async action => {
    if (action === 'start') {
      const url = '/open/' + session.id + '/professor';
      const opened = caseWindow();
      try {
        await classAction(action);
      } catch (error) {
        opened?.close();
        throw error;
      }
      if (opened && !opened.closed) opened.location.replace(url);
      else toast('Session started. Select Open case to launch the simulation.');
      return;
    }
    if (action === 'reopen') {
      const { title, missing } = session.reopenRound;
      const message = `Return to ${title} so ${missing} ${missing === 1 ? 'respondent can submit a missing response' : 'respondents can submit missing responses'}. Accepted responses stay recorded.`;
      return confirm('Reopen to Live?', message, () => classAction('reopen'), 'Reopen to Live');
    }
    const missing = Math.max(0, session.eligible - session.accepted - session.missing);
    if (action === 'end' || action === session.action?.id && missing) {
      confirm(action === 'end' ? 'End session?' : session.action.label + '?',
        missing ? `${missing} unresolved responses will be recorded as missing.` : 'This closes classroom participation and saves the session history.',
        () => classAction(action,{confirm:true}), action === 'end' ? 'End session' : 'Close round and advance');
    } else await classAction(action);
  },
  extend: () => modal('Extend the round', field('Additional seconds','seconds',{type:'number',min:1,max:3600,value:60}),
    values => classAction('extend',values),{label:'Extend timer'}),
  guide: async () => {
    const result = await api(`/sessions/${session.id}/guide`);
    modal('Private facilitator guide',result.guide.map(note => `<p>${e(note)}</p>`).join(''));
  },
  participants: participantDialog,
  comparison: () => comparisonDialog(),
  'comparison-preview': () => { const values = data(dialog.querySelector('form')); return comparisonDialog(values.visibility,comparisonScope(values)); },
  'comparison-hide': async () => {
    await api(`/sessions/${session.id}/comparisons`,{action:'hide',revision:session.revision});
    dialog.close(); await refresh('Comparison hidden.');
  },
  export: async () => {
    const result = await api(`/courses/${filters.courseId}/exports`,{filters,visibility:filters.visibility || 'private'});
    modal('Report exports',`<p>${e(result.snapshot.course.title)} · ${e(pretty(result.snapshot.visibility))} · ${result.snapshot.reports.length} sessions</p>
      <p>The downloads use the same report snapshot. Access expires ${e(date(result.expires))}.</p><div class="toolbar">
      ${link('Download Excel',originPath(`/exports/${result.id}?format=xlsx`),'download','primary')}
      ${link('Download PDF',originPath(`/exports/${result.id}?format=pdf`),'download')}</div>`);
  },
};
document.addEventListener('click', async event => {
  const launch = event.target.closest('[data-open-window]');
  if (launch && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    const opened = caseWindow();
    if (opened) {
      event.preventDefault();
      opened.location.replace(launch.href);
    }
    return;
  }
  const target = event.target.closest('[data-action]');
  if (!target || target.dataset.action === 'copy') return;
  const [name,...args] = target.dataset.action.split(':');
  const action = actions[name];
  if (!action) return;
  event.preventDefault();
  target.disabled = true;
  try { await action(...args); }
  catch (error) { toast(error.message,true); if (error.status === 409 && managingSession() && !dialog.open) await load(); }
  finally { target.disabled = false; }
});
window.addEventListener('hashchange', () => { if (dialog.open) dialog.close(); load(); });
setInterval(async () => {
  if (!managingSession() || !session || !home || dialog.open || updating || document.hidden || document.activeElement?.matches('summary')) return;
  updating = true;
  try { await load({poll:true}); } finally { updating = false; }
}, 1500);
await load();
