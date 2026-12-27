import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { getCase, listCases, seeCase, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, type Db } from './db.ts';
import { deleteVisit, findVisit, forgetCookie, startVisit, type Visit } from './visits.ts';

export type Home = { db: Db; dataDir: string; pageDir: string };

type Call = { home: Home; visit: Visit; req: IncomingMessage; res: ServerResponse; url: URL; id: number };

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
  json(res, 200, { ...caseCard(row), mine: row.visit_id === visit.id });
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
  deleteVisit(home.db, home.dataDir, visit.id);
  forgetCookie(res);
  json(res, 200, 'deleted');
}

const ROUTES: [method: string, path: RegExp, run: (call: Call) => void | Promise<void>][] = [
  ['GET', /^\/api\/cases$/, pile],
  ['GET', /^\/api\/cases\/(\d{1,12})$/, oneCase],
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

async function answer(home: Home, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://home');
  const isPage = req.method === 'GET' && !url.pathname.startsWith('/api/');
  if (isPage) return sendPage(home, req, res, url.pathname);

  const visit = findVisit(home.db, req);
  if (!visit) throw new Refused(404, 'no visit');
  if (req.method !== 'GET' && !fromOurPage(req)) throw new Refused(400, 'wrong origin');
  for (const [method, path, run] of ROUTES) {
    const m = method === req.method && path.exec(url.pathname);
    if (m) return run({ home, visit, req, res, url, id: Number(m[1]) });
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
      json(res, code, { error: code === 503 ? 'resting' : 'refused' });
    });
  });
}

export function ownCase(call: Call): CaseRow {
  const row = getCase(call.home.db, call.id, call.visit.id);
  if (!row) throw new Refused(404);
  return row;
}
