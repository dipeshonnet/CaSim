import { Readable } from 'node:stream';
import { randomInt } from 'node:crypto';
import ExcelJS from 'exceljs';
import QRCode from 'qrcode';
import { clean, digest, email, id, now, requireThat, secret } from '../lib/http.mjs';

export function enrolment({ db, origin, audit, clock = Date.now,
  invitationQr = link => QRCode.toDataURL(link, { width: 220 }) }) {
  const byEmail = address => db.list('users').find(user => user.email === address);
  const studentMembership = (course, userId) => course.students.find(item => item.userId === userId);
  function enrol(course, user, studentNumber, { reinstate = false } = {}) {
    requireThat(user.role === 'student' && user.status === 'active', 422, 'Choose an active student account.');
    const member = studentMembership(course, user.id);
    requireThat(!member || member.active || reinstate, 403, 'Ask course staff to reinstate your enrolment.');
    if (member) member.active = true;
    else course.students.push({ userId: user.id, active: true, joined: now(), studentNumber: studentNumber || '' });
    db.set('courses', course);
    for (const invite of db.list('invites').filter(item => item.courseId === course.id && item.email === user.email && !item.revoked)) {
      invite.reconciled = now();
      db.set('invites', invite);
    }
  }
  function invitation(course, user, input = {}) {
    const address = input.email ? email(input.email) : null;
    const days = Number(input.days ?? 7);
    requireThat(Number.isInteger(days) && days >= 1 && days <= 30, 400, 'Invitations can last 1–30 days.');
    const existing = address && db.list('invites').find(item => item.courseId === course.id && item.email === address
      && !item.revoked && !item.reconciled && item.expires > clock());
    if (existing) return { invite: existing };
    const token = secret();
    const invite = db.set('invites', {
      id: id(), code: digest(token), courseId: course.id, email: address, name: input.name || '', studentNumber: input.studentNumber || '',
      created: now(), expires: clock() + days * 86400_000, createdBy: user.id, revoked: false,
    });
    audit(user, 'invitation.create', course.id);
    return { invite, link: `${origin}/?invite=${token}` };
  }
  function fromToken(token) {
    const invite = typeof token === 'string' && db.list('invites').find(item => item.code === digest(token));
    requireThat(invite && !invite.revoked && invite.expires > clock(), 404, 'This invitation has expired or been revoked. Ask your professor for a new link.');
    const course = db.get('courses', invite.courseId);
    requireThat(course && !course.archived, 409, 'This course is unavailable.');
    return { invite, course };
  }
  function accept(course, invite, user) {
    requireThat(!invite.email || user.email === invite.email, 403, 'Sign in with the address the invitation was issued to.');
    enrol(course, user, invite.studentNumber);
    audit(user, 'invitation.accept', course.id);
  }
  function addStudent(course, staff, input) {
    const address = email(input.email);
    const account = byEmail(address);
    if (account) {
      enrol(course, account, input.studentNumber, { reinstate: true });
      audit(staff, 'roster.add', course.id);
      return { status: 'enrolled' };
    }
    return { status: 'invited', ...invitation(course, staff, { email: address, name: clean(input.name, 'Student name'), studentNumber: input.studentNumber }) };
  }
  async function rowsFromFile(body) {
    const extension = String(body.filename).toLowerCase().split('.').at(-1);
    requireThat(['csv', 'xlsx'].includes(extension) && typeof body.content === 'string', 400, 'Upload a CSV or an XLSX workbook.');
    const bytes = Buffer.from(body.content, 'base64');
    requireThat(bytes.length && bytes.length <= 5_000_000, 400, 'Choose a file smaller than 5 MB.');
    // Bound XLSX expansion before handing the workbook to the spreadsheet parser.
    if (extension === 'xlsx') {
      const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      requireThat(end >= 0 && end + 22 <= bytes.length, 422, 'This workbook is not a valid XLSX file.');
      const count = bytes.readUInt16LE(end + 10);
      let offset = bytes.readUInt32LE(end + 16);
      let expanded = 0;
      requireThat(count > 0 && count <= 300, 422, 'This workbook has too many archive entries.');
      for (let index = 0; index < count; index++) {
        requireThat(offset + 46 <= end && bytes.readUInt32LE(offset) === 0x02014b50, 422, 'This workbook archive is invalid.');
        expanded += bytes.readUInt32LE(offset + 24);
        offset += 46 + bytes.readUInt16LE(offset + 28) + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
      }
      requireThat(expanded <= 30_000_000, 422, 'This workbook expands beyond the supported size.');
    }
    const workbook = new ExcelJS.Workbook();
    let sheet;
    try {
      sheet = extension === 'xlsx' ? (await workbook.xlsx.load(bytes)).worksheets[0]
        : await workbook.csv.read(Readable.from([bytes]), { map: value => value });
    } catch {
      requireThat(false, 422, 'Could not read the uploaded spreadsheet.');
    }
    requireThat(sheet && sheet.rowCount > 1 && sheet.rowCount <= 3001, 422, 'Include between 1 and 3,000 data rows.');
    const values = row => {
      const result = row.values.slice(1);
      return Array.from({ length: result.length }, (_, index) => {
        const cel = result[index];
        if (cel && typeof cel === 'object' && ('formula' in cel || 'sharedFormula' in cel)) return null;
        return cel === undefined ? '' : row.getCell(index + 1).text.trim();
      });
    };
    const headers = values(sheet.getRow(1)).map(value => value?.toLowerCase().replace(/^\uFEFF/, ''));
    const mappings = body.columns ?? {};
    const columns = (body.kind === 'teams' ? ['email', 'team_name'] : ['email', 'full_name', 'student_id'])
      .map(key => ({ key, index: headers.indexOf(String(mappings[key] ?? key).toLowerCase()) }));
    requireThat(columns.filter(column => column.key !== 'student_id').every(column => column.index >= 0), 422,
      'The first row must identify the email and name columns.');
    const result = [];
    for (let row = 2; row <= sheet.rowCount; row++) {
      const cells = values(sheet.getRow(row));
      if (!cells.length) continue;
      const data = Object.fromEntries(columns.map(column => [column.key, cells[column.index] === null ? null : cells[column.index] ?? '']));
      result.push({ row, data });
    }
    return result;
  }
  function classify(course, entries, kind) {
    const seen = new Map();
    const identifiers = new Map(course.students.filter(item => item.studentNumber).map(item =>
      [item.studentNumber, db.get('users', item.userId)?.email]));
    for (const item of db.list('invites').filter(item => item.courseId === course.id && !item.revoked && item.studentNumber)) {
      identifiers.set(item.studentNumber, item.email);
    }
    return entries.map(entry => {
      const { data } = entry;
      const result = { ...entry, status: 'error' };
      try {
        requireThat(!Object.values(data).some(value => value === null || /^[=+@]/.test(value)), 422, 'Formula values are not allowed.');
        data.email = email(data.email);
        if (kind === 'teams') clean(data.team_name, 'Team name', 100);
        else clean(data.full_name, 'Full name');
        const account = byEmail(data.email);
        const member = account && studentMembership(course, account.id);
        const prior = seen.get(data.email);
        if (prior) {
          if (kind === 'teams' && prior.data.team_name !== data.team_name || kind === 'roster' && prior.data.student_id !== data.student_id) {
            prior.status = 'error';
            prior.message = 'Conflicting assignment or student identifier.';
            result.message = prior.message;
          } else result.status = 'duplicate';
          return result;
        }
        seen.set(data.email, result);
        if (kind === 'teams') {
          requireThat(member?.active && account.status === 'active' && account.role === 'student', 422, 'Enrol this student first.');
          result.status = 'assign';
          result.userId = account.id;
          return result;
        }
        const number = data.student_id;
        requireThat(!number || (!identifiers.has(number) || identifiers.get(number) === data.email), 422, 'Student identifier belongs to another address.');
        requireThat(!number || !member?.studentNumber || member.studentNumber === number, 422, 'The roster already uses another identifier for this address.');
        if (number) identifiers.set(number, data.email);
        requireThat(!account || account.role === 'student' && account.status === 'active', 422, 'This is not an active student account.');
        requireThat(!member || member.active, 422, 'This membership needs explicit reinstatement.');
        const invited = db.list('invites').some(item => item.courseId === course.id && item.email === data.email && !item.revoked
          && !item.reconciled && item.expires > clock());
        result.status = member?.active ? 'already enrolled' : account ? 'enrol' : invited ? 'already invited' : 'invite';
      } catch (error) {
        result.message = error.message;
      }
      return result;
    });
  }
  async function preview(course, actor, body) {
    const kind = body.kind === 'teams' ? 'teams' : 'roster';
    const rows = await rowsFromFile(body);
    return db.set('imports', { id: id(), courseId: course.id, authorId: actor.id, kind, targetSessionId: body.sessionId ?? null,
      rows: classify(db.get('courses', course.id), rows, kind), created: now(), expires: clock() + 86400_000, confirmed: false });
  }
  function applyRoster(course, actor, batch) {
    if (batch.confirmed) return { ...batch.result, invitations: [] };
    return db.tx(() => {
      const rows = classify(course, batch.rows, 'roster');
      const invitations = [];
      let enrolled = 0;
      let invited = 0;
      for (const row of rows) {
        if (!['enrol', 'invite'].includes(row.status)) continue;
        const result = addStudent(course, actor, { name: row.data.full_name, email: row.data.email, studentNumber: row.data.student_id });
        if (result.link) invitations.push({ email: result.invite.email, link: result.link });
        if (result.status === 'enrolled') enrolled++;
        if (result.link) invited++;
      }
      batch.confirmed = true;
      batch.result = { rows, enrolled, invited };
      db.set('imports', batch);
      return { ...batch.result, invitations };
    });
  }
  function fromTeamsImport(course, batch, existing) {
    const rows = classify(course, batch.rows, 'teams');
    requireThat(!rows.some(row => row.status === 'error'), 422, 'Correct the invalid team assignments before applying.');
    const groups = new Map();
    for (const row of rows.filter(item => item.status === 'assign')) {
      const name = row.data.team_name;
      if (!groups.has(name)) {
        const previous = existing.find(team => team.name === name);
        groups.set(name, { id: previous?.id, name, capacity: previous?.capacity, members: [], representative: previous?.representative });
      }
      groups.get(name).members.push(row.userId);
    }
    return [...groups.values()];
  }
  function groups(course, input, previous) {
    const active = new Set(course.students.filter(item => item.active && db.get('users', item.userId)?.status === 'active').map(item => item.userId));
    requireThat(Array.isArray(input) && input.length <= 300, 400, 'Provide up to 300 teams.');
    const seen = new Set();
    const names = new Set();
    const usedIds = new Set();
    return input.map(team => {
      const name = clean(team.name, 'Team name', 100);
      requireThat(!names.has(name.toLowerCase()), 422, 'Team names must be distinct.');
      names.add(name.toLowerCase());
      const members = team.members ?? [];
      requireThat(Array.isArray(members), 400, 'Select team members.');
      for (const member of members) {
        requireThat(active.has(member) && !seen.has(member), 422, 'Each active student can be assigned to only one team.');
        seen.add(member);
      }
      const capacity = Number(team.capacity || Math.max(4, members.length));
      requireThat(Number.isInteger(capacity) && capacity >= members.length && capacity <= 500 && capacity > 0, 422, 'Check each team capacity.');
      const existing = previous.find(item => item.id === team.id && !usedIds.has(item.id));
      const teamId = existing?.id ?? id();
      usedIds.add(teamId);
      return { id: teamId, name, capacity, members, representative: members.includes(team.representative) ? team.representative : members[0] ?? null };
    });
  }
  function randomGroups(course, input) {
    const eligible = course.students.filter(item => item.active && db.get('users', item.userId)?.status === 'active').map(item => item.userId);
    const members = input.members ? eligible.filter(id => input.members.includes(id)) : eligible;
    const capacity = Number(input.capacity);
    const count = Number(input.count || Math.ceil(members.length / capacity));
    requireThat(Number.isInteger(count) && count > 0 && count <= Math.min(300, members.length), 422, 'Choose a team count between 1 and the number of selected students.');
    for (let cursor = members.length - 1; cursor > 0; cursor--) {
      const index = randomInt(cursor + 1);
      [members[cursor], members[index]] = [members[index], members[cursor]];
    }
    const output = Array.from({ length: count }, (_, index) => ({ name: `Team ${index + 1}`, members: [] }));
    members.forEach((member, index) => output[index % count].members.push(member));
    return output;
  }
  const publicInvite = invite => ({ id: invite.id, email: invite.email, name: invite.name, expires: invite.expires, revoked: invite.revoked, reconciled: invite.reconciled });
  async function inviteView(result) {
    return { status: result.status, ...(result.invite ? { invite: publicInvite(result.invite) } : {}),
      link: result.link, qr: result.link ? await invitationQr(result.link) : undefined };
  }
  return { accept, addStudent, applyRoster, byEmail, enrol, fromToken, fromTeamsImport, groups, invitation, inviteView,
    preview, publicInvite, randomGroups, studentMembership };
}
