import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from '../config.ts';
import { FAMILY, inOneGo, type Db } from './db.ts';

export type Visit = { id: string };

const COOKIE = 'visit';
const HOUR = 3_600_000;
const newVisits = new Map<string, number[]>();

function cookieOf(req: IncomingMessage): string | null {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(req.headers.cookie ?? '');
  return m ? m[1] : null;
}

// Fly adds the caller's address itself, last in the line. Anything before it could be anything.
export function addressOf(req: IncomingMessage): string {
  const listed = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return listed.at(-1) ?? req.socket.remoteAddress ?? 'unknown';
}

export function findVisit(db: Db, req: IncomingMessage, now = Date.now()): Visit | null {
  const id = cookieOf(req);
  if (!id) return null;
  const row = db.prepare("SELECT id FROM archives WHERE id = ? AND kind = 'visit' AND expires > ?").get(id, now) as Visit | undefined;
  if (!row) return null;
  db.prepare('UPDATE archives SET expires = ? WHERE id = ?').run(now + config.visit_kept_minutes * 60_000, id);
  return { id: row.id };
}

// Gives back null when this address has started too many visits in the last hour.
export function startVisit(db: Db, req: IncomingMessage, res: ServerResponse, now = Date.now()): Visit | null {
  const address = addressOf(req);
  const recent = (newVisits.get(address) ?? []).filter((t) => t > now - HOUR);
  if (recent.length >= config.visits_per_address_per_hour) return null;
  newVisits.set(address, [...recent, now]);
  if (newVisits.size > 5000) for (const [a, times] of newVisits) if (times.every((t) => t <= now - HOUR)) newVisits.delete(a);

  const id = randomBytes(32).toString('base64url');
  db.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', ?, ?)").run(id, now, now + config.visit_kept_minutes * 60_000);
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('set-cookie', `${COOKIE}=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${24 * 3600}${secure}`);
  return { id };
}

export function forgetCookie(res: ServerResponse) {
  res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

export const papersFolder = (dataDir: string, archiveId: string) => join(dataDir, 'papers', archiveId);

// Rows go first, all at once, then the files. Everything a visit owns hangs off its one archive row.
export function deleteVisit(db: Db, dataDir: string, id: string) {
  if (id === FAMILY || !/^[A-Za-z0-9_-]{43}$/.test(id)) throw new Error('not a visit');
  inOneGo(db, () => db.prepare("DELETE FROM archives WHERE id = ? AND kind = 'visit'").run(id));
  // The search index keeps old words until it is tidied, and so does the write-ahead file.
  db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES ('optimize'); PRAGMA wal_checkpoint(TRUNCATE);");
  rmSync(papersFolder(dataDir, id), { recursive: true, force: true });
}

export function clearOldVisits(db: Db, dataDir: string, now = Date.now()): number {
  const old = db.prepare("SELECT id FROM archives WHERE kind = 'visit' AND expires <= ?").all(now) as Visit[];
  for (const { id } of old) deleteVisit(db, dataDir, id);
  return old.length;
}
