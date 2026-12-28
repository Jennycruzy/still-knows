import { deflateRawSync, crc32 } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Builds small files for the tests, so no stranger's file is kept in this repo.

export type ZipInput = { name: string; bytes: Buffer; link?: boolean; claimedSize?: number };

export function makeZip(files: ZipInput[]): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const packed = deflateRawSync(f.bytes);
    const size = f.claimedSize ?? f.bytes.length;
    // Says the name is written the new way, as any zip program does when it has more than plain letters.
    const flags = name.length === f.name.length ? 0 : 0x800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(f.bytes), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(f.bytes), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(((f.link ? 0o120777 : 0o100644) << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    list.push(entry, name);
    offset += 30 + name.length + packed.length;
  }
  const listing = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, listing, end]);
}

export const LETTER = [
  '118 Tamarack Road',
  '3 November 2009',
  'Pinefield Health Club',
  'Please cancel my membership, account PF-20417, from 30 November 2009. I will make no further payments. I came twice, and the second time was for my umbrella.',
  'Walter Pruett',
].join('\n');

const dir = mkdtempSync(join(tmpdir(), 'made-'));
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: dir, stdio: 'pipe' });

export function office(ext: string, filter: string, content: string, from = 'txt'): Buffer {
  writeFileSync(join(dir, `made.${from}`), content);
  run('soffice', [`-env:UserInstallation=file://${dir}/office`, '--headless', '--convert-to', filter ? `${ext}:${filter}` : ext, `made.${from}`]);
  return readFileSync(join(dir, `made.${ext}`));
}

export function scan(content: string, format: string): Buffer {
  const lines = content.split('\n').flatMap((line) => line.match(/.{1,60}(\s|$)/g) ?? []);
  const draw = lines.flatMap((line, i) => ['-annotate', `+120+${200 + i * 60}`, line.trim()]);
  run('magick', ['-size', '1700x1200', 'xc:#f4efe4', '-font', 'Liberation-Serif', '-pointsize', '40', '-fill', '#333', ...draw, '-background', '#f4efe4', '-rotate', '0.7', '-quality', '80', `${format}:scan`]);
  return readFileSync(join(dir, 'scan'));
}

// The same letter as a phone would catch it on a table. Each way spoils it in one manner a real photo does.
export const WAYS = ['flat', 'tilted', 'shadow', 'blurred', 'folded', 'all at once'] as const;
export type Way = (typeof WAYS)[number];
export function photo(content: string, way: Way): Buffer {
  const [w, h] = [1240, 1754];
  const does = (one: Way) => way === one || way === 'all at once';
  const lines = content.split('\n').flatMap((line) => line.match(/.{1,72}(\s|$)/g) ?? ['']).slice(0, 30);
  const draw = lines.flatMap((line, i) => (line.trim() ? ['-annotate', `+110+${440 + i * 42}`, line.trim().replace(/[\\%]/g, (c) => c + c).replace(/^@/, '\\@')] : []));
  run('magick', ['-size', `${w}x${h}`, 'xc:#f4efe4', '-font', 'Liberation-Serif', '-pointsize', '29', '-fill', '#2b2b2b', ...draw, 'page.png']);
  if (does('folded')) {
    // Three panels, each leaning a little its own way and catching its own light, with a crease between them.
    const [a, b] = [Math.round(h / 3), Math.round((h * 2) / 3)];
    const panel = (top: number, tall: number, light: string, lean: string) => ['(', 'page.png', '-crop', `${w}x${tall}+0+${top}`, '+repage', '-virtual-pixel', 'background', '-background', '#6b5a48', '-modulate', light, '-distort', 'Perspective', lean, ')'];
    run('magick', [
      ...panel(0, a, '100', `0,0 0,0 ${w},0 ${w},0 ${w},${a} ${w - 14},${a} 0,${a} 14,${a}`),
      ...panel(a, b - a, '88', `0,0 14,0 ${w},0 ${w - 14},0 ${w},${b - a} ${w},${b - a} 0,${b - a} 0,${b - a}`),
      ...panel(b, h - b, '96', `0,0 0,0 ${w},0 ${w},0 ${w},${h - b} ${w - 20},${h - b} 0,${h - b} 20,${h - b}`),
      '-append', '-fill', 'none', '-strokewidth', '3', '-stroke', '#00000055', '-draw', `line 0,${a} ${w},${a} line 0,${b} ${w},${b}`,
      '-stroke', '#ffffff66', '-draw', `line 0,${a + 4} ${w},${a + 4} line 0,${b + 4} ${w},${b + 4}`, 'page.png',
    ]);
  }
  run('magick', ['page.png', '-bordercolor', '#6b5a48', '-border', '90', 'page.png']);
  const [W, H] = [w + 180, h + 180];
  if (does('tilted')) run('magick', ['page.png', '-virtual-pixel', 'background', '-background', '#6b5a48', '-distort', 'Perspective', `0,0 90,120 ${W},0 ${W - 20},20 ${W},${H} ${W - 110},${H - 50} 0,${H} 15,${H - 140}`, '-rotate', '-2.5', '-gravity', 'center', '-extent', `${W}x${H}`, 'page.png']);
  if (does('shadow')) run('magick', ['page.png', '(', '-size', `${W}x${H}`, 'xc:white', '-fill', '#777', '-draw', `polygon 0,${H} 0,${H * 0.3} ${W * 0.55},${H * 0.45} ${W * 0.8},${H}`, '-blur', '0x45', ')', '-compose', 'multiply', '-composite', 'page.png']);
  if (does('blurred')) run('magick', ['page.png', '-gaussian-blur', way === 'blurred' ? '0x1.8' : '0x1.1', 'page.png']);
  run('magick', ['page.png', '-seed', '7', '-attenuate', '0.25', '+noise', 'Gaussian', '-quality', '72', 'jpeg:photo']);
  return readFileSync(join(dir, 'photo'));
}

export function sound(seconds: number): Buffer {
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=300:duration=${seconds}`, 'tone.wav']);
  return readFileSync(join(dir, 'tone.wav'));
}

export function pixel(png: Buffer, x: number, y: number): string {
  writeFileSync(join(dir, 'look.png'), png);
  return run('magick', ['png:look.png', '-format', `%[hex:u.p{${x},${y}}]`, 'info:']).toString().slice(0, 6);
}

export function markLocked(doc: Buffer): Buffer {
  const copy = Buffer.from(doc);
  for (let i = 512; i < copy.length; i += 64) {
    if (copy.readUInt16LE(i) !== 0xa5ec) continue;
    copy.writeUInt16LE(copy.readUInt16LE(i + 10) | 0x100, i + 10);
    return copy;
  }
  throw new Error('no Word block found');
}

// A spreadsheet whose columns are too narrow for what is in them, with a real money cell and a real date cell.
export const NARROW_SHEET = `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">
<office:automatic-styles>
<style:style style:name="thin" style:family="table-column"><style:table-column-properties style:column-width="0.3in"/></style:style>
<number:number-style style:name="m"><number:text>$</number:text><number:number number:decimal-places="2" number:min-integer-digits="1"/></number:number-style>
<number:date-style style:name="d"><number:day/><number:text> </number:text><number:month number:style="long" number:textual="true"/><number:text> </number:text><number:year number:style="long"/></number:date-style>
<style:style style:name="money" style:family="table-cell" style:data-style-name="m"/><style:style style:name="day" style:family="table-cell" style:data-style-name="d"/>
</office:automatic-styles>
<office:body><office:spreadsheet><table:table table:name="Bills"><table:table-column table:style-name="thin" table:number-columns-repeated="5"/><table:table-row>
<table:table-cell office:value-type="string"><text:p>July to September 2015</text:p></table:table-cell>
<table:table-cell office:value-type="string"><text:p>3381-07</text:p></table:table-cell>
<table:table-cell office:value-type="string"><text:p>3-07</text:p></table:table-cell>
<table:table-cell table:style-name="money" office:value-type="float" office:value="41.2"/>
<table:table-cell table:style-name="day" office:value-type="date" office:date-value="2015-10-12"/>
</table:table-row></table:table></office:spreadsheet></office:body></office:document>`;
