import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { everyday } from '../fixtures/everyday.ts';
import { PAPERS, type Format } from '../fixtures/family.ts';
import { FAMILY, inOneGo, openDb, type Db } from '../src/home/db.ts';
import { writtenOn } from '../src/home/facts.ts';
import { chunksOf, layOut } from '../src/reader/pages.ts';

// Puts papers on the shelf straight from their words, so these tests need no converters.

const HOW: Record<Format, string> = { doc: 'converted', xls: 'converted', wps: 'converted', txt: 'text', eml: 'text', pdf: 'text', jpg: 'ocr', tif: 'ocr' };

export type Shelved = { name: string; text: string; how?: string; role?: string; state?: string; archive?: string; visit?: string; date?: string | null; added?: number };

export const freshDb = (): Db => openDb(mkdtempSync(join(tmpdir(), 'shelf-')));

export function shelve(db: Db, p: Shelved): number {
  const { archive = FAMILY, visit = archive, how = 'text', role = 'paper', state = 'done' } = p;
  const pages = layOut(p.text).map((s) => s.page);
  const sha = createHash('sha256').update(`${p.name}\n${p.text}`).digest('hex');
  const id = Number(db.prepare('INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, how, doc_date, role, pages, added) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(archive, visit, sha, p.name, p.text.length, state, state === 'done' ? how : null, p.date === undefined ? writtenOn(p.text) : p.date, role, pages.length, p.added ?? 1).lastInsertRowid);
  if (state === 'done') {
    const put = db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, box, text) VALUES (?,?,?,?,?,?)');
    for (const c of chunksOf(pages)) put.run(id, c.page, c.char_start, c.char_end, c.box && JSON.stringify(c.box), c.text);
  }
  return id;
}

export function shelveWalter(db: Db): Map<string, number> {
  const ids = new Map<string, number>();
  inOneGo(db, () => {
    for (const p of [...PAPERS, ...everyday()]) {
      const head = p.mail ? [`From: ${p.mail.from}`, `To: ${p.mail.to}`, `Subject: ${p.mail.subject}`, ''] : [];
      const body = p.text.map((line) => (line.startsWith('| ') ? line.split('|').map((c) => c.trim()).filter(Boolean).join(' ') : line));
      ids.set(p.name, shelve(db, { name: p.name, text: [...head, ...body].join('\n'), how: HOW[p.as], state: p.locked ? 'locked' : 'done', date: p.date }));
    }
  });
  return ids;
}

export function visitArchive(db: Db, id = 'v'.repeat(43)): string {
  db.prepare("INSERT OR IGNORE INTO archives(id, kind, created, expires) VALUES (?, 'visit', 1, 9e12)").run(id);
  return id;
}
