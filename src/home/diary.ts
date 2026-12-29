import { FAMILY, type Db } from './db.ts';

// Every time home woke, why, and what it did before it slept again. It is read from the log and the jobs as they
// were written, and anyone may read it, so of a visitor there is only a count.

type Did = { what: string; company?: string | null; answer?: string; times: number };
export type Woke = { at: number; why: 'mail' | 'job' | 'visitor' | null; slept: string | null; failed?: true; did: Did[] };

const SLEPT = /^(?:(mail came) and |(someone opened the page) and )?woke (?:me )?after (.+) asleep$/;

// What is told of our own letters. Any other line is left out.
const OURS: [kind: string, says: RegExp, what: string][] = [
  ['mail', /^reply sent\b/, 'sent'], ['mail', /^they wrote that nothing is owed/, 'settled'], ['mail', /^they wrote that it is still due/, 'still_due'],
  ['mail', /did not answer\.$/, 'stalled'], ['chase', /^wrote again/, 'wrote_again'], ['chase', /^no answer after/, 'no_answer'], ['note', /^I /, 'note'],
];
const NOBODYS: [kind: string, says: RegExp, what: string][] = [
  ['mail', /^a letter was sent on by mail$/, 'came_by_mail'], ['box', / came in through the family folder$/, 'came_by_box'], ['wipe', /^cleaned the machine after it opened one of his/, 'opened_again'], ['wipe', /^cleaned the machine/, 'wiped'],
];

type Row = { at: number; case_id: number | null; kind: string; text: string; company: string | null; visit_id: string | null };
function told({ case_id, kind, text, company, visit_id }: Row): Omit<Did, 'times'> | null {
  if (case_id === null) return { what: NOBODYS.find(([k, says]) => k === kind && says.test(text))?.[2] ?? '' };
  const answer = kind === 'verdict' ? /^(not_owed|owed|cant_tell)\b/.exec(text)?.[1] : undefined;
  if (visit_id !== FAMILY) return { what: answer ? 'visitor_letter' : '' };
  return answer ? { what: 'verdict', company, answer } : { what: OURS.find(([k, says]) => k === kind && says.test(text))?.[2] ?? '', company };
}

const NEAR = 10_000;

export function diary(db: Db): Woke[] {
  const rows = (db.prepare(`SELECT l.at, l.case_id, l.kind, l.text, c.visit_id,
    coalesce(c.company, (SELECT trim(substr(t.sender, 1, instr(t.sender || ',', ',') - 1)) FROM letters t WHERE t.case_id = c.id AND t.sender IS NOT NULL ORDER BY t.id LIMIT 1)) AS company FROM log l LEFT JOIN cases c ON c.id = l.case_id
    WHERE l.public = 1 AND l.kind IN ('wake', 'mail', 'box', 'wipe', 'verdict', 'chase', 'note') ORDER BY l.id DESC LIMIT 3000`).all() as Row[]).sort((a, b) => a.at - b.at);
  if (!rows.length) return [];
  const jobs = db.prepare("SELECT started, ended, exit_code FROM jobs WHERE trigger = 'cron' AND ended IS NOT NULL AND started >= ? ORDER BY id").all(rows[0].at - NEAR) as { started: number; ended: number; exit_code: number }[];
  const wakes: Woke[] = jobs.map((j) => ({ at: j.started, why: 'job', slept: null, ...(j.exit_code ? { failed: true as const } : {}), did: [] }));
  const rest: Row[] = [];
  for (const row of rows) {
    const woke = row.case_id === null ? SLEPT.exec(row.text) : null;
    if (!woke) {
      rest.push(row);
      continue;
    }
    const [, mail, visitor, slept] = woke;
    // The daily job wakes it too, and then both are written down. That is one waking.
    const job = !mail && !visitor && jobs.findIndex((j) => row.at >= j.started - NEAR && row.at <= j.ended + NEAR);
    if (typeof job === 'number' && job >= 0) wakes[job].slept = slept;
    else wakes.push({ at: row.at, why: mail ? 'mail' : visitor ? 'visitor' : null, slept, did: [] });
  }
  wakes.sort((a, b) => a.at - b.at);
  let now = -1;
  for (const row of rest) {
    while (now + 1 < wakes.length && wakes[now + 1].at <= row.at) now++;
    const did = told(row);
    if (now < 0 || !did?.what) continue;
    const same = wakes[now].did.find((d) => d.what === did.what && d.company === did.company && d.answer === did.answer);
    if (same) same.times++;
    else wakes[now].did.push({ ...did, times: 1 });
  }
  return wakes.reverse();
}
