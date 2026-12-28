import { config } from '../config.ts';
import { mailerAt, type Came, type Mailer } from '../connectors/agentmail.ts';
import type { Ask } from '../connectors/model.ts';
import { getCase, moveCase, moves, type By, type CaseRow } from './cases.ts';
import { FAMILY, inOneGo, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { asMoney, findQuote, moneyIn, periodInWords, saysNothingOwed } from './facts.ts';
import { keepMessage, unchanged } from './intake.ts';
import { CLASS_MESSAGE, fill, fromFile } from './prompts.ts';
import { companyCleared, theirQuote } from './run.ts';

// Reads what a company writes back. A reply is not an answer: only their own words, twice looked at, close a case.

export type Class = 'answered' | 'refused' | 'stalling' | 'automatic';
export type MailroomOptions = { db: Db; dataDir: string; mailer: Mailer | null; ask: Ask };
export type Mailroom = ReturnType<typeof startMailroom>;

// Our inbox, and the sample company's, which only the public page has.
export const mailFromStart = ({ MAIL_URL, MAIL_INBOX, COMPANY_INBOX }: NodeJS.ProcessEnv): Mailer | null =>
  (MAIL_URL && MAIL_INBOX ? mailerAt(MAIL_URL, MAIL_INBOX, COMPANY_INBOX ? [COMPANY_INBOX] : []) : null);

export const addressIn = (from: string) => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();

export function isAutomatic({ from, headers }: Pick<Came, 'from' | 'headers'>): boolean {
  const said = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim().toLowerCase()]));
  const auto = said.get('auto-submitted');
  return (auto !== undefined && !/^no\b/.test(auto)) || said.has('x-autoreply') || said.has('x-autorespond') || said.get('precedence') === 'auto_reply'
    || /^(?:(?:no|do[-_.]?not)[-_.]?reply|mailer-daemon)\b/.test(addressIn(from));
}

// Our own letter often comes back under their answer. Those are not their words.
const theirWords = (body: string) => body.split('\n').filter((line) => !/^\s*>/.test(line)).join('\n');

type MessageRow = { id: number; case_id: number; sender: string; received: number; class: Class | null; body: string };
type Heard = { said: Class; quote: string | null };

export function startMailroom({ db, dataDir, mailer, ask }: MailroomOptions) {
  const looked = new Map<number, number>();
  const expecting = new Map<number, number>();
  let going: Promise<unknown> = Promise.resolve();

  // Nothing broken that a model says can come out as anything but "they did not answer".
  async function hear(row: CaseRow, m: MessageRow, paper_id: number): Promise<Heard> {
    const nothing: Heard = { said: 'stalling', quote: null };
    if (m.body.length > config.message_max_chars) return nothing;
    // The letter we wrote about, which need not be the last one that came.
    const letter = db.prepare('SELECT l.amount, l.period_start, l.period_end FROM letters l JOIN proposals p ON p.letter_id = l.id WHERE l.case_id = ? ORDER BY p.id DESC LIMIT 1').get(row.id) as { amount: string | null; period_start: string | null; period_end: string | null } | undefined;
    const cents = letter?.amount ? moneyIn(`$${letter.amount}`)[0] : undefined;
    const prompt = fill(CLASS_MESSAGE, {
      amount: cents === undefined ? 'their charge' : asMoney(cents), account: row.account ?? '(no number)',
      period: letter?.period_start && letter.period_end ? periodInWords([letter.period_start, letter.period_end]) : 'a time they did not give',
    });
    const words = theirWords(m.body);
    const { text } = await ask({ job: 'small', messages: [{ role: 'user', text: `${prompt}\n\n${fromFile(words)}` }], max_tokens: config.second_reader_tokens });
    let v: { class?: unknown; quote?: unknown } | null = null;
    try {
      v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    } catch {}
    if (!v || typeof v.quote !== 'string' || (v.class !== 'answered' && v.class !== 'refused')) return nothing;
    const ours = db.prepare("SELECT body FROM messages WHERE case_id = ? AND direction = 'out'").all(row.id) as { body: string }[];
    const quote = ours.some((o) => findQuote(o.body, v.quote as string)) ? null : theirQuote(words, v.quote, row.account);
    if (!quote) return nothing;
    if (v.class === 'answered' && !saysNothingOwed(quote)) return nothing;
    if (v.class === 'answered' && !(await companyCleared({ db, ask, case_id: row.id, visit_id: row.visit_id, paper_id, unchanged: (p) => unchanged(dataDir, p) }))) return nothing;
    return { said: v.class, quote };
  }

  const LINES: Record<Class, string> = {
    answered: 'they wrote that nothing is owed',
    refused: 'they wrote that it is still due',
    stalling: 'They replied, but did not answer.',
    automatic: 'an automatic reply came and does not count',
  };

  // Words that came while a reply was on its way out still count once it has gone. Mail times come in whole seconds.
  function act({ id, visit_id }: CaseRow, by: By) {
    const row = getCase(db, id, visit_id);
    const said = db.prepare(`SELECT class FROM messages WHERE case_id = ? AND direction = 'in' AND class IN ('answered','refused')
      AND received / 1000 >= ifnull((SELECT max(drafted) / 1000 FROM replies WHERE case_id = ? AND posted_at IS NOT NULL), 0) ORDER BY id DESC LIMIT 1`).get(id, id) as { class: 'answered' | 'refused' } | undefined;
    const move = said && (said.class === 'answered' ? 'company_answered' : 'company_refused');
    if (row && move && (moves[move].from as string[]).includes(row.state)) moveCase(db, id, visit_id, move, by);
  }

  async function read(row: CaseRow, m: MessageRow, automatic: boolean, by: By) {
    const heard: Heard = automatic
      ? { said: 'automatic', quote: null }
      : await hear(row, m, keepMessage(db, dataDir, { message_id: m.id, archive_id: row.archive_id, visit_id: row.visit_id, company: row.company, sender: m.sender, received: m.received, body: m.body }));
    inOneGo(db, () => {
      if (!db.prepare('UPDATE messages SET class = ?, quote = ? WHERE id = ? AND class IS NULL').run(heard.said, heard.quote, m.id).changes) return;
      logLine(db, { case_id: row.id, kind: 'mail', text: heard.said === 'stalling' ? LINES.stalling : `${LINES[heard.said]}, account ${shortAccount(row.account)}`, public: true });
      act(row, by);
    });
  }

  const owned = (only: number | null) => db.prepare('SELECT * FROM cases WHERE case_address IS NOT NULL AND (:only IS NULL OR id = :only)').all({ only }) as CaseRow[];

  async function pollNow(only: number | null, by: By): Promise<number> {
    const all = owned(only);
    if (!mailer || !all.length) return 0;
    let count = 0;
    const readIn = async (row: CaseRow, m: MessageRow, automatic: boolean) => {
      try {
        await read(row, m, automatic, by);
        count++;
      } catch (e) {
        // She may have cleared everything away in the meantime.
        if (getCase(db, row.id, row.visit_id)) logLine(db, { case_id: row.id, kind: 'late', text: 'could not read their reply yet', public: false });
      }
    };
    // What the sample company said about a visitor's own letter never went through any mail.
    for (const row of all.filter((r) => r.archive_id !== FAMILY)) {
      for (const m of db.prepare("SELECT * FROM messages WHERE case_id = ? AND direction = 'in' AND class IS NULL ORDER BY id").all(row.id) as MessageRow[]) await readIn(row, m, false);
    }
    const rows = all.filter((r) => r.archive_id === FAMILY);
    // Some answer to the inbox and drop the plus part. Then the mail they are answering says which case it is.
    const byMail = db.prepare("SELECT case_id FROM messages WHERE direction = 'out' AND remote_id = ?");
    const byAddress = new Map(rows.map((r) => [r.case_address!.toLowerCase(), r]));
    for (const mail of (rows.length ? await mailer.came(Math.min(...rows.map((r) => r.opened))) : []).sort((a, b) => a.received - b.received)) {
      const row = mail.to.map((to) => byAddress.get(addressIn(to))).find((r) => r !== undefined)
        ?? mail.answers?.map((id) => rows.find((r) => r.id === (byMail.get(id) as { case_id: number } | undefined)?.case_id)).find((r) => r !== undefined);
      if (!row || !getCase(db, row.id, row.visit_id)) continue;
      // Written down first. If reading it fails, it is read the next time we look.
      db.prepare("INSERT OR IGNORE INTO messages(case_id, direction, remote_id, sender, received, body) VALUES (?,'in',?,?,?,?)").run(row.id, mail.id, addressIn(mail.from), mail.received, mail.body.replace(/\r\n?/g, '\n').trim());
      const m = db.prepare("SELECT * FROM messages WHERE case_id = ? AND remote_id = ? AND direction = 'in'").get(row.id, mail.id) as MessageRow | undefined;
      if (!m || m.class !== null) continue;
      await readIn(row, m, isAutomatic(mail));
    }
    for (const row of all) if (getCase(db, row.id, row.visit_id)) act(row, by);
    return count;
  }

  // One look at a time, so no message is read twice.
  function poll(only: number | null = null, by: By = 'code'): Promise<number> {
    const mine = going.then(() => pollNow(only, by));
    going = mine.catch(() => {});
    return mine;
  }

  return {
    poll,

    // While her page is open we look now and then. If the mail cannot be reached she sees nothing of it.
    async pageOpen(case_id: number, now = Date.now()) {
      const gap = now < (expecting.get(case_id) ?? 0) ? config.mail_poll_seconds_expecting : config.mail_poll_seconds_open_page;
      if (now - (looked.get(case_id) ?? 0) < gap * 1000) return;
      looked.set(case_id, now);
      await poll(case_id).catch(() => logLine(db, { kind: 'late', text: 'could not look for replies', public: false }));
    },
    // Something is on its way, so we look more often for a minute.
    expect: (case_id: number, now = Date.now()) => void expecting.set(case_id, now + config.mail_expecting_seconds * 1000),
  };
}
