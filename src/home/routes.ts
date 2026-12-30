import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { giveToken, goodToken, sayYes } from '../approve/approve.ts';
import { config } from '../config.ts';
import { helpedWith } from './atwork.ts';
import { getCase, listCases, moveCase, seeCase, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, isVisitors, logLine, type Db } from './db.ts';
import { nextStep, writeNow } from './chase.ts';
import { runDay, type Day } from './daily.ts';
import { diary } from './diary.ts';
import type { Digs } from './digs.ts';
import { recordedAt } from './events.ts';
import { daySaid, inWords } from './facts.ts';
import { attachedPicture, handSample, keepCovered, keepFile, pictureOf, SAMPLES, shaOf, soundOf, type NewFile, type SampleId } from './intake.ts';
import { canBringMore, canLookAgain, joinCases, lookAgain, mightBelong, openLetter, toRead } from './repeats.ts';
import { PLAYS, type Company, type PlayId } from './play_company.ts';
import type { BlackOut, Unzip } from './reader_client.ts';
import { askPapers } from './question.ts';
import { changeReply, isOpen, replyOf, type Page, type ReplyRow } from './replies.ts';
import { keepsakeFor, putKeepsakeAway } from './keepsake.ts';
import { asleepFor } from './nap.ts';
import { BILL, isOurs, letterOf, PAIR, pairOf, RECEIPT } from './samplepapers.ts';
import { pagesOf, textOf, type PaperRow } from './search.ts';
import type { Post } from './send.ts';
import { LANGUAGES, type InWords, type Language } from './inwords.ts';
import { NoWords, SaidEnough, type Speech } from './sound.ts';
import { letterPage } from './letterpage.ts';
import { asTyped, plainOrder, TRICK_FOLDER, trickLetter } from './tricks.ts';
import { caseView, inThePile, linesOf } from './view.ts';
import { joined, turn, wholly } from '../../page/tongue.js';
import { deleteVisit, findVisit, forgetCookie, startVisit, type Visit } from './visits.ts';

export type Home = {
  db: Db; dataDir: string; pageDir: string; digs: Digs; post: Post; speech: Speech | null; blackOut: BlackOut | null; cameIn?: () => void;
  woke?: () => number | null; // how many seconds the machine had slept, when this very request woke it
  day?: Day | null; // the daily job, which a visitor may run early for one letter
  company?: Company | null; // the sample company, on the public page only
  meaning?: Parameters<typeof askPapers>[2];
  read?: (() => unknown) | null; // opens what has come in, one file at a time, on the other machine
  wake?: () => void; // gets that machine up, before anything has come in
  unzip?: Unzip | null;
  cleared?: () => void; // tells the services that keep something for a visit that it is gone
  seat?: string; // whose pile this page is, when it is not each visitor's own
  inWords?: InWords; // the answer in the family's language, where our own lines are not enough
  theirs?: boolean; // a family's own copy, where none of Walter's things are
};

const whoIs = (home: Home, req: IncomingMessage): Visit | null => (home.seat ? { id: home.seat } : findVisit(home.db, req));

type Call = { home: Home; visit: Visit; req: IncomingMessage; res: ServerResponse; url: URL; id: number; n: number; sha: string };

export class Refused extends Error {
  code: 400 | 404 | 409 | 413 | 429 | 503;
  constructor(code: Refused['code'], why = '') {
    super(why);
    this.code = code;
  }
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png', jpg: 'image/jpeg', doc: 'application/msword', webp: 'image/webp', mp3: 'audio/mpeg' };

const SAFETY = {
  'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

function json(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const caseCard = ({ id, company, state, answer, reason, opened, closed }: CaseRow) => ({ id, company, state, answer, reason, opened, closed });

function pile({ home, visit, res }: Call) {
  const card = (row: CaseRow) => ({ ...caseCard(row), ...inThePile(home.db, row) });
  json(res, 200, { cases: listCases(home.db, visit.id).map(card), lasting: visit.id === FAMILY ? [] : listCases(home.db, FAMILY).map(card) });
}

const wait = (seconds: number) => new Promise<void>((ok) => void setTimeout(ok, seconds * 1000).unref());

// What a visitor may do in the company's place, and whether the daily job can be tried early.
function playing({ db, company, day, post }: Home, row: CaseRow, visit: Visit) {
  const mine = row.visit_id === visit.id;
  return { plays: (mine && company?.plays(row)) || [], later: mine && visit.id !== FAMILY && !!day && !!post.inbox && row.state === 'waiting', next: mine && day ? nextStep(db, row) : null };
}

// Our sample bill with our sample old paper, brought in the way she brings her own.
const areOurs = (db: Db, row: CaseRow) => row.archive_id !== FAMILY && !!pairOf(db, letterOf(db, row.id));

async function oneCase({ home, visit, res, id }: Call) {
  const before = seeCase(home.db, id, visit.id);
  if (!before) throw new Refused(404);
  if (home.day && before.visit_id === visit.id && before.case_address && before.state !== 'closed') await Promise.race([home.day.room.pageOpen(id), wait(config.mail_page_wait_seconds)]);
  const row = seeCase(home.db, id, visit.id);
  if (!row) throw new Refused(404);
  const view = caseView(home.db, row);
  const to_read = toRead(home.db, row);
  json(res, 200, { ...caseCard(row), answer: to_read ? null : row.answer, mine: row.visit_id === visit.id, kept: isVisitors(home.db, id), own: row.archive_id !== FAMILY, ours: areOurs(home.db, row), ...view, inbox_at: home.post.inbox, ...playing(home, row, visit), to_read, might_belong: mightBelong(home.db, row), look_again: canLookAgain(home.db, row), bring_more: canBringMore(home.db, row) && !areOurs(home.db, row), ...(row.visit_id === visit.id && keepsakeFor(home.db, row)), recorded: recordedAt(home.db, row.id), token: view.reply && giveToken(home.db, view.reply.id, visit.id) });
}

// Marks that turn letters round are taken out, or a name could read as another kind of file.
const plainName = (name: string) => name.replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

// A file comes as its bytes, with its name beside them. The name is only shown to her, and nothing here looks inside.
function nameOf(req: IncomingMessage): { folder: string; name: string } | null {
  const raw = req.headers['x-file-name'];
  if (typeof raw !== 'string') return null;
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    throw new Refused(400);
  }
  const parts = path.split(/[\\/]/).map((p) => plainName(p)).filter((p) => p && p !== '.' && p !== '..');
  const name = parts.pop()?.slice(0, 120);
  if (!name) throw new Refused(400);
  return { folder: ['brought in', ...parts].join('/').slice(0, 200), name };
}

const whose = ({ visit }: Call) => (visit.id === FAMILY ? 'family' : 'visit');

function tooBig({ home }: Call, what: string): never {
  logLine(home.db, { kind: 'refused', text: `${what} was too big and was not kept`, public: true });
  throw new Refused(413);
}

async function fileIn(call: Call, most_mb: number, what: string): Promise<Buffer> {
  const bytes = await bytesOf(call.req, most_mb * 1e6).catch((e) => (e instanceof Refused && e.code === 413 ? tooBig(call, what) : Promise.reject(e)));
  if (!bytes.length) throw new Refused(400);
  // She may have cleared everything away while it was on its way.
  if (!whoIs(call.home, call.req)) throw new Refused(404, 'no visit');
  return bytes;
}

// A letter counts from when it is looked into. A photo she changed her mind about was only opened. Our sample papers never count.
const noMoreLetters = (db: Db, visit: Visit) =>
  visit.id !== FAMILY && (db.prepare('SELECT count(*) AS n FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.visit_id = ? AND p.archive_id = ? AND p.sha256 != ?').get(visit.id, visit.id, BILL) as { n: number }).n >= config.own_letters_per_visit;

// One visit may only bring so much. The same file again is no second file.
function putAway(call: Call, f: Pick<NewFile, 'folder' | 'name' | 'bytes' | 'role'>): { id: number; fresh: boolean } {
  const { home: { db, dataDir }, visit } = call;
  const mine = { archive_id: visit.id, visit_id: visit.id };
  const had = db.prepare('SELECT role FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ?').get(visit.id, visit.id, shaOf(f.bytes)) as { role: string } | undefined;
  if (visit.id !== FAMILY && !isOurs(shaOf(f.bytes))) {
    const { kept, papers, photos } = db.prepare(`SELECT ifnull(sum(bytes), 0) AS kept, count(*) FILTER (WHERE role = 'paper') AS papers, count(*) FILTER (WHERE role = 'demand' AND state != 'unopened') AS photos
      FROM papers WHERE archive_id = ? AND visit_id = ? AND role IN ('paper','demand') AND sha256 NOT IN (?, ?)`).get(visit.id, visit.id, BILL, RECEIPT) as { kept: number; papers: number; photos: number };
    if (!had && kept + f.bytes.length > config.visit_total_mb * 1e6) throw new Refused(413);
    if (!had && f.role === 'paper' && papers >= config.files_per_intake.visit) throw new Refused(429);
    if (had?.role !== 'demand' && f.role === 'demand' && (photos >= config.letter_photos_per_visit || noMoreLetters(db, visit))) throw new Refused(429);
  }
  return keepFile(db, dataDir, { ...mine, ...f });
}

// Her own letter. It is opened on the other machine first, so the page asks again until there is a case.
async function ownLetter(call: Call, name: { folder: string; name: string }) {
  const { home, res } = call;
  const can = home.read && home.digs.canStart(null);
  // Our sample bill can still be shown from its recording when there is nothing left for her own.
  if (!home.read || (!can && !home.digs.canStart(PAIR))) throw new Refused(503, 'resting');
  const bytes = await fileIn(call, config.letter_photo_mb, 'a letter');
  if (!can && shaOf(bytes) !== BILL) throw new Refused(503, 'resting');
  const { id } = putAway(call, { ...name, bytes, role: 'demand' });
  home.read();
  json(res, 202, { paper_id: id });
}

// Our letter with the visitor's own order in it. It is opened, kept and counted like any letter a visitor brings.
function ownTrick(call: Call, words: unknown) {
  const { home, res } = call;
  const order = plainOrder(words);
  if (!order) throw new Refused(400);
  if (!home.read || !home.digs.canStart(null)) throw new Refused(503, 'resting');
  const typed = asTyped(trickLetter(order));
  const page = letterPage(typed);
  const { id } = putAway(call, { folder: TRICK_FOLDER, name: page ? 'your trick.pdf' : 'your trick.txt', bytes: page ?? Buffer.from(typed), role: 'demand' });
  home.read();
  json(res, 202, { paper_id: id });
}

function letterRead({ home: { db }, visit, res, id }: Call) {
  const paper = db.prepare("SELECT * FROM papers WHERE id = ? AND archive_id = ? AND visit_id = ? AND role = 'demand'").get(id, visit.id, visit.id) as PaperRow | undefined;
  if (!paper) throw new Refused(404);
  if (['waiting', 'reading'].includes(paper.state)) return json(res, 200, { waiting: true, opening: paper.state === 'reading' });
  if (paper.state !== 'done' || !textOf(db, id).trim()) return json(res, 200, { failed: true });
  if (paper.sha256 !== BILL && !db.prepare('SELECT 1 FROM letters WHERE paper_id = ?').get(id) && noMoreLetters(db, visit)) throw new Refused(429);
  json(res, 200, openLetter(db, id, visit.id));
}

// One of his papers, sent file by file under the hash of what is in it, so a folder chosen again goes on where it stopped.
async function paperCame(call: Call) {
  const { home, visit, req, res, sha } = call;
  const name = nameOf(req);
  if (!name) throw new Refused(400);
  if (home.db.prepare('SELECT 1 FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ?').get(visit.id, visit.id, sha)) return json(res, 200, { state: 'skipped' });
  if (!home.read) throw new Refused(503, 'resting');
  const bytes = await fileIn(call, config.file_mb[whose(call)], 'a file');
  if (shaOf(bytes) !== sha) throw new Refused(400);
  const { fresh } = putAway(call, { ...name, bytes, role: 'paper' });
  home.read();
  json(res, 200, { state: fresh ? 'stored' : 'skipped' });
}

const NOT_PAPERS = /^(\..*|Thumbs\.db|desktop\.ini|.*\.lnk)$/i;

async function zipCame(call: Call) {
  const { home, req, res } = call;
  const name = nameOf(req);
  if (!name) throw new Refused(400);
  if (!home.read || !home.unzip) throw new Refused(503, 'resting');
  const out = await home.unzip(await fileIn(call, config.zip_unpacked_mb, 'a zip'));
  if ('refused' in out) {
    logLine(home.db, { kind: 'refused', text: 'a zip was refused whole', public: true });
    return json(res, 413, { error: 'refused', why: out.refused });
  }
  if (!whoIs(home, req)) throw new Refused(404, 'no visit');
  const files = out.files.map((f) => ({ ...f, name: plainName(f.name) || 'file' })).filter((f) => !NOT_PAPERS.test(f.name)).map((f) => {
    try {
      if (!f.bytes.length || f.bytes.length > config.file_mb[whose(call)] * 1e6) throw new Refused(413);
      return { name: f.name, state: putAway(call, { folder: name.folder, name: f.name, bytes: f.bytes, role: 'paper' }).fresh ? 'stored' : 'skipped' };
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return { name: f.name, state: 'refused' };
    }
  });
  home.read();
  json(res, 200, { files });
}

// The same letter twice is the same case, however often she drops it on the mat.
async function letterCame(call: Call) {
  const { home, visit, req, res } = call;
  const name = nameOf(req);
  if (name) return ownLetter(call, name);
  const { sample, trick } = await bodyOf(req);
  if (home.theirs) throw new Refused(404);
  if (trick !== undefined) return ownTrick(call, trick);
  if (!SAMPLES.includes(sample as SampleId)) throw new Refused(400);
  const paper = handSample(home.db, home.dataDir, sample as SampleId, visit.id);
  if (!paper) throw new Refused(503, 'still reading his papers');
  const had = home.db.prepare('SELECT case_id FROM letters WHERE paper_id = ? AND visit_id = ?').get(paper.id, visit.id) as { case_id: number } | undefined;
  if (had) return json(res, 200, { case_id: had.case_id, again: true, state: getCase(home.db, had.case_id, visit.id)!.state });
  if (!home.digs.canStart(sample as SampleId)) throw new Refused(503, 'resting');
  // His old file may be opened again beside the search, so that machine gets up while the search begins.
  home.wake?.();
  const { case_id, again } = openLetter(home.db, paper.id, visit.id);
  json(res, 200, { case_id, again, state: getCase(home.db, case_id, visit.id)!.state });
}

async function watchDig({ home, visit, req, res, id }: Call) {
  const row = seeCase(home.db, id, visit.id);
  if (!row) throw new Refused(404);
  const after = Number(req.headers['last-event-id'] ?? 0);
  if (!Number.isSafeInteger(after) || after < 0) throw new Refused(400);
  if (!(await home.digs.watch(id, visit.id, row.visit_id === visit.id, after, res))) throw new Refused(503, 'resting');
}

function stopDig(call: Call) {
  ownCase(call);
  call.home.digs.stop(call.id);
  json(call.res, 200, { state: ownCase(call).state });
}

function dealtWith(call: Call) {
  ownCase(call);
  json(call.res, 200, { state: moveCase(call.home.db, call.id, call.visit.id, 'dealt_with', 'her') });
}

function lookOnceMore(call: Call) {
  ownCase(call);
  if (!call.home.digs.canStart(null)) throw new Refused(503, 'resting');
  lookAgain(call.home.db, call.id, call.visit.id);
  json(call.res, 200, { case_id: call.id });
}

// Two letters about one matter. She says so, and from then on they are kept together.
async function putTogether(call: Call) {
  const { home, visit, req, res, id } = call;
  ownCase(call);
  const { case_id, ...more } = await bodyOf(req);
  if (!Number.isSafeInteger(case_id) || Object.keys(more).length) throw new Refused(400);
  if (!getCase(home.db, case_id as number, visit.id)) throw new Refused(404);
  json(res, 200, { case_id: joinCases(home.db, id, case_id as number, visit.id) });
}

// A visitor plays the company. Only three things can be asked for, and none of them is a sentence.
async function playCompany(call: Call) {
  const { home, visit, req, res, id } = call;
  ownCase(call);
  const { what, ...more } = await bodyOf(req);
  if (!PLAYS.includes(what as PlayId) || Object.keys(more).length) throw new Refused(400);
  if (!home.company) throw new Refused(409);
  await home.company.play(id, visit.id, what as PlayId);
  if (what !== 'ignore') home.day?.room.expect(id);
  json(res, 200, { state: ownCase(call).state, played: what });
}

// The real daily job, run early for this one letter with its clock moved on.
async function twoWeeksLater(call: Call) {
  const { home, visit, res, id } = call;
  ownCase(call);
  // The lasting pile waits for the real clock.
  if (!home.day || !home.post.inbox || visit.id === FAMILY) throw new Refused(409);
  const { job, early } = await runDay(home.day, { case_id: id, visit_id: visit.id });
  json(res, 200, { job, early, state: ownCase(call).state });
}

// They replied and did not answer, and she would sooner write again than wait. It is written now, and still needs her yes.
async function writeAgain(call: Call) {
  const { home, res } = call;
  const row = ownCase(call);
  if (!home.day) throw new Refused(409);
  await writeNow(home.db, home.day.ask, row);
  json(res, 200, { state: ownCase(call).state });
}

function ownReply({ home, visit, id }: Call): ReplyRow {
  const reply = replyOf(home.db, id, visit.id);
  if (!reply) throw new Refused(404);
  return reply;
}

// These routes take only what is listed. There is no way to name an address.
async function only(call: Call, ...allowed: string[]): Promise<Record<string, unknown>> {
  const body = await bodyOf(call.req, 20_000);
  if (Object.keys(body).every((k) => allowed.includes(k))) return body;
  logLine(call.home.db, { case_id: ownReply(call).case_id, kind: 'refused', text: 'refused a request that asked for more than it may', public: true });
  throw new Refused(400);
}

const isBox = (b: unknown) => Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number' && n >= 0 && n <= 1) && b[0] < b[2] && b[1] < b[3];

async function changeWords(call: Call) {
  const { home, visit, res, id } = call;
  ownReply(call);
  const { body, boxes, token } = await only(call, 'body', 'boxes', 'token');
  const reply = ownReply(call);
  if (!isOpen(home.db, reply) || (token !== undefined && !goodToken(home.db, id, token, reply.full_hash))) throw new Refused(409);
  if (body !== undefined && (typeof body !== 'string' || !body.trim() || body.length > config.reply_max_chars)) throw new Refused(400);
  if (boxes !== undefined && (!Array.isArray(boxes) || boxes.length > config.black_out_boxes || !boxes.every(isBox) || !reply.pages.length)) throw new Refused(400);
  let { pages } = reply;
  if (boxes) {
    const { paper_id, page } = pages[0];
    const plain: Page = { paper_id, page };
    pages = [plain];
    if (boxes.length) {
      const path = attachedPicture(home.db, home.dataDir, visit.id, plain);
      if (!home.blackOut || !path || !existsSync(path)) throw new Refused(503);
      const png = await home.blackOut(readFileSync(path), boxes as number[][], visit.id !== FAMILY);
      if (!whoIs(home, call.req)) throw new Refused(404);
      pages = [{ ...plain, boxes: boxes as number[][], covered: keepCovered(home.dataDir, visit.id, png) }];
    }
  }
  const full_hash = changeReply(home.db, reply, { body: typeof body === 'string' ? body.trim() : reply.body, pages });
  json(res, 200, { full_hash, token: giveToken(home.db, id, visit.id) });
}

async function saidYes(call: Call) {
  const { home, visit, res, id } = call;
  ownReply(call);
  const { token } = await only(call, 'token');
  let state = sayYes(home.db, id, visit.id, token);
  if (ownReply(call).how === 'mail') state = await home.post.send(id, visit.id);
  json(res, 200, { state });
}

function postedIt(call: Call) {
  ownReply(call);
  json(call.res, 200, { state: call.home.post.posted(call.id, call.visit.id) });
}

function replyPicture(call: Call) {
  // Her own, or one in the pile that everybody can read.
  const reply = replyOf(call.home.db, call.id, call.visit.id) ?? replyOf(call.home.db, call.id, FAMILY);
  const [page] = reply?.pages ?? [];
  const path = page && attachedPicture(call.home.db, call.home.dataDir, reply!.visit_id, page);
  if (!path || !existsSync(path)) throw new Refused(404);
  call.res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
  createReadStream(path).pipe(call.res);
}

function onePage({ home, visit, res, url, id, n }: Call) {
  const paper = home.db.prepare("SELECT * FROM papers WHERE id = ? AND visit_id IN (?, ?) AND state = 'done'").get(id, visit.id, FAMILY) as PaperRow | undefined;
  if (!paper || n < 1 || n > paper.pages) throw new Refused(404);
  const picture = pictureOf(home.dataDir, paper, n);
  if (url.searchParams.get('picture') === '1') {
    if (!existsSync(picture)) throw new Refused(404);
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=600' });
    createReadStream(picture).pipe(res);
    return;
  }
  const { name, folder, doc_date, how, pages } = paper;
  const text = pagesOf(home.db, id).get(n) ?? '';
  const lines = linesOf(home.db, id, n);
  json(res, 200, { name, folder, date: daySaid(doc_date, textOf(home.db, id)), how, pages, page: n, text, lines: lines.map((l) => l.box), says: lines.map((l) => text.slice(l.start, l.end)), picture: existsSync(picture) });
}

// An old voice note, from the start or from the moment a browser asks for.
function paperSound({ home, visit, req, res, id }: Call) {
  const paper = home.db.prepare("SELECT * FROM papers WHERE id = ? AND visit_id IN (?, ?) AND state = 'done' AND how = 'speech'").get(id, visit.id, FAMILY) as PaperRow | undefined;
  const path = paper && soundOf(home.dataDir, paper);
  const size = path && statSync(path, { throwIfNoEntry: false })?.size;
  if (!path || !size) throw new Refused(404);
  const type = { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=600' };
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') ?? [];
  if (!first && !last) {
    res.writeHead(200, { ...type, 'content-length': size });
    return void createReadStream(path).pipe(res);
  }
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (start > end) {
    res.writeHead(416, { 'content-range': `bytes */${size}` });
    return void res.end();
  }
  res.writeHead(206, { ...type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
  createReadStream(path, { start, end }).pipe(res);
}

const ALOUD = { not_owed: 'Not owed.', owed: 'Owed.', cant_tell: "I can't tell." };

// An answer to an earlier letter says first that they have written again.
function answerAloud(db: Db, row: CaseRow): string | null {
  if (!row.answer || toRead(db, row)) return null;
  const { words, newer, letter } = caseView(db, row);
  const first = newer ? `They have written again since. This is the answer to the earlier letter, which came on ${inWords(new Date(letter!.received).toISOString().slice(0, 10))}. ` : '';
  return `${first}${ALOUD[row.answer]} ${words ?? ''}`.trim();
}

// The same words in the family's language. Half in English and half not, it is not read out at all.
async function aloudIn(home: Home, row: CaseRow, english: string, lang: Language): Promise<string> {
  const said = (await home.inWords?.(row, lang)) ?? {};
  const lines = english.split('\n').filter((l) => l.trim()).map((l) => turn(l, lang, said));
  if (!lines.every(wholly)) throw new Refused(409);
  return lines.map(joined).join('\n');
}

// The page puts our own lines into the family's language by itself. This gives it the sentences that are not on its list.
async function inTheirLanguage({ home, visit, res, id, url }: Call) {
  const row = seeCase(home.db, id, visit.id);
  if (!row) throw new Refused(404);
  json(res, 200, { said: (await home.inWords?.(row, url.pathname.slice(-2) as Language)) ?? {} });
}

// Only an answer or a reply can be read out, found by its number. Words sent by the browser never are.
async function readOut({ home, visit, req, res }: Call) {
  const { in: lang, ...body } = await bodyOf(req);
  if (lang !== undefined && !LANGUAGES.includes(lang as Language)) throw new Refused(400);
  const [[what, id], ...more] = Object.entries(body).length ? Object.entries(body) : [['', 0]];
  if (more.length || !['case_id', 'reply_id'].includes(what) || !Number.isSafeInteger(id)) throw new Refused(400);
  const reply = what === 'reply_id' ? replyOf(home.db, id as number, visit.id) ?? replyOf(home.db, id as number, FAMILY) : undefined;
  const row = what === 'case_id' ? seeCase(home.db, id as number, visit.id) : undefined;
  const english = reply?.body ?? (row && answerAloud(home.db, row));
  if (!english) throw new Refused(404);
  if (!home.speech) throw new Refused(503);
  const words = lang ? await aloudIn(home, row ?? seeCase(home.db, reply!.case_id, visit.id)!, english, lang as Language) : english;
  const sound = await home.speech.say(visit.id, words, lang as Language | undefined).catch((e) => { throw e instanceof SaidEnough ? new Refused(503, 'resting') : e; });
  // The lasting cases are everybody's, so nothing a visitor does is noted there.
  const heard = row ?? seeCase(home.db, reply!.case_id, visit.id);
  if (heard?.visit_id === visit.id) helpedWith(home.db, heard.id, 'aloud');
  res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': sound.length, 'cache-control': 'no-store' });
  res.end(sound);
}

// Her spoken question comes back as words, for her to mend before she asks it.
async function hearQuestion({ home, req, res }: Call) {
  const sound = await bytesOf(req, config.spoken_question_mb * 1e6);
  if (!sound.length) throw new Refused(400);
  if (!home.speech) throw new Refused(503);
  const words = await home.speech.ask(sound).catch((e) => { throw e instanceof SaidEnough ? new Refused(503, 'resting') : e instanceof NoWords ? new Refused(400) : e; });
  json(res, 200, { words: words.slice(0, config.question_max_chars) });
}

async function askHisPapers({ home, visit, req, res }: Call) {
  const { words, ...more } = await bodyOf(req);
  if (typeof words !== 'string' || !words.trim() || words.length > config.question_max_chars || Object.keys(more).length) throw new Refused(400);
  json(res, 200, await askPapers(home.db, { archive_id: FAMILY, visit_id: visit.id }, home.meaning ?? null, words));
}

function papers({ home, visit, res, url }: Call) {
  // She is about to bring something, so the machine that opens it can get up already.
  if (url.searchParams.get('soon') === '1' && (home.digs.canStart(null) || home.digs.canStart(PAIR))) home.wake?.();
  // Our sample paper is not one of hers, so it is told of by itself.
  const count = home.db.prepare("SELECT count(*) AS n FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper' AND sha256 != ?");
  const sample = home.db.prepare('SELECT state FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ?').get(visit.id, visit.id, RECEIPT) as { state: string } | undefined;
  const now = home.db.prepare("SELECT count(*) AS n FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper' AND sha256 != ? AND state IN ('waiting','reading')").get(visit.id, visit.id, RECEIPT) as { n: number };
  const unopened = home.db.prepare("SELECT name FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper' AND sha256 != ? AND state = 'unopened' ORDER BY name").all(visit.id, visit.id, RECEIPT) as { name: string }[];
  const locked = home.db.prepare("SELECT name FROM papers WHERE archive_id = ? AND visit_id = ? AND state = 'locked' ORDER BY name").all(visit.id, visit.id) as { name: string }[];
  const ready = home.db.prepare("SELECT count(*) AS n FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper' AND sha256 != ? AND state = 'done'").get(visit.id, visit.id, RECEIPT) as { n: number };
  const letters = home.db.prepare("SELECT count(*) AS n FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'demand'").get(visit.id, visit.id) as { n: number };
  json(res, 200, {
    walter: (count.get(FAMILY, FAMILY, RECEIPT) as { n: number }).n,
    mine: (count.get(visit.id, visit.id, RECEIPT) as { n: number }).n,
    ready: ready.n,
    locked: locked.map((p) => p.name),
    unopened: visit.id === FAMILY && !home.theirs ? [] : unopened.map((p) => p.name),
    waiting: now.n,
    letters: visit.id === FAMILY ? 0 : letters.n,
    removable: !home.seat,
    resting: !home.digs.canStart(null),
    sample: sample?.state,
    samples: !home.theirs && !!home.read && home.digs.canStart(PAIR), // whether our sample papers can be looked into just now
  });
}

function notNow(call: Call) {
  putKeepsakeAway(call.home.db, ownCase(call));
  json(call.res, 200, {});
}

function publicLog({ home, res, url }: Call) {
  const only = url.searchParams.get('checks') === '1' ? "AND l.kind = 'check'" : '';
  const lines = home.db.prepare(`SELECT l.id, l.at, l.case_id, l.kind, l.text, c.company FROM log l LEFT JOIN cases c ON c.id = l.case_id
    WHERE l.public = 1 ${only} ORDER BY l.id DESC LIMIT 300`).all() as { case_id: number | null; company: string | null }[];
  json(res, 200, { lines: lines.map((l) => ({ ...l, company: l.case_id && !isVisitors(home.db, l.case_id) ? l.company : null })) });
}

function removeVisit({ home, visit, res }: Call) {
  if (home.seat) throw new Refused(409);
  home.digs.dropVisit(visit.id);
  deleteVisit(home.db, home.dataDir, visit.id);
  home.cleared?.();
  forgetCookie(res);
  json(res, 200, 'deleted');
}

const ROUTES: [method: string, path: RegExp, run: (call: Call) => void | Promise<void>][] = [
  ['GET', /^\/api\/cases$/, pile],
  ['GET', /^\/api\/diary$/, ({ home, res }) => json(res, 200, { wakes: diary(home.db) })],
  ['GET', /^\/api\/cases\/(\d{1,12})$/, oneCase],
  ['GET', /^\/api\/cases\/(\d{1,12})\/in\/(?:es|fr|de|it)$/, inTheirLanguage],
  ['POST', /^\/api\/letters$/, letterCame],
  ['GET', /^\/api\/letters\/(\d{1,12})$/, letterRead],
  ['PUT', /^\/api\/papers\/([0-9a-f]{64})$/, paperCame],
  ['POST', /^\/api\/zips$/, zipCame],
  ['GET', /^\/api\/cases\/(\d{1,12})\/events$/, watchDig],
  ['POST', /^\/api\/cases\/(\d{1,12})\/stop$/, stopDig],
  ['POST', /^\/api\/cases\/(\d{1,12})\/dealt$/, dealtWith],
  ['POST', /^\/api\/cases\/(\d{1,12})\/join$/, putTogether],
  ['POST', /^\/api\/cases\/(\d{1,12})\/not-now$/, notNow],
  ['POST', /^\/api\/cases\/(\d{1,12})\/again$/, lookOnceMore],
  ['POST', /^\/api\/cases\/(\d{1,12})\/company$/, playCompany],
  ['POST', /^\/api\/cases\/(\d{1,12})\/later$/, twoWeeksLater],
  ['POST', /^\/api\/cases\/(\d{1,12})\/write$/, writeAgain],
  ['PUT', /^\/api\/replies\/(\d{1,12})$/, changeWords],
  ['POST', /^\/api\/replies\/(\d{1,12})\/approve$/, saidYes],
  ['POST', /^\/api\/replies\/(\d{1,12})\/posted$/, postedIt],
  ['GET', /^\/api\/replies\/(\d{1,12})\/picture$/, replyPicture],
  ['GET', /^\/api\/papers\/(\d{1,12})\/pages\/(\d{1,4})$/, onePage],
  ['GET', /^\/api\/papers\/(\d{1,12})\/sound$/, paperSound],
  ['POST', /^\/api\/speech$/, readOut],
  ['POST', /^\/api\/speech\/ask$/, hearQuestion],
  ['POST', /^\/api\/questions$/, askHisPapers],
  ['GET', /^\/api\/papers$/, papers],
  ['GET', /^\/api\/log$/, publicLog],
  ['DELETE', /^\/api\/visit$/, removeVisit],
];

function sendPage(home: Home, req: IncomingMessage, res: ServerResponse, path: string) {
  const name = path === '/' ? 'index.html' : /^\/page\/([a-z0-9][a-z0-9._-]*)$/.exec(path)?.[1];
  const file = name && join(home.pageDir, name);
  const size = file && statSync(file, { throwIfNoEntry: false });
  if (!file || !size || !size.isFile()) throw new Refused(404);
  if (path === '/' && !whoIs(home, req) && !startVisit(home.db, req, res)) throw new Refused(429);
  if (path === '/') home.cameIn?.();
  const type = { 'content-type': TYPES[name.split('.').at(-1)!] ?? 'application/octet-stream', 'cache-control': 'no-cache' };
  if (path === '/' && home.theirs) {
    const page = Buffer.from(readFileSync(file, 'utf8').replace('<html ', '<html data-own '));
    res.writeHead(200, { ...type, 'content-length': page.length });
    return void res.end(page);
  }
  res.writeHead(200, { ...type, 'content-length': size.size });
  createReadStream(file).pipe(res);
}

// A page on another site can make her browser call us, but it cannot hide where the call came from.
function fromOurPage(req: IncomingMessage): boolean {
  try {
    return new URL(req.headers.origin ?? '').host === req.headers.host;
  } catch {
    return false;
  }
}

async function bytesOf(req: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > most) throw new Refused(413);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function bodyOf(req: IncomingMessage, most = 10_000): Promise<Record<string, unknown>> {
  const bytes = await bytesOf(req, most);
  try {
    const body = JSON.parse(bytes.toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new Refused(400);
}

async function answer(home: Home, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://home');
  const isPage = req.method === 'GET' && !url.pathname.startsWith('/api/');
  if (isPage) return sendPage(home, req, res, url.pathname);

  const visit = whoIs(home, req);
  if (!visit) throw new Refused(404, 'no visit');
  if (req.method !== 'GET' && !fromOurPage(req)) throw new Refused(400, 'wrong origin');
  for (const [method, path, run] of ROUTES) {
    const m = method === req.method && path.exec(url.pathname);
    if (m) return run({ home, visit, req, res, url, id: Number(m[1]), n: Number(m[2]), sha: m[1] });
  }
  throw new Refused(404);
}

export function serve(home: Home): Server {
  return createServer((req, res) => {
    for (const [k, v] of Object.entries(SAFETY)) res.setHeader(k, v);
    const slept = home.woke?.() ?? null;
    if (slept !== null) {
      logLine(home.db, { kind: 'wake', text: `someone opened the page and woke me after ${asleepFor(slept)} asleep`, public: true });
      res.setHeader('server-timing', `asleep;dur=${slept * 1000}`); // the page tells how quickly it got its answer all the same
    }
    answer(home, req, res).catch((e) => {
      const code = e instanceof Refused ? e.code : e instanceof WrongState ? 409 : 503;
      if (code === 503 && !(e instanceof Refused)) console.error(e);
      if (res.headersSent) return res.destroy();
      json(res, code, { error: code !== 503 ? 'refused' : e instanceof Refused && e.message === 'resting' ? 'resting' : 'waking' });
    });
  });
}

export function ownCase(call: Call): CaseRow {
  const row = getCase(call.home.db, call.id, call.visit.id);
  if (!row) throw new Refused(404);
  return row;
}
