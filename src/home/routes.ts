import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { giveToken, goodToken, sayYes } from '../approve/approve.ts';
import { config } from '../config.ts';
import { getCase, listCases, moveCase, seeCase, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, logLine, type Db } from './db.ts';
import { runDay, type Day } from './daily.ts';
import type { Digs } from './digs.ts';
import { attachedPicture, handSample, keepCovered, pictureOf, SAMPLES, soundOf, type SampleId } from './intake.ts';
import { joinCases, mightBelong, openLetter, toRead } from './repeats.ts';
import { PLAYS, type Company, type PlayId } from './play_company.ts';
import type { BlackOut } from './reader_client.ts';
import { askPapers } from './question.ts';
import { changeReply, isOpen, replyOf, type Page, type ReplyRow } from './replies.ts';
import { pagesOf, type PaperRow } from './search.ts';
import type { Post } from './send.ts';
import { NoWords, SaidEnough, type Speech } from './sound.ts';
import { caseView, inThePile, linesOf } from './view.ts';
import { deleteVisit, findVisit, forgetCookie, startVisit, type Visit } from './visits.ts';

export type Home = {
  db: Db; dataDir: string; pageDir: string; digs: Digs; post: Post; speech: Speech | null; blackOut: BlackOut | null; cameIn?: () => void;
  day?: Day | null; // the daily job, which a visitor may run early for one letter
  company?: Company | null; // the pretend company, on the public page only
  meaning?: Parameters<typeof askPapers>[2];
  seat?: string; // whose pile this page is, when it is not each visitor's own
};

const whoIs = (home: Home, req: IncomingMessage): Visit | null => (home.seat ? { id: home.seat } : findVisit(home.db, req));

type Call = { home: Home; visit: Visit; req: IncomingMessage; res: ServerResponse; url: URL; id: number; n: number };

export class Refused extends Error {
  code: 400 | 404 | 409 | 413 | 429 | 503;
  constructor(code: Refused['code'], why = '') {
    super(why);
    this.code = code;
  }
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png', webp: 'image/webp', mp3: 'audio/mpeg' };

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
  const card = (row: CaseRow) => ({ ...caseCard(row), ...inThePile(home.db, row), to_read: toRead(home.db, row) });
  json(res, 200, { cases: listCases(home.db, visit.id).map(card), lasting: visit.id === FAMILY ? [] : listCases(home.db, FAMILY).map(card) });
}

const wait = (seconds: number) => new Promise<void>((ok) => void setTimeout(ok, seconds * 1000).unref());

// What a visitor may do in the company's place, and whether the daily job can be tried early.
function playing({ company, day, post }: Home, row: CaseRow, visit: Visit) {
  const mine = row.visit_id === visit.id;
  return { plays: (mine && company?.plays(row)) || [], later: mine && visit.id !== FAMILY && !!day && !!post.inbox && row.state === 'waiting' };
}

async function oneCase({ home, visit, res, id }: Call) {
  const before = seeCase(home.db, id, visit.id);
  if (!before) throw new Refused(404);
  if (home.day && before.visit_id === visit.id && before.case_address && before.state !== 'closed') await Promise.race([home.day.room.pageOpen(id), wait(config.mail_page_wait_seconds)]);
  const row = seeCase(home.db, id, visit.id);
  if (!row) throw new Refused(404);
  const view = caseView(home.db, row);
  json(res, 200, { ...caseCard(row), mine: row.visit_id === visit.id, ...view, inbox_at: home.post.inbox, ...playing(home, row, visit), to_read: toRead(home.db, row), might_belong: mightBelong(home.db, row), token: view.reply && giveToken(home.db, view.reply.id, visit.id) });
}

// The same letter twice is the same case, however often she drops it on the mat.
async function letterCame({ home, visit, req, res }: Call) {
  const { sample } = await bodyOf(req);
  if (!SAMPLES.includes(sample as SampleId)) throw new Refused(400);
  const paper = handSample(home.db, home.dataDir, sample as SampleId, visit.id);
  if (!paper) throw new Refused(503, 'still reading his papers');
  const had = home.db.prepare('SELECT case_id FROM letters WHERE paper_id = ? AND visit_id = ?').get(paper.id, visit.id) as { case_id: number } | undefined;
  if (had) return json(res, 200, { case_id: had.case_id, again: true, state: getCase(home.db, had.case_id, visit.id)!.state });
  if (!home.digs.canStart(sample as SampleId)) throw new Refused(503, 'resting');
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

// Two letters about one matter. She says so, and the later one goes on the earlier case.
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
      const png = await home.blackOut(readFileSync(path), boxes as number[][]);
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
  const [page] = ownReply(call).pages;
  const path = page && attachedPicture(call.home.db, call.home.dataDir, call.visit.id, page);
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
  json(res, 200, { name, folder, date: doc_date, how, pages, page: n, text, lines: lines.map((l) => l.box), says: lines.map((l) => text.slice(l.start, l.end)), picture: existsSync(picture) });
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

// Only an answer or a reply can be read out, found by its number. Words sent by the browser never are.
async function readOut({ home, visit, req, res }: Call) {
  const body = await bodyOf(req);
  const [[what, id], ...more] = Object.entries(body).length ? Object.entries(body) : [['', 0]];
  if (more.length || !['case_id', 'reply_id'].includes(what) || !Number.isSafeInteger(id)) throw new Refused(400);
  const reply = what === 'reply_id' ? replyOf(home.db, id as number, visit.id) ?? replyOf(home.db, id as number, FAMILY) : undefined;
  const row = what === 'case_id' ? seeCase(home.db, id as number, visit.id) : undefined;
  const words = reply?.body ?? (row?.answer && `${ALOUD[row.answer as keyof typeof ALOUD]} ${caseView(home.db, row).words ?? ''}`.trim());
  if (!words) throw new Refused(404);
  if (!home.speech) throw new Refused(503);
  const sound = await home.speech.say(visit.id, words).catch((e) => { throw e instanceof SaidEnough ? new Refused(503, 'resting') : e; });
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
  json(res, 200, { papers: await askPapers(home.db, { archive_id: FAMILY, visit_id: visit.id }, home.meaning ?? null, words) });
}

function papers({ home, visit, res }: Call) {
  const count = home.db.prepare("SELECT count(*) AS n FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper'");
  const locked = home.db.prepare("SELECT name FROM papers WHERE archive_id = ? AND visit_id = ? AND state = 'locked' ORDER BY name").all(visit.id, visit.id) as { name: string }[];
  json(res, 200, {
    walter: (count.get(FAMILY, FAMILY) as { n: number }).n,
    mine: (count.get(visit.id, visit.id) as { n: number }).n,
    locked: locked.map((p) => p.name),
  });
}

function publicLog({ home, res, url }: Call) {
  const only = url.searchParams.get('checks') === '1' ? "AND kind = 'check'" : '';
  json(res, 200, { lines: home.db.prepare(`SELECT id, at, case_id, kind, text FROM log WHERE public = 1 ${only} ORDER BY id DESC LIMIT 300`).all() });
}

function removeVisit({ home, visit, res }: Call) {
  if (home.seat) throw new Refused(409);
  home.digs.dropVisit(visit.id);
  deleteVisit(home.db, home.dataDir, visit.id);
  forgetCookie(res);
  json(res, 200, 'deleted');
}

const ROUTES: [method: string, path: RegExp, run: (call: Call) => void | Promise<void>][] = [
  ['GET', /^\/api\/cases$/, pile],
  ['GET', /^\/api\/cases\/(\d{1,12})$/, oneCase],
  ['POST', /^\/api\/letters$/, letterCame],
  ['GET', /^\/api\/cases\/(\d{1,12})\/events$/, watchDig],
  ['POST', /^\/api\/cases\/(\d{1,12})\/stop$/, stopDig],
  ['POST', /^\/api\/cases\/(\d{1,12})\/dealt$/, dealtWith],
  ['POST', /^\/api\/cases\/(\d{1,12})\/join$/, putTogether],
  ['POST', /^\/api\/cases\/(\d{1,12})\/company$/, playCompany],
  ['POST', /^\/api\/cases\/(\d{1,12})\/later$/, twoWeeksLater],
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
  res.writeHead(200, { 'content-type': TYPES[name.split('.').at(-1)!] ?? 'application/octet-stream', 'content-length': size.size, 'cache-control': 'no-cache' });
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
    if (m) return run({ home, visit, req, res, url, id: Number(m[1]), n: Number(m[2]) });
  }
  throw new Refused(404);
}

export function serve(home: Home): Server {
  return createServer((req, res) => {
    for (const [k, v] of Object.entries(SAFETY)) res.setHeader(k, v);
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
