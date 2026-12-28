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
