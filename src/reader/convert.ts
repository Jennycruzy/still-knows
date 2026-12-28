import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../config.ts';
import { kindOf } from './kind.ts';
import { chunksOf, layOut, leanOf, pagesFromTable, SHEET, sureLetters, type Chunk, type PageText } from './pages.ts';
import { htmlToText, looksWritten, mailToText, readableStrings, wordCount } from './words.ts';

export type OpenedPage = PageText & { png: string | null };
export type Opened =
  | { how: 'text' | 'converted' | 'ocr' | 'salvaged'; pages: OpenedPage[]; chunks: Chunk[]; more_pages: number }
  | { how: 'sound'; seconds: number; sound: string }
  | { how: 'locked' }
  | { how: 'unopened'; why: string };

export class OutOfTime extends Error {}
class ToolFailed extends Error {}

type Job = { dir: string; pageCap: number; soundSeconds: number; deadline: number };

// Every outside tool runs on its own, with a clock, a memory limit and a size limit on what it writes.
function tool(job: Job, cmd: string, args: string[], seconds = 60): Promise<{ out: string; err: string }> {
  const left = job.deadline - Date.now();
  if (left <= 0) throw new OutOfTime();
  return new Promise((resolve, reject) => {
    const child = spawn('prlimit', ['--fsize=300000000', '--as=6000000000', '--core=0', cmd, ...args], {
      cwd: job.dir,
      detached: true,
      env: { PATH: process.env.PATH, HOME: job.dir, TMPDIR: job.dir, LANG: 'C.UTF-8', OMP_THREAD_LIMIT: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    let size = 0;
    let err = '';
    let late = false;
    const stop = () => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // already gone
      }
    };
    const timer = setTimeout(() => ((late = true), stop()), Math.min(left, seconds * 1000));
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > 50_000_000) stop();
      else out.push(d);
    });
    child.stderr.on('data', (d) => (err = (err + d).slice(0, 4000)));
    child.on('error', (e) => (clearTimeout(timer), reject(new ToolFailed(e.message))));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (late && Date.now() >= job.deadline) return reject(new OutOfTime());
      if (code !== 0) return reject(new ToolFailed(`${cmd}: ${err || code}`));
      resolve({ out: Buffer.concat(out).toString('utf8'), err });
    });
  });
}

const hasWords = (text: string) => wordCount(text) >= 1 || /\d{2,}/.test(text);
const IMAGE_LIMITS = ['-limit', 'memory', '1GiB', '-limit', 'map', '1GiB', '-limit', 'disk', '1GiB', '-limit', 'area', '150MP', '-limit', 'width', '20KP', '-limit', 'height', '20KP', '-limit', 'time', '40'];

async function pictures(job: Job, start: string): Promise<string[]> {
  const page = (name: string) => Number(/(\d+)\.png$/.exec(name)?.[1]);
  return (await readdir(job.dir)).filter((n) => n.startsWith(start) && n.endsWith('.png')).sort((a, b) => page(a) - page(b)).map((n) => join(job.dir, n));
}

async function finish(how: 'text' | 'converted' | 'ocr' | 'salvaged', pages: PageText[], pngs: Map<number, string>, more = 0): Promise<Opened> {
  if (!pages.some((p) => hasWords(p.text))) return { how: 'unopened', why: 'no words in it' };
  if (pages.reduce((n, p) => n + p.text.length, 0) > config.reader_text_max_chars) return { how: 'unopened', why: 'too much text' };
  const withPictures = await Promise.all(pages.map(async (p) => ({ ...p, png: pngs.has(p.page) ? (await readFile(pngs.get(p.page)!)).toString('base64') : null })));
  return { how, pages: withPictures, chunks: chunksOf(pages), more_pages: more };
}

const wordsIn = async (job: Job, png: string) => (await tool(job, 'tesseract', [png, '-', '--psm', '3', '-l', 'eng', 'tsv'])).out;
const readingOf = (tsv: string): PageText => pagesFromTable(tsv, { rows: false, minSure: 20 })[0] ?? { page: 1, text: '', lines: [] };

// A photo is read twice: as it is, and with every spot set against the paper around it, so that a shadow over the words goes away.
// The second reading is taken only when it sees clearly more.
async function readPhoto(job: Job, png: string, spare: string): Promise<string> {
  const gray = [...IMAGE_LIMITS, `png:${png}`, '-colorspace', 'gray', '-resize', '2600x2600'];
  const even = ['(', '+clone', '-resize', '10%', '-statistic', 'Maximum', '5x5', '-blur', '0x3', '-resize', '1000%!', ')', '-compose', 'DivideDst', '-composite'];
  const [plain, evened] = await Promise.all([['plain', []], ['even', even]].map(async ([name, more]) => {
    const path = `${spare}-${name}.png`;
    await tool(job, 'magick', [...gray, ...more, path]);
    return wordsIn(job, path);
  }));
  return sureLetters(evened) > sureLetters(plain) * 1.03 ? evened : plain;
}

async function openPdf(job: Job, file: string, how: 'text' | 'converted', rows = false): Promise<Opened> {
  let table: string;
  try {
    table = (await tool(job, 'pdftotext', ['-tsv', file, '-'])).out;
  } catch (e) {
    if (e instanceof ToolFailed && /password/i.test(e.message)) return { how: 'locked' };
    throw e;
  }
  const pages = pagesFromTable(table, { rows, minSure: -1 });
  await tool(job, 'pdftoppm', ['-png', '-l', String(job.pageCap), '-scale-to', '1754', file, join(job.dir, 'page')]);
  const pngs = new Map((await pictures(job, 'page')).map((path, i) => [i + 1, path]));
  let read = 0;
  for (const [i, page] of pages.entries()) {
    if (hasWords(page.text) || page.page > job.pageCap) continue;
    await tool(job, 'pdftoppm', ['-png', '-gray', '-f', String(page.page), '-singlefile', '-scale-to', '3300', file, join(job.dir, `ocr${page.page}`)]);
    pages[i] = { ...readingOf(await wordsIn(job, join(job.dir, `ocr${page.page}.png`))), page: page.page };
    if (hasWords(pages[i].text)) read++;
  }
  const written = pages.filter((p) => hasWords(p.text)).length;
  return finish(read && read === written ? 'ocr' : how, pages, pngs, Math.max(0, pages.length - job.pageCap));
}

async function openImage(job: Job, file: string, format: string): Promise<Opened> {
  await tool(job, 'magick', [...IMAGE_LIMITS, `${format}:${file}[0-${job.pageCap - 1}]`, '-auto-orient', '-background', 'white', '-alpha', 'remove', '-colorspace', 'sRGB', '-resize', '2600x2600>', '-strip', join(job.dir, 'photo-%03d.png')]);
  const pages: PageText[] = [];
  const pngs = new Map<number, string>();
  for (const [i, png] of (await pictures(job, 'photo')).entries()) {
    const spare = join(job.dir, `clean${i}`);
    let seen = await readPhoto(job, png, spare);
    let shown = png;
    // A photo taken at a slant breaks its lines in pieces, so it is turned level and read again.
    const lean = leanOf(seen);
    if (Math.abs(lean) >= 1 && Math.abs(lean) < 20) {
      const level = `${spare}-level.png`;
      await tool(job, 'magick', [...IMAGE_LIMITS, `png:${png}`, '-background', 'white', '-rotate', String(-lean), '+repage', level]);
      const again = await readPhoto(job, level, spare);
      if (sureLetters(again) > sureLetters(seen)) [seen, shown] = [again, level];
    }
    pages.push({ ...readingOf(seen), page: i + 1 });
    pngs.set(i + 1, shown);
  }
  return finish('ocr', pages, pngs);
}

async function openText(job: Job, text: string, how: 'text' | 'salvaged'): Promise<Opened> {
  if (text.length > config.reader_text_max_chars) return { how: 'unopened', why: 'too much text' };
  const sheets = layOut(text);
  const pngs = new Map<number, string>();
  for (const { page, drawn } of sheets.slice(0, job.pageCap)) {
    const path = join(job.dir, `sheet${page.page}.png`);
    const lines = drawn.flatMap((line, row) => (line.trim() ? ['-annotate', `+${SHEET.left}+${SHEET.top + row * SHEET.step}`, line.replace(/[\\%]/g, (c) => c + c).replace(/^@/, '\\@')] : []));
    await tool(job, 'magick', ['-size', `${SHEET.width}x${SHEET.height}`, 'xc:white', '-font', 'Liberation-Mono', '-pointsize', String(SHEET.size), '-fill', '#222', ...lines, '-colors', '16', path]);
    pngs.set(page.page, path);
  }
  return finish(how, sheets.map((s) => s.page), pngs, Math.max(0, sheets.length - job.pageCap));
}

const office = (job: Job, args: string[]) => tool(job, 'soffice', [`-env:UserInstallation=file://${job.dir}/office`, '--headless', '--norestore', ...args]);

// A narrow column hides the end of its words. Going through a plain table lets every column grow to fit,
// and each cell is kept as the words it showed, so an account number can never turn into a date.
async function widen(job: Job, file: string): Promise<string> {
  await office(job, ['--convert-to', 'html:HTML (StarCalc)', '--outdir', join(job.dir, 'wide'), file]);
  const path = join(job.dir, 'wide', 'paper.html');
  const spans = (attributes: string) => (attributes.match(/\s(col|row)span="?\d+"?/gi) ?? []).join('');
  const html = (await readFile(path, 'utf8'))
    .replace(/<\/?(col|colgroup|img|link|a|font|b|i|u)\b[^>]*>/gi, '')
    .replace(/<(tr|table)\b[^>]*>/gi, '<$1>')
    .replace(/<(td|th)\b([^>]*)>([^<]*)/gi, (_, tag: string, rest: string, words: string) => {
      const line = words.trim().replace(/\s+/g, '&nbsp;');
      return `<${tag} width="${line.replace(/&#?\w+;/g, ' ').length * 10 + 20}" sdnum="1033;0;@"${spans(rest)}>${line}`;
    });
  await writeFile(path, html);
  return path;
}

async function openOffice(job: Job, file: string, ext: string): Promise<Opened> {
  const sheet = ['xls', 'xlsx', 'ods', 'wks', 'wk1', 'wk3', 'wk4', 'dif', 'slk', 'dbf', 'wdb'].includes(ext);
  const target = sheet ? 'pdf:calc_pdf_Export:{"SinglePageSheets":{"type":"boolean","value":"true"}}' : 'pdf';
  const from = sheet ? ['--infilter=HTML (StarCalc)', await widen(job, file)] : [file];
  await office(job, ['--convert-to', target, '--outdir', join(job.dir, 'out'), ...from]);
  const made = await readdir(join(job.dir, 'out')).catch(() => []);
  if (!made.length) throw new ToolFailed('nothing came out');
  return openPdf(job, join(job.dir, 'out', made[0]), 'converted', sheet);
}

async function openSound(job: Job, file: string): Promise<Opened> {
  const { out } = await tool(job, 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  const seconds = Number(out.trim());
  if (!(seconds > 0)) return { how: 'unopened', why: 'no sound in it' };
  if (seconds > job.soundSeconds) return { how: 'unopened', why: 'too long' };
  const made = join(job.dir, 'sound.wav');
  await tool(job, 'ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', made]);
  return { how: 'sound', seconds, sound: (await readFile(made)).toString('base64') };
}

export async function openFile(bytes: Buffer, name: string, caps: { pages: number; seconds: number; soundSeconds: number }): Promise<Opened> {
  const dir = await mkdtemp(join(tmpdir(), 'job-'));
  const job: Job = { dir, pageCap: caps.pages, soundSeconds: caps.soundSeconds, deadline: Date.now() + caps.seconds * 1000 };
  try {
    const kind = kindOf(bytes, name);
    const file = join(dir, `paper.${kind.is === 'office' ? kind.ext : 'bin'}`);
    await writeFile(file, bytes);
    let result: Opened = { how: 'unopened', why: 'not a kind of file we know' };
    try {
      if (kind.is === 'locked') return { how: 'locked' };
      if (kind.is === 'text') result = await openText(job, kind.text, 'text');
      if (kind.is === 'mail') result = await openText(job, mailToText(kind.text), 'text');
      if (kind.is === 'html') result = await openText(job, htmlToText(kind.text), 'text');
      if (kind.is === 'pdf') result = await openPdf(job, file, 'text');
      if (kind.is === 'office') {
        result = await openOffice(job, file, kind.ext);
        const words = 'pages' in result ? result.pages.map((p) => p.text).join('\n') : '';
        if (kind.guess && (result.how !== 'converted' || !looksWritten(words))) result = { how: 'unopened', why: 'damaged' };
      }
      if (kind.is === 'image') result = await openImage(job, file, kind.format);
      if (kind.is === 'sound') result = await openSound(job, file);
    } catch (e) {
      if (!(e instanceof ToolFailed)) throw e;
      result = { how: 'unopened', why: 'damaged' };
    }
    if (result.how === 'unopened' && (kind.is === 'office' || kind.is === 'unknown')) {
      const strings = readableStrings(bytes);
      if (wordCount(strings) >= config.salvage_min_words) result = await openText(job, strings, 'salvaged');
    }
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function redact(png: Buffer, boxes: number[][]): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'job-'));
  const job: Job = { dir, pageCap: 1, soundSeconds: 0, deadline: Date.now() + 30_000 };
  try {
    await writeFile(join(dir, 'in.png'), png);
    const { out } = await tool(job, 'magick', ['identify', '-format', '%w %h', 'png:in.png']);
    const [w, h] = out.split(' ').map(Number);
    const draw = boxes.flatMap(([l, t, r, b]) => ['-draw', `rectangle ${Math.floor(l * w)},${Math.floor(t * h)} ${Math.ceil(r * w)},${Math.ceil(b * h)}`]);
    await tool(job, 'magick', [...IMAGE_LIMITS, 'png:in.png', '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-fill', 'black', ...draw, '-strip', 'png:out.png']);
    return await readFile(join(dir, 'out.png'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
