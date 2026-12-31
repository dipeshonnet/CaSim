import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { requireThat } from '../lib/http.mjs';

const countBy = values => {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries(counts);
};
const pct = (numerator, denominator) => denominator ? Number((100 * numerator / denominator).toFixed(1)) : null;
const letters = index => index < 26 ? String.fromCharCode(65 + index) : String(index + 1);

export function reportSession(session, visibility = 'private', { stages, respondents, excerpts } = {}) {
  const tracked = session.respondents.filter(entry => !respondents?.length || respondents.includes(entry.id));
  const rounds = session.rounds.filter(round => !stages?.length || stages.includes(round.stage));
  const selected = new Set(tracked.map(entry => entry.id));
  const rows = tracked.map(entry => {
    const kind = session.mode === 'team' ? 'Team' : session.mode === 'individual' ? 'Participant' : 'Class';
    const index = session.respondents.indexOf(entry);
    return {
      label: visibility === 'anonymous' && session.mode !== 'demonstration' ? `${kind} ${letters(index)}` : entry.label,
      decisions: rounds.map(round => {
        const decision = round.submissions[entry.id];
        const item = {
          stage: round.stage, prompt: round.prompt.title, title: round.title,
          status: decision?.status ?? (round.eligibility[entry.id] ? 'awaiting response' : 'not eligible'),
          choice: decision?.response?.label, choiceId: decision?.response?.choice,
          elapsedSeconds: decision?.elapsedSeconds,
          delivery: decision?.delivery,
        };
        const canShowOutcome = visibility === 'private' || session.status === 'ended' || session.stages.at(-1)?.releaseOutcomes;
        if (decision?.outcome && canShowOutcome) {
          const outcome = decision.outcome;
          item.outcome = outcome.title;
          item.score = outcome.score ?? undefined;
          item.metrics = outcome.metrics ?? [];
          if (visibility === 'private') item.consequence = outcome;
        }
        if (visibility === 'private') {
          item.evidence = round.evidence;
          item.response = decision?.response;
          item.accepted = decision?.accepted;
        }
        const excerpt = excerpts?.find(candidate => candidate.respondentId === entry.id && candidate.stage === round.stage);
        if (excerpt && visibility !== 'private') item.excerpt = excerpt.text;
        return item;
      }),
    };
  });
  const participation = rounds.map(round => {
    const expected = Object.keys(round.eligibility).filter(id => selected.has(id)).length;
    const decisions = Object.entries(round.submissions).filter(([id]) => selected.has(id)).map(([, item]) => item);
    const submitted = decisions.filter(item => item.status === 'accepted');
    const averageSeconds = submitted.length
      ? Math.round(submitted.reduce((sum, item) => sum + item.elapsedSeconds, 0) / submitted.length) : null;
    return {
      stage: round.stage, title: round.title, expected, submitted: submitted.length,
      missing: decisions.filter(item => item.status === 'missing').length,
      pending: expected - decisions.length,
      responseRate: pct(submitted.length, expected), averageSeconds,
      distribution: countBy(submitted.map(item => item.response.label)), evidenceVersion: `${session.version}/${round.stage}`,
    };
  });
  const definition = session.comparisonDefinition;
  let change = null;
  if (definition && rounds.some(round => round.stage === definition.first) && rounds.some(round => round.stage === definition.final)) {
    const pairs = rows.map(row => [row.decisions.find(item => item.stage === definition.first)?.choiceId,
      row.decisions.find(item => item.stage === definition.final)?.choiceId]).filter(pair => pair.every(Boolean));
    const changed = pairs.filter(([first, final]) => first !== final).length;
    change = { label: definition.label, version: definition.version, matched: pairs.length, changed, percent: pct(changed, pairs.length) };
  }
  return {
    ...(visibility === 'private' ? { sessionId: session.id } : {}),
    title: visibility === 'anonymous' ? session.caseTitle : session.title,
    caseTitle: session.caseTitle, caseId: session.caseId, version: session.version, mode: session.mode,
    started: session.started ?? session.created, ended: session.ended, scoring: session.scoring, visibility,
    sample: tracked.length, joined: session.mode === 'demonstration' ? null : session.joined.length,
    eligibleStudents: session.mode === 'demonstration' ? null : new Set(tracked.flatMap(item => item.members)).size,
    rows, participation, change,
  };
}

export function courseReport(course, sessions, filters, visibility, scope = {}) {
  requireThat(['private', 'named', 'anonymous'].includes(visibility), 400, 'Choose a report visibility.');
  const fields = ['sessionId', 'caseId', 'version', 'mode', 'from', 'to'];
  const query = Object.fromEntries(fields.filter(key => typeof filters[key] === 'string' && filters[key]).map(key => [key, filters[key]]));
  const matches = sessions.filter(session => {
    const date = (session.started ?? session.created).slice(0, 10);
    return session.courseId === course.id && (!query.sessionId || session.id === query.sessionId)
      && (!query.caseId || session.caseId === query.caseId) && (!query.version || session.version === query.version)
      && (!query.mode || session.mode === query.mode) && (!query.from || date >= query.from) && (!query.to || date <= query.to);
  });
  if (visibility === 'anonymous') delete query.sessionId;
  const reports = matches.map(session => reportSession(session, visibility, scope));
  const groups = new Map();
  const metrics = new Map();
  for (const report of reports) {
    for (const round of report.participation) {
      const key = JSON.stringify([report.caseId, report.mode, round.evidenceVersion]);
      const group = groups.get(key) ?? { case: report.caseTitle, mode: report.mode, version: report.version, stage: round.title,
        sessions: 0, expected: 0, submitted: 0, missing: 0 };
      group.sessions++;
      group.expected += round.expected;
      group.submitted += round.submitted;
      group.missing += round.missing;
      groups.set(key, group);
    }
    for (const row of report.rows) for (const decision of row.decisions) for (const metric of decision.metrics ?? []) {
      const key = JSON.stringify([report.caseId, report.mode, metric.key, metric.version, metric.unit ?? '']);
      const group = metrics.get(key) ?? { case: report.caseTitle, mode: report.mode, key: metric.key, label: metric.label,
        definitionVersion: metric.version, unit: metric.unit ?? '', values: [] };
      group.values.push(metric.value);
      metrics.set(key, group);
    }
  }
  return { course: { title: course.title, code: course.code, term: course.term }, filters: query, visibility,
    generated: new Date().toISOString(), reports,
    compatible: [...groups.values()].map(group => ({ ...group, responseRate: pct(group.submitted, group.expected) })),
    metricGroups: [...metrics.values()].map(({ values, ...group }) => ({
      ...group, observations: values.length,
      ...(values.every(value => typeof value === 'number') ? { average: values.reduce((a, b) => a + b, 0) / values.length }
        : { distribution: countBy(values) }),
    })),
  };
}

const show = value => value ?? 'Unavailable';
const distribution = values => Object.entries(values ?? {}).map(([key, count]) => `${key}: ${count}`).join(', ');
const sessionName = session => `${session.title} · ${session.started.slice(0, 10)} · v${session.version} · ${session.mode}`;

export async function workbookFor(snapshot) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CaSim';
  const sheets = [
    ['Summary', ['Course', 'Term', 'Visibility', 'Filter', 'Value']],
    ['Participation', ['Session', 'Round', 'Eligible', 'Submitted', 'Missing', 'Awaiting', 'Response %', 'Average seconds', 'Choices']],
    ['Decisions', ['Session', 'Respondent', 'Round', 'Status', 'Choice', 'Reasoning', 'Safeguards', 'Excerpt', 'Seconds', 'Outcome', 'Business', 'Reputation', 'Ethics', 'Score']],
    ['Case metrics', ['Session', 'Respondent', 'Metric', 'Value', 'Unit', 'Definition version']],
  ].map(([name, headings]) => {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(headings);
    sheet.columns.forEach((column, index) => { column.width = index === 0 ? 44 : 25; });
    sheet.getRow(1).font = { color: { argb: 'FFFFFFFF' }, bold: true };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF152746' } };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headings.length } };
    return sheet;
  });
  const [summary, participation, decisions, metrics] = sheets;
  const info = [`${snapshot.course.code} · ${snapshot.course.title}`, snapshot.course.term, snapshot.visibility];
  summary.addRow([...info, 'Generated (UTC)', snapshot.generated]);
  for (const [key, value] of Object.entries(snapshot.filters)) summary.addRow([...info, key, value]);
  for (const report of snapshot.reports) {
    const label = sessionName(report);
    summary.addRow([...info, label, `Sample: ${report.sample}. Joined: ${show(report.joined)} of ${show(report.eligibleStudents)}.`]);
    if (report.change) summary.addRow([...info, report.change.label, `${report.change.changed} of ${report.change.matched} (${show(report.change.percent)}%)`]);
    for (const round of report.participation) participation.addRow([label, round.title, round.expected, round.submitted,
      round.missing, round.pending, show(round.responseRate), show(round.averageSeconds), distribution(round.distribution)]);
    for (const row of report.rows) for (const entry of row.decisions) {
      decisions.addRow([label, row.label, entry.title, entry.status, entry.choice, entry.response?.explanation,
        entry.response?.safeguards, entry.excerpt, entry.elapsedSeconds, entry.outcome, entry.consequence?.business,
        entry.consequence?.reputation, entry.consequence?.ethics, entry.score]);
      for (const metric of entry.metrics ?? []) metrics.addRow([label, row.label, metric.label, metric.value, metric.unit, metric.version]);
    }
  }
  for (const sheet of sheets) {
    for (const row of sheet.getRows(2, Math.max(1, sheet.rowCount - 1)) ?? []) {
      row.alignment = { wrapText: true, vertical: 'top' };
    }
  }
  return workbook.xlsx.writeBuffer();
}

export function pdfFor(snapshot) {
  const doc = new PDFDocument({ margin: 48, bufferPages: true, info: { Title: 'CaSim course report', Author: 'CaSim' } });
  const width = 516;
  const body = (value) => doc.font('Helvetica').fontSize(10).fillColor('#283951').text(value, { width, lineGap: 3 });
  const section = (value) => {
    if (doc.y > 650) doc.addPage();
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(15).fillColor('#162747').text(value);
    doc.moveDown(0.45);
  };
  section('CaSim course report');
  body(`${snapshot.course.code} | ${snapshot.course.title} | ${snapshot.course.term}`);
  body(`Visibility: ${snapshot.visibility}   Generated: ${snapshot.generated}`);
  body(`Filters: ${Object.entries(snapshot.filters).map(([key, value]) => `${key} = ${value}`).join(', ') || 'All sessions'}`);
  if (!snapshot.reports.length) body('No sessions match the selected filters.');
  for (const report of snapshot.reports) {
    section(sessionName(report));
    body(`Sample: ${report.sample}   Joined: ${show(report.joined)} / ${show(report.eligibleStudents)}`);
    for (const round of report.participation) {
      body(`${round.title}  |  ${round.submitted}/${round.expected} submitted  |  ${round.missing} missing  |  ${round.pending} awaiting`);
      body(`Response rate: ${round.responseRate === null ? 'Unavailable' : `${round.responseRate}%`}   Average decision time: ${show(round.averageSeconds)} s`);
      for (const [choice, count] of Object.entries(round.distribution)) {
        if (doc.y > 685) doc.addPage();
        const y = doc.y;
        doc.rect(48, y + 4, Math.max(3, 122 * count / round.submitted), 7).fill('#aa533b');
        doc.fillColor('#283951').fontSize(9).text(`${choice} (${count})`, 182, y, { width: 380 });
        doc.x = 48;
        doc.moveDown(0.25);
      }
    }
    if (report.change) body(`${report.change.label}: ${report.change.changed} of ${report.change.matched} matched (${report.change.percent === null ? 'Unavailable' : `${report.change.percent}%`})`);
    for (const row of report.rows) {
      if (doc.y > 653) doc.addPage();
      doc.moveDown(0.6).font('Helvetica-Bold').fontSize(11).fillColor('#162747').text(row.label);
      for (const entry of row.decisions) {
        body(`${entry.title} | ${entry.choice ?? entry.status}${entry.score != null ? ` | Score: ${entry.score}` : ''}`);
        if (entry.elapsedSeconds !== undefined) body(`Decision time: ${entry.elapsedSeconds} s`);
        for (const text of [entry.response?.explanation, entry.response?.safeguards, entry.excerpt]) if (text) body(text);
        if (entry.outcome) body(`Outcome: ${entry.outcome}`);
        if (entry.consequence?.business) body(`Business: ${entry.consequence.business}`);
        if (entry.consequence?.reputation) body(`Reputation: ${entry.consequence.reputation}`);
        if (entry.consequence?.ethics) body(`Ethics: ${entry.consequence.ethics}`);
        for (const metric of entry.metrics ?? []) body(`${metric.label}: ${metric.value} ${metric.unit ?? ''} (definition ${metric.version})`);
      }
    }
  }
  const { count } = doc.bufferedPageRange();
  for (let index = 0; index < count; index++) {
    doc.switchToPage(index);
    const margin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(9).fillColor('#526279').text(`CaSim  ·  ${index + 1} / ${count}`, 48, 752, { width, align: 'right', lineBreak: false });
    doc.page.margins.bottom = margin;
  }
  return doc;
}
