import { htmlToText } from './words.ts';
import { zipEntries } from './zip.ts';

// What a file is, judged by its bytes. The name is only a hint for very old formats that have no mark of their own.

export type Kind =
  | { is: 'pdf' }
  | { is: 'image'; format: string }
  | { is: 'sound' }
  | { is: 'office'; ext: string; guess?: boolean }
  | { is: 'mail' | 'html' | 'text'; text: string }
  | { is: 'locked' }
  | { is: 'unknown' };

const OLD_OFFICE = new Set(['doc', 'dot', 'wps', 'wpt', 'wpd', 'wp', 'xls', 'wks', 'wk1', 'wk3', 'wk4', 'wdb', 'wri', 'sdw', 'cwk', 'lwp', 'ppt', 'dif', 'slk', 'dbf']);
const at = (b: Buffer, offset: number, mark: string) => b.toString('latin1', offset, offset + mark.length) === mark;

export function kindOf(b: Buffer, name: string): Kind {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? '';
  if (b.length === 0) return { is: 'unknown' };
  if (b.subarray(0, 1024).includes('%PDF-')) return { is: 'pdf' };

  if (at(b, 0, '\xff\xd8\xff')) return { is: 'image', format: 'jpeg' };
  if (at(b, 0, '\x89PNG')) return { is: 'image', format: 'png' };
  if (at(b, 0, 'GIF8')) return { is: 'image', format: 'gif' };
  if (at(b, 0, 'II*\0') || at(b, 0, 'MM\0*')) return { is: 'image', format: 'tiff' };
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return { is: 'image', format: 'webp' };
  if (at(b, 0, 'BM') && b.length > 30 && b.readUInt32LE(6) === 0) return { is: 'image', format: 'bmp' };
  if (at(b, 4, 'ftyp')) return /^(hei|hev|mif|msf|avif)/.test(b.toString('latin1', 8, 12)) ? { is: 'image', format: 'heic' } : { is: 'sound' };

  if (at(b, 0, 'RIFF') && at(b, 8, 'WAVE')) return { is: 'sound' };
  if (at(b, 0, 'ID3') || at(b, 0, 'OggS') || at(b, 0, 'fLaC') || at(b, 0, '#!AMR') || at(b, 0, '\x1aE\xdf\xa3')) return { is: 'sound' };
  if (b[0] === 0xff && (b[1] & 0xe6) === 0xe2 && ext === 'mp3') return { is: 'sound' };

  if (at(b, 0, '\xd0\xcf\x11\xe0')) {
    if (b.includes(Buffer.from('EncryptedPackage', 'utf16le')) || wordLocked(b) || sheetLocked(b)) return { is: 'locked' };
    if (b.includes(Buffer.from('WordDocument', 'utf16le'))) return { is: 'office', ext: 'doc' };
    if (b.includes(Buffer.from('Workbook', 'utf16le')) || b.includes(Buffer.from('Book\0', 'utf16le'))) return { is: 'office', ext: 'xls' };
    return OLD_OFFICE.has(ext) ? { is: 'office', ext } : { is: 'unknown' };
  }
  if (at(b, 0, '{\\rtf')) return { is: 'office', ext: 'rtf' };
  if (at(b, 0, 'PK\x03\x04')) return zippedOffice(b);
  if (at(b, 0, '\xffWPC')) return { is: 'office', ext: 'wpd' };

  // Lotus 1-2-3 says so in its first bytes.
  if (at(b, 0, '\0\0\x02\0') && b[5] === 4) return { is: 'office', ext: 'wk1' };
  if (at(b, 0, '\0\0\x1a\0') && b[5] === 0x10) return { is: 'office', ext: 'wk3' };

  const text = asText(b);
  if (text !== null) {
    if (isWebPage(text)) return { is: 'html', text };
    // Other files written in tags, a drawing among them, give up their words and nothing else.
    if (/^\s*<(\?xml|svg)\b/i.test(text.slice(0, 2000))) return { is: 'text', text: htmlToText(text) };
    const head = text.split(/\r?\n\r?\n/, 1)[0];
    const marks = head.match(/^(from|to|subject|date|received|mime-version|message-id):/gim) ?? [];
    if (new Set(marks.map((m) => m.toLowerCase())).size >= 2) return { is: 'mail', text: b.toString('latin1') };
    return { is: 'text', text };
  }
  return OLD_OFFICE.has(ext) ? { is: 'office', ext, guess: true } : { is: 'unknown' };
}

// A saved page may start with notes to itself. They are stepped over one by one, so a long file can't make this slow.
function isWebPage(text: string): boolean {
  let at = 0;
  for (;;) {
    while (at < text.length && /\s/.test(text[at])) at++;
    const end = text.startsWith('<!--', at) ? '-->' : text.startsWith('<?xml', at) ? '>' : null;
    if (!end) return /^<(!doctype html|html)/i.test(text.slice(at, at + 20));
    const stop = text.indexOf(end, at);
    if (stop < 0) return false;
    at = stop + end.length;
  }
}

function zippedOffice(b: Buffer): Kind {
  try {
    const entries = zipEntries(b);
    const names = entries.map((e) => e.name);
    const manifest = entries.find((e) => e.name === 'META-INF/manifest.xml');
    if (manifest && manifest.size < 1_000_000 && manifest.read().includes('encryption-data')) return { is: 'locked' };
    if (names.some((n) => n.startsWith('word/'))) return { is: 'office', ext: 'docx' };
    if (names.some((n) => n.startsWith('xl/'))) return { is: 'office', ext: 'xlsx' };
    if (names.some((n) => n.startsWith('ppt/'))) return { is: 'office', ext: 'pptx' };
    const type = entries.find((e) => e.name === 'mimetype');
    if (type && type.size < 200) return { is: 'office', ext: type.read().includes('spreadsheet') ? 'ods' : 'odt' };
  } catch {
    // a damaged one is handled as unknown
  }
  return { is: 'unknown' };
}

// Word keeps a "locked" flag in the first block of its text. Small files are packed in blocks of 64.
function wordLocked(b: Buffer): boolean {
  for (let i = 512; i + 12 <= b.length; i += 64) {
    const mark = b.readUInt16LE(i);
    const version = b.readUInt16LE(i + 2);
    if ((mark === 0xa5ec || mark === 0xa5dc) && version >= 0x65 && version < 0x200) return (b.readUInt16LE(i + 10) & 0x100) !== 0;
  }
  return false;
}

// Excel writes a "password" record close to the start of the book.
function sheetLocked(b: Buffer): boolean {
  for (let i = 512; i + 8 <= b.length; i += 64) {
    if (b.readUInt16LE(i) !== 0x0809 || b.readUInt16LE(i + 6) !== 0x0005) continue;
    for (let p = i, n = 0; n < 12 && p + 4 <= b.length; n++) {
      if (b.readUInt16LE(p) === 0x002f) return true;
      p += 4 + b.readUInt16LE(p + 2);
    }
  }
  return false;
}

function asText(b: Buffer): string | null {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2);
  const start = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  const sample = b.subarray(start, start + 65536);
  let odd = 0;
  for (const c of sample) if (c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 26)) odd++;
  if (odd > 0) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(start));
  } catch {
    return new TextDecoder('windows-1252').decode(b.subarray(start));
  }
}
