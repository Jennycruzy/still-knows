import { createHash } from 'node:crypto';
import { config } from '../config.ts';
import { MeaningAway, meaningAt, type Meaning, type Near, type Place } from '../connectors/pinecone.ts';
import { FAMILY, type Db } from './db.ts';
import { openPaper, searchPapers, textOf, type Hit, type PaperRow, type Scope } from './search.ts';

// Finds a paper by what it means, for letters that do not use his words. It only points: every paper it names is looked up again here.

export const meaningFromStart = (env: NodeJS.ProcessEnv): Meaning | null => (env.MEANING_URL ? meaningAt(env.MEANING_URL, env.MEANING_INDEX || 'still-knows') : null);

export { MeaningAway };

// A visit's own name is what lets a browser in, so it never leaves this machine.
export const spaceOf = (visit_id: string) => (visit_id === FAMILY ? FAMILY : `visit-${createHash('sha256').update(visit_id).digest('hex').slice(0, 32)}`);

// Letters that ask for money are kept apart from his papers, so a demand can never turn up as proof.
const lettersOf = (visit_id: string) => `${spaceOf(visit_id)}-letters`;

function piecesOf(db: Db, paper: PaperRow): (Place & { text: string })[] {
  const out: (Place & { text: string })[] = [];
  for (const c of db.prepare('SELECT page, char_start, char_end, text FROM chunks WHERE paper_id = ? ORDER BY page, char_start').all(paper.id) as (Omit<Place, 'sha256'> & { text: string })[]) {
    const last = out.at(-1);
    if (last && last.page === c.page && last.text.length + c.text.length < config.meaning_piece_chars) {
      last.text += `\n${c.text}`;
      last.char_end = c.char_end;
    } else out.push({ sha256: paper.sha256, page: c.page, char_start: c.char_start, char_end: c.char_end, text: c.text });
  }
  return out;
}

// Demands and our own replies are claims, so they never go in.
const NEW = `SELECT p.* FROM papers p WHERE p.state = 'done' AND p.role IN ('paper','company_message') AND p.visit_id = ifnull(?, p.visit_id) AND NOT EXISTS (SELECT 1 FROM placed WHERE paper_id = p.id) ORDER BY p.id LIMIT ?`;

export async function placeNew(db: Db, meaning: Meaning, visit: string | null = null): Promise<number> {
  let count = 0;
  for (;;) {
    const papers = db.prepare(NEW).all(visit, config.meaning_pieces_at_once) as PaperRow[];
    if (!papers.length) return count;
    const spaces = new Map<string, PaperRow[]>();
    for (const p of papers) spaces.set(p.visit_id, [...(spaces.get(p.visit_id) ?? []), p]);
    for (const [visit, some] of spaces) {
      await meaning.put(spaceOf(visit), some.flatMap((p) => piecesOf(db, p)));
      for (const p of some) db.prepare('INSERT INTO placed(paper_id, at) SELECT id, ? FROM papers WHERE id = ? ON CONFLICT DO NOTHING').run(Date.now(), p.id);
      count += some.length;
    }
  }
}

const LETTERS = `SELECT p.* FROM papers p WHERE p.state = 'done' AND EXISTS (SELECT 1 FROM letters l WHERE l.paper_id = p.id) AND NOT EXISTS (SELECT 1 FROM placed WHERE paper_id = p.id) ORDER BY p.id LIMIT ?`;

async function placeLetter(db: Db, meaning: Meaning, p: PaperRow) {
  const text = textOf(db, p.id);
  if (text) await meaning.put(lettersOf(p.visit_id), [{ sha256: p.sha256, page: 1, char_start: 0, char_end: text.length, text }]);
  db.prepare('INSERT INTO placed(paper_id, at) SELECT id, ? FROM papers WHERE id = ? ON CONFLICT DO NOTHING').run(Date.now(), p.id);
}

export async function placeLetters(db: Db, meaning: Meaning) {
  for (const p of db.prepare(LETTERS).all(config.meaning_pieces_at_once) as PaperRow[]) await placeLetter(db, meaning, p);
}

// Which earlier letters read like this one, whatever name is on them. It is only ever a question for her.
export async function likenLetter(db: Db, meaning: Meaning, case_id: number, paper_id: number): Promise<void> {
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paper_id) as PaperRow;
  const caseOf = db.prepare('SELECT l.case_id FROM letters l JOIN papers p ON p.id = l.paper_id WHERE p.visit_id = ? AND p.archive_id = ? AND p.sha256 = ? AND l.case_id < ? ORDER BY l.id DESC');
  const [near] = await meaning.near(lettersOf(paper.visit_id), [textOf(db, paper_id)], 'passage');
  for (const n of near.filter((x) => x.score >= config.meaning_letters_alike)) {
    const other = caseOf.get(paper.visit_id, paper.archive_id, n.sha256, case_id) as { case_id: number } | undefined;
    if (other) db.prepare('INSERT OR REPLACE INTO alike(case_id, other_id, score) SELECT id, ?, ? FROM cases WHERE id = ?').run(other.case_id, n.score, case_id);
  }
  await placeLetter(db, meaning, paper);
}

// Asks what is there rather than trusting a list, so nothing of a visit is left behind even if we were asleep when it ended.
export async function clearSpaces(db: Db, meaning: Meaning): Promise<number> {
  const live = new Set((db.prepare('SELECT id FROM archives').all() as { id: string }[]).flatMap((a) => [spaceOf(a.id), lettersOf(a.id)]));
  const old = (await meaning.spaces()).filter((s) => s.startsWith('visit-') && !live.has(s));
  for (const s of old) await meaning.empty(s);
  return old.length;
}

// The same for visits that are known by name, when others that are none of our business are kept there too.
export async function clearSpacesOf(meaning: Meaning, visits: string[]): Promise<void> {
  const theirs = new Set(visits.flatMap((v) => [spaceOf(v), lettersOf(v)]));
  for (const s of (await meaning.spaces()).filter((s) => theirs.has(s))) await meaning.empty(s);
}

function hitAt(db: Db, scope: Scope, visit: string, near: Near): Hit | null {
  const paper = db.prepare('SELECT * FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ?').get(scope.archive_id, visit, near.sha256) as PaperRow | undefined;
  const parts = paper && openPaper(db, scope, paper.id, { page: near.page })?.filter((p) => p.pointer.char_start! >= near.char_start && p.pointer.char_end! <= near.char_end);
  if (!paper || !parts?.length) return null;
  const [first, last] = [parts[0].pointer, parts.at(-1)!.pointer];
  const { box: _, ...from } = first;
  return {
    paper_id: paper.id, name: paper.name, doc_date: paper.doc_date, snippet: parts.map((p) => p.text).join('\n'),
    pointer: { ...from, char_end: last.char_end, ...(last.ms_end === undefined ? {} : { ms_end: last.ms_end }) },
  };
}

// A paper that several searches agree on comes first.
export function together(lists: Hit[][]): Hit[] {
  const scores = new Map<number, { hit: Hit; score: number }>();
  for (const list of lists) list.forEach((hit, i) => {
    const had = scores.get(hit.paper_id);
    scores.set(hit.paper_id, { hit: had?.hit ?? hit, score: (had?.score ?? 0) + 1 / (20 + i) });
  });
  return [...scores.values()].sort((a, b) => b.score - a.score).slice(0, config.search_hits_max).map((s) => s.hit);
}

export async function searchMeaning(db: Db, scope: Scope, meaning: Meaning, text: string): Promise<Hit[]> {
  const visits = [...new Set([scope.archive_id, scope.visit_id])];
  const found = await Promise.all(visits.map(async (visit) => (await meaning.near(spaceOf(visit), [text]))[0].map((near) => ({ near, visit }))));
  const best = new Map<number, Hit>();
  for (const { near, visit } of found.flat().sort((a, b) => b.near.score - a.near.score)) {
    const hit = hitAt(db, scope, visit, near);
    if (hit && !best.has(hit.paper_id)) best.set(hit.paper_id, hit);
  }
  return [...best.values()].slice(0, config.search_hits_max);
}

// By his words and by what they mean, at once. If the meaning search is away, his words are still searched.
export async function searchBoth(db: Db, scope: Scope, meaning: Meaning | null, words: string, whole = words): Promise<{ hits: Hit[]; meaning_used: boolean; why_not?: string }> {
  const ours = searchPapers(db, scope, { words });
  if (!meaning || !words.trim()) return { hits: ours, meaning_used: false };
  try {
    return { hits: together([ours, await searchMeaning(db, scope, meaning, whole)]), meaning_used: true };
  } catch (e) {
    return { hits: ours, meaning_used: false, why_not: e instanceof MeaningAway ? e.message : 'its answer made no sense' };
  }
}
