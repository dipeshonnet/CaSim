import { clean, digest, id, methods, modes, now, pacing, requireThat } from '../lib/http.mjs';

export function sessions({ db, callCase, courseAccess, audit, clock = Date.now }) {
  const locks = new Map();
  const busy = (sessionId, fn) => {
    const work = (locks.get(sessionId) ?? Promise.resolve()).catch(() => {}).then(fn);
    locks.set(sessionId, work);
    return work.finally(() => { if (locks.get(sessionId) === work) locks.delete(sessionId); });
  };
  const sessionFor = (id) => {
    const session = db.get('sessions', id);
    requireThat(session, 404, 'Session not found.');
    return session;
  };
  const canTeach = (user, session) => courseAccess(user, session.courseId, 'teach');
  const roundOf = session => session.rounds.at(-1);
  const stageOf = session => session.stages.at(-1);
  const save = (session) => {
    session.revision++;
    return db.set('sessions', session);
  };
  const entryOf = (session, user) => session.respondents.find(entry => entry.members.includes(user.id));
  const event = (session, type, payload = {}) => {
    session.events.push({ id: id(), sessionId: session.id, sequence: session.events.length + 1, type, payload,
      created: now(), attempts: 0, nextAttempt: 0, done: false });
  };
  const pending = session => session.events.filter(item => !item.done);
  const reopening = session => session.transition === 'session.reopened';
  const missingResponses = round => Object.entries(round?.submissions ?? {})
    .filter(([, decision]) => decision.status === 'missing').map(([respondentId]) => respondentId);
  function roundToReopen(session) {
    if (session.transition || pending(session).length || db.get('releases', session.releaseId)?.status === 'retired') return;
    const latest = roundOf(session);
    const untouched = latest?.closed === null && !latest.proposals.length &&
      [latest.submissions, latest.ballots, latest.drafts].every(items => !Object.keys(items ?? {}).length);
    const round = untouched ? session.rounds.at(-2) : latest;
    if (round?.closed != null && missingResponses(round).length) return round;
  }
  function deadlineFor(session, stageId, opened) {
    const seconds = session.roundSecondsByStage?.[stageId] ?? session.roundSeconds;
    return session.pacing === 'timed' ? opened + seconds * 1000 : null;
  }
  function openRound(session, stage) {
    if (!stage.prompt) return;
    const opened = clock();
    session.rounds.push({
      id: id(), stage: stage.id, title: stage.title, evidence: stage.evidence ?? [],
      prompt: stage.prompt, opened, pausedMs: 0, closed: null,
      deadline: deadlineFor(session, stage.id, opened),
      eligibility: Object.fromEntries(session.respondents.map(person => [person.id, [...person.members]])),
      submissions: {}, proposals: [], ballots: {}, drafts: {}, admitted: {},
    });
  }
  function closeRound(session) {
    const round = roundOf(session);
    if (!round || round.closed !== null) return;
    round.closed = clock();
    round.deadline = null;
    if (session.status === 'paused') round.pausedMs += round.closed - session.pausedAt;
    const missing = [];
    for (const respondentId of Object.keys(round.eligibility)) {
      if (round.submissions[respondentId]) continue;
      round.submissions[respondentId] = { id: id(), status: 'missing' };
      missing.push(respondentId);
    }
    event(session, 'prompt.closed', { stage: round.stage, promptId: round.id, missing });
  }
  function advance(session, action) {
    closeRound(session);
    session.transition = action.id;
    event(session, 'stage.released', { action: action.id });
  }
  function allFinal(session) {
    const round = roundOf(session);
    const eligible = Object.keys(round?.eligibility ?? {});
    return eligible.length > 0 && eligible.every(id => round.submissions[id]?.status === 'accepted');
  }
  function progress(session) {
    if (session.status !== 'live' || session.transition) return false;
    const stage = stageOf(session);
    const round = roundOf(session);
    if (!stage?.prompt || !stage.action || round?.closed !== null) return false;
    const timed = session.pacing === 'timed' && stage.action.timed && round.deadline <= clock();
    const completed = allFinal(session) && ((session.pacing === 'automatic' && stage.action.automatic)
      || (session.pacing === 'independent' && stage.action.independent));
    if (!timed && !completed) return false;
    advance(session, stage.action);
    save(session);
    return true;
  }
  function applyReceipt(session, item, receipt) {
    requireThat(receipt.id === item.id && receipt.sessionId === session.id && receipt.sequence === item.sequence,
      503, 'The case returned a receipt for another event.');
    if (item.type === 'decision.accepted') {
      requireThat(receipt.decisionId === item.payload.decisionId, 503, 'The case returned a receipt for another decision.');
      const round = session.rounds.find(round => round.id === item.payload.promptId);
      const decision = round.submissions[item.payload.respondentId];
      decision.outcome = receipt.outcome ?? null;
      decision.delivery = 'delivered';
    }
    if (item.type === 'stage.released') {
      requireThat(receipt.stage?.id === stageOf(session).action?.next, 503, 'The case returned an unexpected stage.');
      session.stages.push(receipt.stage);
      session.transition = null;
      if (session.status === 'live') openRound(session, receipt.stage);
    }
    if (item.type === 'session.reopened') {
      const { stage, promptId } = item.payload;
      const roundIndex = session.rounds.findIndex(round => round.id === promptId);
      const stageIndex = session.stages.findLastIndex(item => item.id === stage);
      requireThat(receipt.stage?.id === stage && roundIndex >= 0 && stageIndex >= 0, 503, 'The case returned an unexpected reopened round.');
      const round = session.rounds[roundIndex];
      const reopenedAt = clock();
      for (const respondentId of missingResponses(round)) delete round.submissions[respondentId];
      round.pausedMs += reopenedAt - round.closed;
      round.closed = null;
      round.deadline = deadlineFor(session, stage, reopenedAt);
      session.rounds.length = roundIndex + 1;
      session.stages.length = stageIndex + 1;
      session.status = 'live';
      session.ended = null;
      session.pausedAt = null;
      delete session.pausedRemaining;
      session.transition = null;
      session.comparison = null;
    }
    if (item.type === 'session.started' && session.status === 'live' && !session.rounds.length) {
      openRound(session, stageOf(session));
    }
    item.done = true;
    session.caseRevision = receipt.caseRevision;
    session.deliveryError = null;
  }
  async function deliver(session, force = false) {
    for (const item of pending(session)) {
      if (!force && item.nextAttempt > clock()) return;
      const { id, sessionId, sequence, type, payload } = item;
      try {
        const receipt = await callCase(session.releaseId, `/sessions/${session.id}/events`, {
          method: 'POST', body: { id, sessionId, sequence, type, payload },
        });
        applyReceipt(session, item, receipt);
        save(session);
      } catch (error) {
        item.attempts++;
        item.nextAttempt = clock() + Math.min(30_000, 500 * 2 ** Math.min(item.attempts, 8));
        session.deliveryError = error.status === 409 ? 'Case state needs reconciliation.' : 'Waiting for the case service to recover.';
        save(session);
        return;
      }
    }
  }
  function makeRespondent(label, members, teamId = null, representative = members[0]) {
    return { id: id(), label, members, teamId, representative };
  }
  function addRespondents(session, course) {
    const students = course.students.filter(member => member.active).map(member => db.get('users', member.userId))
      .filter(user => user?.status === 'active');
    if (session.mode === 'demonstration') {
      session.respondents = [makeRespondent('Class', [])];
    } else if (session.mode === 'individual') {
      requireThat(students.length, 409, 'Enrol students before starting individual work.');
      session.respondents = students.map(user => makeRespondent(user.name, [user.id]));
    } else {
      const active = new Set(students.map(user => user.id));
      const groups = (session.teams ?? course.teams).map(team => ({ ...team, members: team.members.filter(id => active.has(id)) }));
      const allocated = groups.flatMap(team => team.members);
      requireThat(allocated.length && new Set(allocated).size === allocated.length && allocated.length === students.length,
        409, 'Assign each active student to exactly one team before starting.');
      session.respondents = groups.filter(team => team.members.length)
        .map(team => makeRespondent(team.name, team.members, team.id, team.representative ?? team.members[0]));
      for (const entry of session.respondents) {
        if (!entry.members.includes(entry.representative)) entry.representative = entry.members[0];
      }
      session.selectionOpen = false;
    }
  }
  function create(user, course, body) {
    courseAccess(user, course.id, 'teach');
    requireThat(!course.archived && course.cases.includes(body.caseId), 409, 'Select an active case for this course first.');
    const release = db.list('releases').find(item => item.caseId === body.caseId && item.active);
    requireThat(release, 409, 'This case is unavailable for new sessions.');
    requireThat(modes.includes(body.mode) && pacing.includes(body.pacing), 400, 'Choose a participation mode and pacing.');
    requireThat(body.mode !== 'team' || methods.includes(body.method), 400, 'Choose a team submission method.');
    const roundSeconds = Number(body.roundSeconds || 300);
    requireThat(Number.isInteger(roundSeconds) && roundSeconds >= 1 && roundSeconds <= 7200, 400, 'Enter 1–7,200 seconds per round.');
    const roundSecondsByStage = body.roundSecondsByStage ?? {};
    requireThat(Object.values(roundSecondsByStage).every(seconds => Number.isInteger(seconds) && seconds >= 1 && seconds <= 7200),
      400, 'Every round must be between 1 and 7,200 seconds.');
    const session = {
      id: id(), courseId: course.id, caseId: release.caseId, caseTitle: release.title, releaseId: release.id,
      version: release.version, scoring: release.scoring, comparisonDefinition: release.comparison,
      title: clean(body.title || release.title, 'Session title'), mode: body.mode, pacing: body.pacing,
      method: body.mode === 'team' ? body.method : null, roundSeconds, roundSecondsByStage, created: now(), professorId: user.id,
      revision: 0, caseRevision: 0, status: 'ready', started: null, ended: null, pausedAt: null, teams: null,
      selectionOpen: false, respondents: [], joined: [], rounds: [], stages: [], transition: null, events: [],
      comparison: null, deliveryError: null,
    };
    db.tx(() => { db.set('sessions', session); audit(user, 'session.create', session.id); });
    return summary(session);
  }
  function summary(session) {
    const { id, courseId, title, caseId, caseTitle, version, mode, method, pacing, status, revision, created, started, ended } = session;
    return { id, courseId, title, caseId, caseTitle, version, mode, method, pacing, status, revision, created, started, ended };
  }
  function authorize(user, session, view) {
    if (view === 'professor' || view === 'projection') {
      canTeach(user, session);
      return view === 'professor' && session.mode === 'demonstration' ? session.respondents[0] : undefined;
    }
    requireThat(view === 'participant', 400, 'Unknown session view.');
    courseAccess(user, session.courseId, 'student');
    requireThat(session.status !== 'ready' && session.mode !== 'demonstration', 403, 'This session is not open to your account.');
    const entry = entryOf(session, user);
    requireThat(entry, 403, 'Ask your professor to admit you to this session.');
    return entry;
  }
  function view(user, session, audience) {
    const respondent = authorize(user, session, audience);
    const staff = audience === 'professor';
    const round = roundOf(session);
    const stage = stageOf(session);
    const own = respondent && round?.submissions[respondent.id];
    const roster = respondent && round?.eligibility[respondent.id];
    const canWork = respondent && session.status === 'live' && stage?.prompt && round?.closed === null && !session.transition
      && (round.deadline === null || round.deadline > clock()) && (staff || roster?.includes(user.id)) && !own;
    const proposals = respondent && round ? round.proposals.filter(item => item.respondentId === respondent.id).map(proposal => ({
      id: proposal.id, version: proposal.version, response: proposal.response, editable: proposal.authorId === user.id,
      votes: Object.values(round.ballots[respondent.id] ?? {}).filter(vote =>
        vote.proposalId === proposal.id && vote.version === proposal.version).length,
    })) : [];
    const teamBallots = respondent ? round?.ballots[respondent.id] ?? {} : {};
    const showOutcomes = stage?.releaseOutcomes || session.status === 'ended';
    const independentlyReady = session.pacing === 'independent' && stage?.action?.independent && own?.status === 'accepted';
    const ownHistory = respondent ? session.rounds.flatMap(item => {
      const decision = item.submissions[respondent.id];
      if (!decision) return [];
      const { outcome, ...visible } = decision;
      return [{ title: item.title, stage: item.stage, ...visible, outcome: showOutcomes || independentlyReady ? outcome : undefined }];
    }) : [];
    const projectionOutcome = audience === 'projection' && session.mode === 'demonstration' && showOutcomes
      ? session.rounds.map(item => item.submissions[session.respondents[0]?.id]?.outcome).findLast(Boolean) : undefined;
    const safeStage = stage ? { id: stage.id, title: stage.title, evidence: stage.evidence, discussion: stage.discussion,
      prompt: audience === 'projection' && !stage.prompt ? null : stage.prompt, releaseOutcomes: stage.releaseOutcomes } : null;
    const reopenRound = staff ? roundToReopen(session) : null;
    return {
      ...summary(session), audience, serverTime: clock(), caseRevision: staff ? session.caseRevision : undefined,
      hubPath: audience === 'projection' ? undefined : `/#session/${session.id}`,
      stage: safeStage, timeline: session.stages.flatMap(item => item.evidence ?? []),
      promptId: stage?.prompt ? round?.id : null, deadline: round?.deadline, remainingMs: session.pausedRemaining,
      deliveryError: session.deliveryError, transitioning: Boolean(session.transition), comparison: session.comparison?.report,
      reopening: reopening(session),
      teamLabel: session.mode === 'team' ? respondent?.label : undefined,
      storyRole: session.mode === 'team' ? 'Consider the bid lead, engineering manager and ethics lead perspectives.'
        : session.mode === 'individual' ? 'Advise the CEO as a Rapt manager.' : 'Review the decision as a class.',
      ownHistory, projectionOutcome, proposals, ownVote: teamBallots[user.id],
      sharedDraft: respondent && round?.closed === null && !own ? round.drafts?.[respondent.id] : undefined,
      voteRestarted: respondent ? round?.voteRestarted : undefined,
      approvalsNeeded: session.method === 'majority' ? Math.floor((roster?.length ?? 0) / 2) + 1 : roster?.length,
      waiting: Boolean(own && session.pacing === 'independent' && stage?.prompt && session.status === 'live'),
      canPropose: Boolean(canWork && ['majority', 'unanimous'].includes(session.method)),
      canSubmit: Boolean(canWork && !['majority', 'unanimous'].includes(session.method)
        && (session.method !== 'representative' || respondent.representative === user.id)),
      ...(staff ? {
        eligible: Object.keys(round?.eligibility ?? {}).length, joined: session.joined.length,
        eligibleStudents: new Set(session.respondents.flatMap(item => item.members)).size,
        accepted: Object.values(round?.submissions ?? {}).filter(item => item.status === 'accepted').length,
        missing: missingResponses(round).length,
        reopenRound: reopenRound ? { title: reopenRound.title, missing: missingResponses(reopenRound).length } : null,
        voting: session.respondents.filter(entry => !round?.submissions[entry.id] && Object.keys(round?.ballots[entry.id] ?? {}).length).length,
        checkpoint: stage?.prompt ? session.respondents.filter(item => round?.submissions[item.id]?.status === 'accepted').length : session.respondents.length,
        action: stage?.action, respondents: session.respondents, teams: session.teams, selectionOpen: session.selectionOpen,
        pendingEvents: pending(session).length,
      } : {}),
    };
  }
  function recordRequest(user, session, command) {
    const requestId = clean(command.requestId, 'Request ID', 100);
    const key = `${session.id}:${user.id}:${requestId}`;
    const fingerprint = digest(JSON.stringify(command));
    const prior = db.get('requests', key);
    requireThat(!prior || prior.fingerprint === fingerprint, 409, 'That request ID belongs to a different action.');
    return { key, fingerprint, prior };
  }
  function commit(user, session, request, label, result = {}) {
    db.tx(() => {
      save(session);
      db.set('requests', { id: request.key, fingerprint: request.fingerprint, result, created: now() });
      audit(user, label, session.id);
    });
  }
  async function action(user, sessionId, command) {
    return busy(sessionId, async () => {
      const session = sessionFor(sessionId);
      const course = canTeach(user, session);
      const request = recordRequest(user, session, command);
      if (request.prior) return request.prior.result;
      const { action, revision, confirm } = command;
      const stage = stageOf(session);
      const round = roundOf(session);
      requireThat(revision === session.revision, 409, 'The session has changed. Review the latest state and try again.');
      requireThat(!reopening(session) || action === 'retry', 409, 'Wait for the case to reopen the round.');
      if (action === 'start') {
        requireThat(session.status === 'ready' && !course.archived && course.cases.includes(session.caseId), 409, 'This session cannot be started.');
        addRespondents(session, course);
        const result = await callCase(session.releaseId, '/sessions', { method: 'POST', body: { sessionId, mode: session.mode } });
        session.stages = [result.stage];
        session.status = 'live';
        session.started = now();
        event(session, 'session.started');
      } else if (action === 'pause') {
        requireThat(session.status === 'live', 409, 'Only live sessions can pause.');
        session.status = 'paused';
        session.pausedAt = clock();
        if (round?.deadline !== null && round?.deadline !== undefined) {
          session.pausedRemaining = Math.max(0, round.deadline - clock());
          round.deadline = null;
        }
        event(session, 'session.paused');
      } else if (action === 'resume') {
        requireThat(session.status === 'paused', 409, 'Only paused sessions can resume.');
        session.status = 'live';
        if (round?.closed === null) {
          round.pausedMs += clock() - session.pausedAt;
          if (session.pausedRemaining !== undefined) round.deadline = clock() + session.pausedRemaining;
        } else if (!session.transition && stage?.prompt && (round?.stage !== stage.id || !round)) openRound(session, stage);
        delete session.pausedRemaining;
        event(session, 'session.resumed');
      } else if (action === 'end') {
        requireThat(['live', 'paused'].includes(session.status), 409, 'The session is not running.');
        requireThat(round?.closed !== null || allFinal(session) || confirm, 409, 'Confirm closure with missing responses.');
        closeRound(session);
        session.status = 'ended';
        session.ended = now();
        event(session, 'session.ended');
      } else if (action === 'reopen') {
        const target = roundToReopen(session);
        requireThat(target, 409, 'There is no missing-response round available to reopen.');
        session.transition = 'session.reopened';
        event(session, 'session.reopened', { fromStage: stage.id, stage: target.stage, promptId: target.id });
      } else if (action === 'retry') {
        requireThat(pending(session).length, 409, 'No case events are pending.');
      } else if (action === 'extend') {
        const seconds = Number(command.seconds);
        requireThat(session.status === 'live' && session.pacing === 'timed' && round?.deadline > clock(),
          409, 'There is no active timer to extend.');
        requireThat(Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600, 400, 'Enter 1–3,600 additional seconds.');
        round.deadline += seconds * 1000;
      } else if (action === 'admit' || action === 'representative' || action === 'restart_vote') {
        requireThat(['live', 'paused'].includes(session.status) && session.mode !== 'demonstration',
          409, 'Start a student session first.');
        const student = db.get('users', command.studentId ?? '');
        const entry = session.respondents.find(item => item.id === command.respondentId);
        if (action === 'admit') {
          requireThat(student?.status === 'active' && course.students.some(item => item.active && item.userId === student.id),
            422, 'Select an active student on this roster.');
          requireThat(!entryOf(session, student), 409, 'The student is already assigned to this session.');
          if (session.mode === 'team') {
            requireThat(entry, 422, 'Select an existing team.');
            entry.members.push(student.id);
          } else {
            const newcomer = makeRespondent(student.name, [student.id]);
            session.respondents.push(newcomer);
            if (round?.closed === null) {
              round.eligibility[newcomer.id] = [student.id];
              round.admitted ??= {};
              round.admitted[newcomer.id] = {
                at: clock(), pausedMs: round.pausedMs + (session.status === 'paused' ? clock() - session.pausedAt : 0),
              };
            }
          }
        } else if (action === 'representative') {
          requireThat(session.method === 'representative' && entry?.members.includes(student?.id), 422, 'Select a member of this team.');
          entry.representative = student.id;
        } else {
          requireThat(entry && round?.closed === null && !round.submissions[entry.id]
            && ['majority', 'unanimous'].includes(session.method) && confirm, 409, 'Confirm restart of an unresolved vote.');
          round.eligibility[entry.id] = entry.members.filter(id =>
            course.students.some(member => member.userId === id && member.active) && db.get('users', id)?.status === 'active');
          requireThat(round.eligibility[entry.id].length > 0, 422, 'This team has no eligible voters.');
          delete round.ballots[entry.id];
          round.voteRestarted = clock();
        }
      } else {
        requireThat(session.status === 'live' && !session.transition && !pending(session).length && stage?.action?.id === action
          && command.caseRevision === session.caseRevision, 409, 'The teaching action is unavailable at this stage.');
        requireThat(round?.closed !== null || allFinal(session) || confirm, 409, 'Confirm closure with missing responses.');
        advance(session, stage.action);
      }
      commit(user, session, request, `session.${action}`, { ok: true });
      progress(session);
      await deliver(session, action === 'retry');
      return { ok: true };
    });
  }
  async function work(user, sessionId, audience, command) {
    return busy(sessionId, async () => {
      const session = sessionFor(sessionId);
      const respondent = authorize(user, session, audience);
      requireThat(respondent && audience !== 'projection', 403, 'This view cannot submit a decision.');
      const request = recordRequest(user, session, command);
      if (request.prior) return request.prior.result;
      if (progress(session)) await deliver(session);
      const stage = stageOf(session);
      const round = roundOf(session);
      requireThat(session.status === 'live' && !session.transition && stage?.prompt && round?.id === command.promptId
        && round.closed === null && (round.deadline === null || round.deadline > clock()), 409, 'This decision round is closed or paused.');
      requireThat(audience === 'professor' || round.eligibility[respondent.id]?.includes(user.id), 403, 'You can contribute to the next decision.');
      if (round.submissions[respondent.id]?.status === 'accepted') {
        return { accepted: true, decisionId: round.submissions[respondent.id].id };
      }
      const voteMethod = ['majority', 'unanimous'].includes(session.method);
      let response;
      if (command.type === 'vote') {
        requireThat(voteMethod, 409, 'This session does not use voting.');
        const proposal = round.proposals.find(item => item.id === command.proposalId && item.respondentId === respondent.id);
        requireThat(proposal && proposal.version === command.version, 409, 'The proposal changed. Review the current version.');
        const ballots = round.ballots[respondent.id] ??= {};
        ballots[user.id] = { proposalId: proposal.id, version: proposal.version };
        const eligible = round.eligibility[respondent.id].length;
        const votes = Object.values(ballots).filter(vote => vote.proposalId === proposal.id && vote.version === proposal.version).length;
        const threshold = session.method === 'majority' ? Math.floor(eligible / 2) + 1 : eligible;
        if (votes >= threshold) response = proposal.response;
      } else {
        const saveDraft = command.type === 'draft' && ['representative', 'any_member'].includes(session.method);
        requireThat((command.type === 'proposal' && voteMethod) || (command.type === 'submit' && !voteMethod) || saveDraft,
          409, 'Use the submission method selected for this session.');
        requireThat(session.method !== 'representative' || respondent.representative === user.id, 403,
          'The designated representative submits for this team.');
        const validated = await callCase(session.releaseId, `/sessions/${sessionId}/validate`, {
          method: 'POST', body: { stage: stage.id, response: command.response },
        });
        requireThat(round.deadline === null || round.deadline > clock(), 409, 'The deadline passed during validation.');
        authorize(db.get('users', user.id), session, audience);
        if (command.type === 'proposal') {
          if (command.proposalId) {
            const prior = round.proposals.find(item => item.id === command.proposalId && item.respondentId === respondent.id);
            requireThat(prior?.authorId === user.id && prior.version === command.version, 409, 'This proposal cannot be edited.');
            prior.version++;
            prior.response = validated.response;
          } else {
            round.proposals.push({ id: id(), respondentId: respondent.id, authorId: user.id, version: 1, response: validated.response });
          }
        } else if (saveDraft) {
          const drafts = round.drafts ??= {};
          const version = drafts[respondent.id]?.version ?? 0;
          requireThat(command.version === version, 409, 'The shared draft changed. Reload it before saving.');
          drafts[respondent.id] = { version: version + 1, response: validated.response };
        } else {
          requireThat(command.confirm === true, 400, 'Review and confirm your complete response.');
          response = validated.response;
        }
      }
      let decisionId;
      if (response) {
        decisionId = id();
        const admitted = round.admitted?.[respondent.id] ?? { at: round.opened, pausedMs: 0 };
        round.submissions[respondent.id] = {
          id: decisionId, status: 'accepted', response, accepted: now(), elapsedSeconds: Math.max(0,
            Math.round((clock() - admitted.at - (round.pausedMs - admitted.pausedMs)) / 1000)), delivery: 'pending', outcome: null,
        };
        event(session, 'decision.accepted', { promptId: round.id, stage: round.stage, respondentId: respondent.id, decisionId, response });
      }
      const result = { accepted: Boolean(response), decisionId };
      commit(user, session, request, `decision.${command.type}`, result);
      progress(session);
      // The worker delivers committed events. Respondents can submit concurrently without waiting for another team's case receipt.
      return result;
    });
  }
  async function tick() {
    const candidates = db.list('sessions').filter(session => pending(session).length ||
      (session.status === 'live' && roundOf(session)?.deadline != null && roundOf(session).deadline <= clock()));
    await Promise.allSettled(candidates.map(session => busy(session.id, async () => {
      const latest = sessionFor(session.id);
      progress(latest);
      await deliver(latest);
    })));
  }
  async function markJoined(user, sessionId, audience) {
    return busy(sessionId, () => {
      const session = sessionFor(sessionId);
      authorize(user, session, audience);
      if (audience === 'participant' && !session.joined.includes(user.id)) {
        session.joined.push(user.id);
        save(session);
      }
    });
  }
  return { action, authorize, busy, canTeach, create, markJoined, pending, save, sessionFor, summary, tick, view, work };
}
