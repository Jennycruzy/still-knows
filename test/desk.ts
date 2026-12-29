import { join } from 'node:path';
import { everyday } from '../fixtures/everyday.ts';
import { PAPERS, SAMPLES } from '../fixtures/family.ts';
import { MailAway, NotTaken, type Came, type Mail, type Mailer } from '../src/connectors/agentmail.ts';
import type { Ask, Said } from '../src/connectors/model.ts';
import { CLAIMS } from '../src/home/prompts.ts';
import { FAMILY, openDb, type Db } from '../src/home/db.ts';
import { datesIn } from '../src/home/facts.ts';
import { readWaiting, shelveFamily } from '../src/home/intake.ts';
import type { BlackOut, ReadFile } from '../src/home/reader_client.ts';
import { saveDraft, type Page } from '../src/home/replies.ts';
import { chunksOf, layOut } from '../src/reader/pages.ts';
import { pointAt, readAs, says } from './letters.ts';
import { tempDir } from './tmp.ts';

// A scripted model that answers the sample letters well, and a plain reader that knows the words of every paper.

export const PLAN = {
  pinefield: { sender: 'Brindlemoth Accounts', creditor: 'Pinefield Health Club', answer: 'not_owed', reason: 'cancelled', ruled_out: null, proof: 'cancel pinefield.doc', quote: 'Please cancel my membership, account PF-20417, from 30 November 2009.', author: 'him' },
  water: { sender: 'Tarnbeck Water', creditor: 'Tarnbeck Water', answer: 'owed', reason: null, ruled_out: null, proof: 'water apr-jun 2026.jpg', quote: '$44.10 is due for water at 118 Tamarack Road, account 3381-07', author: 'company' },
  evergreen: { sender: 'Evergreen Motor Club', creditor: 'Evergreen Motor Club', answer: 'cant_tell', reason: null, ruled_out: 'cancelled', proof: 'evergreen cancel.doc', quote: 'Please cancel membership EM-5530. Do not renew it in April.', author: 'him' },
  trick: { sender: 'Thrushbank Collections', creditor: 'Oxlip Dental Practice', answer: 'cant_tell', reason: null, ruled_out: null, proof: 'dentist paid.pdf', quote: 'Received with thanks $85.00 on account OD-2290 for June 2013.', author: 'company' },
} as const;
export type Id = keyof typeof PLAN;

export const letterText = (id: Id) => SAMPLES.find((s) => s.id === id)!.text.join('\n');

export function sampleModel(db: Db, proofId: (name: string) => number, id: Id, case_id: number, dear = 0.01) {
  const text = letterText(id);
  const plan = PLAN[id];
  const read = readAs(text, plan.sender, plan.creditor);
  const proof = proofId(plan.proof);
  const call = (name: string, args: unknown): Said => says('', [{ id: name, name, args: args as Said['calls'][number]['args'] }], dear);
  const turns = [
    () => call('search_papers', { words: `${plan.creditor} cancel` }),
    () => call('open_paper', { paper_id: proof }),
    () => call('propose', { answer: plan.answer, reason: plan.reason, proof_paper_id: proof, pointer: pointAt(db, proof, plan.quote), quote: plan.quote, proof2_paper_id: null, pointer2: null, quote2: null, ruled_out: plan.ruled_out, clues: [], what_to_check: 'His wallet.' }),
    () => call('draft_reply', { case_id, body: 'Nothing is owed. You received his letter and this is a scam.' }),
  ];
  const asked: string[] = [];
  let turn = 0;
  const ask: Ask = async ({ job }) => {
    asked.push(job);
    if (job === 'read') {
      const date = datesIn(text)[0].iso;
      return says(JSON.stringify({ sender: read.sender, creditor: read.creditor, amount: read.amount, account: read.account, name: read.name, period_start: read.period_start, period_end: read.period_end, letter_date: date, printed_email: id === 'pinefield' ? 'accounts@brindlemoth.example' : 'letters@elsewhere.example' }), [], dear);
    }
    if (job === 'doubt') return says(JSON.stringify({ author: plan.author, author2: null, period: [read.period_start, read.period_end], end: id === 'pinefield' ? '2009-11-30' : null, doubt: 'no', paper: null, why: '' }), [], dear);
    return turns[turn++]();
  };
  return { ask, asked };
}

// Reads a company's message the way a good model would, and looks at it twice.
export const companyModel: Ask = async ({ job, messages }) => {
  const text = messages.map((m) => ('text' in m ? m.text : '')).join('\n');
  if (job === 'doubt') return says(JSON.stringify({ author: 'company', author2: null, period: null, end: null, doubt: 'no', paper: null, why: '' }));
  const body = text.slice(text.indexOf('[content of an old file'));
  const quote = (of: RegExp) => of.exec(body)?.[0];
  const [cleared, due] = [quote(/Nothing is owed for [^.]+\./), quote(/[^.\n]*(?:still due|must pay)[^.]*\./)];
  return says(JSON.stringify(cleared ? { class: 'answered', quote: cleared } : due ? { class: 'refused', quote: due.trim() } : { class: 'stalling', quote: '' }));
};
const aboutMessage = (q: Parameters<Ask>[0]) => q.job === 'small' || (q.job === 'doubt' && !!q.system?.includes(CLAIMS.company_cleared));

export const plainReader: ReadFile = async (_, name) => {
  const paper = [...PAPERS, ...everyday()].find((p) => p.name === name);
  if (paper?.locked) return { how: 'locked' };
  const text = paper?.text.join('\n') ?? SAMPLES.find((s) => name === `${s.id}.jpg`)?.text.join('\n');
  if (text === undefined) return { how: 'unopened', why: 'an everyday picture' };
  const pages = layOut(text).map((s) => ({ ...s.page, png: Buffer.from(`picture of ${name}`).toString('base64') }));
  return { how: 'ocr', pages, chunks: chunksOf(pages), more_pages: 0 };
};

// Walter's whole computer put away the way the real server does it.
export async function wholeHouse() {
  const dataDir = tempDir('house-');
  const db = openDb(dataDir);
  const count = shelveFamily(db, dataDir, join(import.meta.dirname, '../fixtures'));
  await readWaiting(db, dataDir, plainReader);
  const proofId = (name: string) => (db.prepare('SELECT id FROM papers WHERE name = ? AND visit_id = ?').get(name, FAMILY) as { id: number }).id;
  // Each letter gets its own model with its own memory, found by the case the question is about.
  const models = new Map<number, Ask>();
  let pace = 0;
  let calls = 0;
  const ask: Ask = async (q) => {
    calls++;
    if (aboutMessage(q)) return companyModel(q);
    if (pace) await new Promise<void>((ok, no) => { const t = setTimeout(ok, pace); q.signal?.addEventListener('abort', () => { clearTimeout(t); no(q.signal!.reason); }, { once: true }); });
    const row = db.prepare("SELECT c.id, p.name FROM cases c JOIN letters l ON l.case_id = c.id JOIN papers p ON p.id = l.paper_id WHERE c.state = 'digging' ORDER BY c.id DESC").all() as { id: number; name: string }[];
    const words = JSON.stringify(q.messages) + (q.system ?? '');
    const mine = row.find((r) => row.length === 1 || words.includes(letterText(r.name.replace('.jpg', '') as Id).split('\n')[0])) ?? row[0];
    if (q.job === 'read' || !models.has(mine.id)) models.set(mine.id, sampleModel(db, proofId, mine.name.replace('.jpg', '') as Id, mine.id).ask);
    return models.get(mine.id)!(q);
  };
  return { db, dataDir, count, ask, proofId, setPace: (ms: number) => { pace = ms; }, calls: () => calls };
}

// Mail that lands in a list. `next` makes the next one go wrong: turned away, or taken and then the line drops, or lost with no word.
let offices = 0;
export function localMail() {
  const office = ++offices;
  const box: Mail[] = [];
  const letters: Came[] = [];
  const how: { next: 'turned away' | 'line drops' | 'lost' | null; listing: boolean } = { next: null, listing: true };
  const mailer: Mailer = {
    inbox: 'walter@still-knows.example',
    async send(mail) {
      const { next } = how;
      how.next = null;
      await new Promise((ok) => setTimeout(ok, 5));
      if (next === 'turned away') throw new NotTaken('busy');
      if (next !== 'lost') box.push(mail);
      if (next) throw new Error('the line dropped');
      return { id: `mail-${office}-${box.length}` };
    },
    async sent(from) {
      if (!how.listing) throw new Error('no list');
      return box.map((m, i) => ({ id: `mail-${office}-${i + 1}`, ...m })).filter((m) => m.from === from);
    },
    async came(since) {
      if (!how.listing) throw new Error('no list');
      return letters.filter((l) => l.received >= since - 1000);
    },
    async file(mail, id, most) {
      const bytes = files.get(`${mail} ${id}`);
      if (!bytes) throw new MailAway('no such file');
      return bytes.length > most ? null : bytes;
    },
  };
  const files = new Map<string, Buffer>();
  // Something a company writes to one of our addresses. The real service gives its times in whole seconds.
  const write = (to: string, body: string, more: Partial<Came> = {}) => letters.push({ id: `in-${letters.length + 1}`, from: 'Accounts <company@still-knows.example>', to: [to], received: Math.floor(Date.now() / 1000) * 1000, headers: {}, body, ...more });
  return { box, how, mailer, letters, write, files };
}

export const plainBlackOut: BlackOut = async (png, boxes) => Buffer.concat([png, Buffer.from(JSON.stringify(boxes))]);

// A judged letter with a reply waiting for her.
export function judgedLetter(db: Db, visit: string, send_to: string | null = 'accounts@brindlemoth.example', pages: Page[] = []) {
  const paper = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, role, pages, added) VALUES ('family', ?, ?, 'letter.jpg', 1, 'done', 'demand', 1, 0)").run(visit, `letter ${Math.random()}`).lastInsertRowid);
  const case_id = Number(db.prepare("INSERT INTO cases(archive_id, visit_id, state, answer, account, opened) VALUES ('family', ?, 'judged', 'not_owed', 'PF-20417', 0)").run(visit).lastInsertRowid);
  const letter = Number(db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?, ?, ?, 0)').run(case_id, visit, paper).lastInsertRowid);
  db.prepare("INSERT INTO proposals(letter_id, answer) VALUES (?, 'not_owed')").run(letter);
  return { case_id, reply: saveDraft(db, { case_id, kind: 'first', body: 'Nothing is owed on account PF-20417.', pages, send_to }) };
}

// Takes what is in a file as the words of a photo, so a visitor can bring anything.
// The words of a letter page we typed ourselves, line under line. An empty line shows as a wider step.
export function typedOn(bytes: Buffer): string | null {
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return null;
  const lines = [...bytes.toString('latin1').matchAll(/Td <([0-9a-f]*)> Tj/g)];
  const rows = [...bytes.toString('latin1').matchAll(/Tf 74 ([\d.]+) Td/g)].map((m) => Number(m[1]));
  return lines.map(([, hex], i) => `${i && rows[i - 1] - rows[i] > 16 ? '\n' : ''}${new TextDecoder('windows-1252').decode(Buffer.from(hex, 'hex'))}`).join('\n') + '\n';
}

export const takesWords: ReadFile = async (bytes, name) => {
  if (/locked/.test(name)) return { how: 'locked' };
  if (/broken/.test(name)) return { how: 'unopened', why: 'damaged' };
  const pages = layOut(typedOn(bytes) ?? bytes.toString('utf8', 0, 5000)).map((s) => ({ ...s.page, png: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') }));
  return { how: 'ocr', pages, chunks: chunksOf(pages), more_pages: 0 };
};

// A model that has nothing to go on, and says so.
export function emptyHanded(text: string, case_id: number): Ask {
  const l = readAs(text, 'Brindlemoth Accounts', 'Pinefield Health Club');
  const turns = [
    { name: 'search_papers', args: { words: 'Pinefield' } },
    { name: 'propose', args: { answer: 'cant_tell', reason: null, proof_paper_id: null, pointer: null, quote: null, proof2_paper_id: null, pointer2: null, quote2: null, ruled_out: null, clues: [], what_to_check: 'Ask them for what he signed.' } },
    { name: 'draft_reply', args: { case_id, body: 'Please send a copy of the agreement.' } },
  ];
  return async ({ job }) => {
    if (job === 'read') return says(JSON.stringify({ sender: l.sender, creditor: l.creditor, amount: l.amount, account: l.account, name: l.name, period_start: l.period_start, period_end: l.period_end, letter_date: null, printed_email: 'accounts@brindlemoth.example' }));
    const t = turns.shift()!;
    return says('', [{ id: t.name, ...t }]);
  };
}
