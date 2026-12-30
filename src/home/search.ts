import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import { holds, moneyIn, nameWords, squash } from './facts.ts';

export type Pointer = { paper_id: number; page?: number; char_start?: number; char_end?: number; box?: number[]; ms_start?: number; ms_end?: number };
export type PaperRow = { id: number; archive_id: string; visit_id: string; sha256: string; folder: string; name: string; state: string; how: string | null; doc_date: string | null; role: string; pages: number; added: number };
export type Hit = { paper_id: number; name: string; doc_date: string | null; snippet: string; pointer: Pointer };

// Where one case may look: its archive, plus what the company has written to this same visit. Our sample papers and her own
// can lie in one visit, so a case there names the one old paper it is about, or the one it leaves alone.
export type Scope = { archive_id: string; visit_id: string; only?: string; leave?: string };

// Demands and our own replies are claims, so they are never searched and can never be proof.
export const inScope = `p.archive_id = :archive AND (p.visit_id = :archive OR p.visit_id = :visit) AND p.role IN ('paper','company_message')`;
const whose = `(p.role != 'paper' OR ((:only IS NULL OR p.sha256 = :only) AND (:leave IS NULL OR p.sha256 != :leave)))`;
const named = ({ archive_id, visit_id, only, leave }: Scope) => ({ archive: archive_id, visit: visit_id, only: only ?? null, leave: leave ?? null });

const pointerOf = (c: Record<string, any>): Pointer => ({
  paper_id: c.paper_id, page: c.page, char_start: c.char_start, char_end: c.char_end,
  ...(c.box ? { box: JSON.parse(c.box) } : {}),
  ...(c.ms_start === null || c.ms_start === undefined ? {} : { ms_start: c.ms_start, ms_end: c.ms_end }),
});

export type Ask = { words: string; year_from?: number; year_to?: number; kind?: string };

export function searchPapers(db: DatabaseSync, scope: Scope, { words, year_from, year_to, kind }: Ask): Hit[] {
  // Each word is quoted, so nothing typed here can be read as a search command. "PF-20417" stays together.
  const terms = [...new Set(words.match(/[\p{L}\p{N}]+(?:[-'’./][\p{L}\p{N}]+)*/gu) ?? [])].slice(0, config.search_words_max);
  if (!terms.length) return [];
  const rows = db.prepare(`
    SELECT c.*, p.name, p.doc_date, bm25(chunks_fts) AS score
    FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN papers p ON p.id = c.paper_id
    WHERE chunks_fts MATCH :terms AND ${inScope} AND ${whose} AND p.state = 'done'
      AND (:kind IS NULL OR p.how = :kind)
      AND (:from IS NULL OR p.doc_date >= :from) AND (:to IS NULL OR p.doc_date <= :to)
    ORDER BY score, p.id LIMIT 200`).all({
    ...named(scope),
    terms: terms.map((t) => `"${t}"`).join(' OR '),
    kind: kind ?? null,
    from: year_from ? `${year_from}-01-01` : null,
    to: year_to ? `${year_to}-12-31` : null,
  }) as Record<string, any>[];
  const best = new Map<number, Hit>();
  for (const row of rows) {
    if (best.has(row.paper_id)) continue;
    best.set(row.paper_id, { paper_id: row.paper_id, name: row.name, doc_date: row.doc_date, snippet: row.text, pointer: pointerOf(row) });
    if (best.size === config.search_hits_max) break;
  }
  return [...best.values()];
}

export function paperInScope(db: DatabaseSync, scope: Scope, id: number): PaperRow | undefined {
  return db.prepare(`SELECT p.* FROM papers p WHERE p.id = :id AND ${inScope} AND ${whose}`).get({ ...named(scope), id }) as PaperRow | undefined;
}

export type Part = { text: string; pointer: Pointer };

export function openPaper(db: DatabaseSync, scope: Scope, id: number, where: { page?: number; ms_start?: number; ms_end?: number } = {}): Part[] | null {
  const paper = paperInScope(db, scope, id);
  if (!paper || paper.state !== 'done') return null;
  const rows = db.prepare(`SELECT * FROM chunks WHERE paper_id = :id
    AND (:page IS NULL OR page = :page) AND (:from IS NULL OR ms_end >= :from) AND (:to IS NULL OR ms_start <= :to)
    ORDER BY id`).all({ id, page: where.page ?? null, from: where.ms_start ?? null, to: where.ms_end ?? null }) as Record<string, any>[];
  return rows.map((row) => ({ text: row.text, pointer: pointerOf(row) }));
}

// Puts a page back together with every letter in the place its pointers name.
export function pagesOf(db: DatabaseSync, id: number): Map<number, string> {
  const pages = new Map<number, string>();
  for (const c of db.prepare('SELECT page, char_start, text FROM chunks WHERE paper_id = ? ORDER BY page, char_start, id').all(id) as { page: number | null; char_start: number | null; text: string }[]) {
    const page = c.page ?? 0;
    const so_far = pages.get(page) ?? '';
    pages.set(page, so_far.padEnd(c.char_start ?? (so_far ? so_far.length + 1 : 0), '\n') + c.text);
  }
  return pages;
}

export const textOf = (db: DatabaseSync, id: number) => [...pagesOf(db, id).values()].join('\n');

export type Whole = PaperRow & { text: string };

export function allPapers(db: DatabaseSync, scope: Scope): Whole[] {
  const rows = db.prepare(`SELECT p.* FROM papers p WHERE ${inScope} AND ${whose} AND p.state = 'done' ORDER BY p.id`).all(named(scope)) as PaperRow[];
  return rows.map((row) => ({ ...row, text: textOf(db, row.id) }));
}

// Every paper that could bear on this company or account. The agent has no say in this.
export function papersThatMatter(papers: Whole[], letter: { creditor: string | null; account: string | null; cents: number | null }): { always: Whole[]; perhaps: Whole[] } {
  const words = nameWords(letter.creditor ?? '');
  const seen = papers.map((paper) => {
    const has = new Set(paper.text.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? []);
    return { paper, words: words.filter((w) => has.has(w)) };
  });
  const rarity = new Map(words.map((w) => [w, seen.filter((s) => s.words.includes(w)).length]));
  const always: Whole[] = [];
  const rest: { paper: Whole; rarest: number }[] = [];
  for (const { paper, words: found } of seen) {
    const sameAccount = holds(paper.text, letter.account);
    const wholeName = squash(letter.creditor ?? '').length > 2 && holds(paper.text, letter.creditor);
    const amountToo = found.length > 0 && letter.cents !== null && moneyIn(paper.text).includes(letter.cents);
    if (sameAccount || wholeName || amountToo) always.push(paper);
    else if (found.length) rest.push({ paper, rarest: Math.min(...found.map((w) => rarity.get(w)!)) });
  }
  rest.sort((a, b) => a.rarest - b.rarest || (b.paper.doc_date ?? '').localeCompare(a.paper.doc_date ?? ''));
  return { always, perhaps: rest.map((r) => r.paper) };
}
