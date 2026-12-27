// Turns mail and web pages into plain words, and pulls readable words out of damaged files.

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(td|th)\s*>/gi, ' ')
      .replace(/<\/?(p|div|tr|li|h[1-6]|table|ul|ol|blockquote)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£', euro: '€', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, code: string) => {
    if (code[0] !== '#') return NAMED[code.toLowerCase()] ?? whole;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

type Part = { headers: Map<string, string>; body: string };

function splitPart(raw: string): Part {
  const gap = /\r?\n\r?\n/.exec(raw);
  const head = (gap ? raw.slice(0, gap.index) : raw).replace(/\r?\n[ \t]+/g, ' ');
  const headers = new Map<string, string>();
  for (const line of head.split(/\r?\n/)) {
    const m = /^([\w-]+):\s*(.*)$/.exec(line);
    if (m && !headers.has(m[1].toLowerCase())) headers.set(m[1].toLowerCase(), m[2]);
  }
  return { headers, body: gap ? raw.slice(gap.index + gap[0].length) : '' };
}

function decodeBytes(bytes: Buffer, charset: string): string {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function quotedPrintable(text: string): Buffer {
  return Buffer.from(text.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
}

function decodeHeader(value: string): string {
  return value.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (_, charset, how, text) =>
    decodeBytes(how.toLowerCase() === 'b' ? Buffer.from(text, 'base64') : quotedPrintable(text.replace(/_/g, ' ')), charset),
  );
}

function bodyText(part: Part, depth: number): { plain?: string; html?: string } {
  const type = part.headers.get('content-type') ?? 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  if (/^multipart\//i.test(type) && boundary && depth < 5) {
    const found: { plain?: string; html?: string } = {};
    for (const piece of part.body.split(`--${boundary}`).slice(1, 50)) {
      if (piece.startsWith('--')) break;
      const inner = bodyText(splitPart(piece.replace(/^\r?\n/, '')), depth + 1);
      found.plain ??= inner.plain;
      found.html ??= inner.html;
    }
    return found;
  }
  if (!/^text\//i.test(type) || /^attachment/i.test(part.headers.get('content-disposition') ?? '')) return {};
  const coding = (part.headers.get('content-transfer-encoding') ?? '').toLowerCase();
  const bytes = coding === 'base64' ? Buffer.from(part.body, 'base64') : coding === 'quoted-printable' ? quotedPrintable(part.body) : Buffer.from(part.body, 'latin1');
  const text = decodeBytes(bytes, /charset="?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8');
  return /^text\/html/i.test(type) ? { html: htmlToText(text) } : { plain: text };
}

export function mailToText(raw: string): string {
  const mail = splitPart(raw);
  const head = ['From', 'To', 'Date', 'Subject'].flatMap((h) => {
    const value = mail.headers.get(h.toLowerCase());
    return value ? [`${h}: ${decodeHeader(Buffer.from(value, 'latin1').toString('utf8'))}`] : [];
  });
  const { plain, html } = bodyText(mail, 0);
  return `${head.join('\n')}\n\n${(plain?.trim() || html || '').replace(/\r\n?/g, '\n')}`.trim();
}

// Damaged files often still hold whole sentences, one byte a letter or two. Junk is short and has no real words.
export function readableStrings(bytes: Buffer): string {
  const runs: { at: number; text: string }[] = [];
  const latin = bytes.toString('latin1').replace(/[\x91\x92]/g, "'").replace(/[\x93\x94]/g, '"');
  for (const m of latin.matchAll(/[\x20-\x7e\xa3\xc0-\xff\r\n\t]{12,}/g)) runs.push({ at: m.index, text: m[0] });
  for (const shift of [0, 1]) {
    const wide = bytes.toString('utf16le', shift);
    for (const m of wide.matchAll(/[\x20-\x7e\xa3\xc0-\xff‘-”\r\n\t]{12,}/g)) runs.push({ at: m.index * 2 + shift, text: m[0] });
  }
  const notHis = /times new roman|liberation|courier new|arial|default paragraph|word[.-]do[ck]|microsoft|preformatted|table normal|root entry/i;
  return runs
    .sort((a, b) => a.at - b.at)
    .flatMap((run) => run.text.split(/[\r\n]+/))
    .map((line) => line.trim())
    .filter((line) => (line.match(/\b[a-z]{2,}\b/gi) ?? []).filter((w) => /[aeiouy]/i.test(w)).length >= 2)
    .filter((line) => !notHis.test(line))
    .join('\n');
}

export const wordCount = (text: string) => (text.match(/[A-Za-zÀ-ÿ]{2,}/g) ?? []).length;

// A converter given junk will happily print junk. Real writing is mostly letters, in words with vowels.
export function looksWritten(text: string): boolean {
  const dense = text.replace(/\s+/g, '');
  const plain = (dense.match(/[A-Za-z0-9.,;:'"$£()&@!?\/%+=*-]/g) ?? []).length;
  const words = text.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w));
  const real = words.filter((w) => /^["'(]?[A-Za-z]*[aeiouy][A-Za-z]*(['-][A-Za-z]+)*[.,;:!?)"']*$/i.test(w));
  return dense.length > 0 && plain / dense.length > 0.95 && (words.length < 5 || real.length / words.length > 0.6);
}
