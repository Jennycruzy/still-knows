import { config } from '../config.ts';

// A page is its text plus where each line sits on the picture. Boxes are parts of the page, 0 to 1: left, top, right, bottom.

export type Box = [number, number, number, number];
export type Line = { start: number; end: number; box: Box | null };
export type PageText = { page: number; text: string; lines: Line[] };
export type Chunk = { page: number; char_start: number; char_end: number; box: Box | null; text: string };

type Word = { block: string; line: number; left: number; top: number; right: number; bottom: number; text: string };

// Both the PDF tool and the picture reader can print this same table of words.
export function pagesFromTable(tsv: string, how: { rows: boolean; minSure: number }): PageText[] {
  const pages: PageText[] = [];
  let words: Word[] = [];
  let size = { width: 1, height: 1, page: 0 };
  let lineNumber = 0;
  let before: Word | undefined;
  const finish = () => {
    if (size.page) pages.push(buildPage(size.page, words, size, how.rows, how.minSure > 0));
    words = [];
  };
  for (const row of tsv.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c.length < 12) continue;
    const [level, page, , , , , left, top, width, height, sure] = c.map(Number);
    if (level === 1) {
      finish();
      size = { width, height, page };
      continue;
    }
    if (level === 4) lineNumber++;
    const text = c.slice(11).join(' ').trim();
    if (level !== 5 || !text) continue;
    // The two tools number blocks in a different order, so both numbers together name one block.
    const word = { block: `${c[2]}.${c[3]}`, line: lineNumber, left, top, right: left + width, bottom: top + height, text };
    const last = before?.line === lineNumber ? before : undefined;
    before = word;
    // The picture reader is never sure of an email address, because it is not a word, and likes to split it at the @.
    if (how.minSure > 0 && last && /^@[\w-]+(\.[\w-]+)+$/.test(text) && /^[\w.+-]+$/.test(last.text) && left - last.right < height) {
      if (words.at(-1) === last) words.pop();
      Object.assign(word, { left: last.left, top: Math.min(last.top, top), text: last.text + text });
    }
    if (sure < how.minSure && !/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(word.text)) continue;
    words.push(word);
  }
  finish();
  return pages;
}

// How many letters and figures a reading is sure of. It tells which of two readings of one photo saw more.
export function sureLetters(tsv: string): number {
  return tsv.split('\n').slice(1).map((row) => row.split('\t')).filter((c) => c[0] === '5' && Number(c[10]) >= 80).reduce((n, c) => n + (c[11].match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);
}

// The level reading keeps its lines whole, so it is the one to take unless it sees clearly less.
export const levelWins = (level: string, slanted: string) => sureLetters(level) * 1.03 >= sureLetters(slanted);

// How many degrees the lines of a photographed page lean. Longer lines count for more.
export function leanOf(tsv: string): number {
  const lines = new Map<string, { x: number; y: number; height: number }[]>();
  for (const row of tsv.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c[0] !== '5' || Number(c[10]) < 40) continue;
    const [left, top, width, height] = c.slice(6, 10).map(Number);
    const line = c.slice(1, 5).join('.');
    lines.set(line, [...(lines.get(line) ?? []), { x: left + width / 2, y: top + height / 2, height }]);
  }
  const leans = [...lines.values()].flatMap((words) => {
    const [a, b] = [words[0], words.at(-1)!];
    // In a short line of big words, one letter that hangs low looks like a slant.
    return b.x - a.x > 8 * Math.max(a.height, b.height) ? [{ long: b.x - a.x, lean: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI }] : [];
  });
  leans.sort((a, b) => a.lean - b.lean);
  let half = leans.reduce((n, l) => n + l.long, 0) / 2;
  return leans.find((l) => (half -= l.long) <= 0)?.lean ?? 0;
}

// The picture reader takes a slanted line for two and may read its end first. Pieces that touch end to end are one line again.
function joinPieces(groups: Word[][]) {
  const follows = (a: Word, b: Word) => {
    const tall = Math.max(a.bottom - a.top, b.bottom - b.top);
    const gap = b.left - a.right;
    return gap > -tall / 2 && gap < tall * 1.5 && Math.abs(a.top + a.bottom - b.top - b.bottom) < tall;
  };
  for (let i = 0; i < groups.length; i++) {
    const next = groups.findIndex((g, j) => j !== i && follows(groups[i].at(-1)!, g[0]));
    if (next < 0) continue;
    groups[Math.min(i, next)] = [...groups[i], ...groups[next]];
    groups.splice(Math.max(i, next), 1);
    i--;
  }
}

function buildPage(page: number, words: Word[], size: { width: number; height: number }, rows: boolean, mend: boolean): PageText {
  const groups: Word[][] = [];
  if (rows) {
    for (const w of [...words].sort((a, b) => a.top - b.top)) {
      const row = groups.at(-1);
      if (row && w.top < (row[0].top + row[0].bottom) / 2) row.push(w);
      else groups.push([w]);
    }
    for (const row of groups) row.sort((a, b) => a.left - b.left);
  } else {
    for (const w of words) {
      const last = groups.at(-1);
      if (last && last[0].line === w.line) last.push(w);
      else groups.push([w]);
    }
    if (mend) joinPieces(groups);
  }
  let text = '';
  const lines: Line[] = [];
  groups.forEach((group, i) => {
    if (i) text += !rows && groups[i - 1][0].block !== group[0].block ? '\n\n' : '\n';
    const start = text.length;
    text += group.map((w) => w.text).join(' ');
    const round = (n: number) => Math.min(1, Math.max(0, Math.round(n * 10000) / 10000));
    lines.push({
      start,
      end: text.length,
      box: [
        round(Math.min(...group.map((w) => w.left)) / size.width),
        round(Math.min(...group.map((w) => w.top)) / size.height),
        round(Math.max(...group.map((w) => w.right)) / size.width),
        round(Math.max(...group.map((w) => w.bottom)) / size.height),
      ],
    });
  });
  return { page, text, lines };
}

// Plain text has no pages of its own, so we lay it out on typed sheets.
export const SHEET = { width: 1240, height: 1754, left: 110, top: 120, step: 30, size: 22, columns: 76, rows: 50 };

export function layOut(text: string): { page: PageText; drawn: string[] }[] {
  const sheets: { page: PageText; drawn: string[] }[] = [];
  let sheet: { page: PageText; drawn: string[] } | undefined;
  for (const line of text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n').replace(/\t/g, '    ').split('\n')) {
    const pieces = wrap(line);
    if (!sheet || sheet.drawn.length + Math.min(pieces.length, SHEET.rows) > SHEET.rows) {
      sheet = { page: { page: sheets.length + 1, text: '', lines: [] }, drawn: [] };
      sheets.push(sheet);
    } else sheet.page.text += '\n';
    const from = sheet.drawn.length;
    const start = sheet.page.text.length;
    sheet.page.text += line;
    sheet.drawn.push(...pieces.slice(0, SHEET.rows));
    if (line.trim()) {
      const y = (row: number) => Math.min(1, (SHEET.top + (row - 0.8) * SHEET.step) / SHEET.height);
      const longest = Math.max(...pieces.map((p) => p.length));
      const right = Math.min(1, (SHEET.left + longest * SHEET.size * 0.6) / SHEET.width);
      sheet.page.lines.push({ start, end: start + line.length, box: [SHEET.left / SHEET.width, y(from), right, y(sheet.drawn.length)].map((n) => Math.round(n * 10000) / 10000) as Box });
    }
  }
  return sheets;
}

function wrap(line: string): string[] {
  const out: string[] = [];
  let rest = line;
  while (rest.length > SHEET.columns) {
    const space = rest.lastIndexOf(' ', SHEET.columns);
    const cut = space > 0 ? space : SHEET.columns;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  return [...out, rest];
}

export function chunksOf(pages: PageText[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const { page, text, lines } of pages) {
    let open: Line[] = [];
    const close = () => {
      if (!open.length) return;
      const [start, end] = [open[0].start, open.at(-1)!.end];
      const boxes = open.flatMap((l) => (l.box ? [l.box] : []));
      const box: Box | null = boxes.length
        ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))]
        : null;
      chunks.push({ page, char_start: start, char_end: end, box, text: text.slice(start, end) });
      open = [];
    };
    for (const line of lines) {
      const newBlock = open.length && text.slice(open.at(-1)!.end, line.start).includes('\n\n');
      if (open.length && (line.end - open[0].start > config.chunk_chars || (newBlock && line.start - open[0].start > config.chunk_chars / 2))) close();
      open.push(line);
    }
    close();
  }
  return chunks;
}
