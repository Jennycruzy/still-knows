import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { getCase, listCases, moveCase, openCase, seeCase, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, inOneGo, type Db } from './db.ts';
import type { Digs } from './digs.ts';
import { handSample, pictureOf, SAMPLES, type SampleId } from './intake.ts';
import { pagesOf, type PaperRow } from './search.ts';
import { caseView, linesOf } from './view.ts';
import { deleteVisit, findVisit, forgetCookie, startVisit, type Visit } from './visits.ts';

export type Home = { db: Db; dataDir: string; pageDir: string; digs: Digs };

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
  json(res, 200, { cases: listCases(home.db, visit.id).map(caseCard), lasting: listCases(home.db, FAMILY).map(caseCard) });
}

function oneCase({ home, visit, res, id }: Call) {
  const row = seeCase(home.db, id, visit.id);
  if (!row) throw new Refused(404);
  json(res, 200, { ...caseCard(row), mine: row.visit_id === visit.id, ...caseView(home.db, row) });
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
  const case_id = inOneGo(home.db, () => {
    const id = openCase(home.db, FAMILY, visit.id);
    home.db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(id, visit.id, paper.id, Date.now());
    return id;
  });
  json(res, 200, { case_id, again: false, state: 'new' });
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
  json(res, 200, { name, folder, date: doc_date, how, pages, page: n, text: pagesOf(home.db, id).get(n) ?? '', lines: linesOf(home.db, id, n).map((l) => l.box), picture: existsSync(picture) });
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
  ['GET', /^\/api\/papers\/(\d{1,12})\/pages\/(\d{1,4})$/, onePage],
  ['GET', /^\/api\/papers$/, papers],
  ['GET', /^\/api\/log$/, publicLog],
  ['DELETE', /^\/api\/visit$/, removeVisit],
];

function sendPage(home: Home, req: IncomingMessage, res: ServerResponse, path: string) {
  const name = path === '/' ? 'index.html' : /^\/page\/([a-z0-9][a-z0-9._-]*)$/.exec(path)?.[1];
  const file = name && join(home.pageDir, name);
  const size = file && statSync(file, { throwIfNoEntry: false });
  if (!file || !size || !size.isFile()) throw new Refused(404);
  if (path === '/' && !findVisit(home.db, req) && !startVisit(home.db, req, res)) throw new Refused(429);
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

async function bodyOf(req: IncomingMessage, most = 10_000): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > most) throw new Refused(413);
    parts.push(part);
  }
  try {
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new Refused(400);
}

async function answer(home: Home, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://home');
  const isPage = req.method === 'GET' && !url.pathname.startsWith('/api/');
  if (isPage) return sendPage(home, req, res, url.pathname);

  const visit = findVisit(home.db, req);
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
