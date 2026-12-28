import { inflateRawSync } from 'node:zlib';

// A small zip reader. It never writes to disk, so a name inside a zip cannot point anywhere.

export type ZipEntry = { name: string; size: number; link: boolean; folder: boolean; locked: boolean; read: () => Buffer };

export class ZipRefused extends Error {}

export function zipEntries(zip: Buffer): ZipEntry[] {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 > zip.length) throw new ZipRefused('not a whole zip');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw new ZipRefused('damaged list of files');
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const mode = zip.readUInt32LE(at + 38) >>> 16;
    const start = zip.readUInt32LE(at + 42);
    const name = zip.toString(flags & 0x800 ? 'utf8' : 'latin1', at + 46, at + 46 + nameLength);
    entries.push({
      name,
      size,
      link: (mode & 0o170000) === 0o120000,
      folder: name.endsWith('/') || name.endsWith('\\'),
      locked: (flags & 1) === 1,
      read() {
        if (start + 30 > zip.length || zip.readUInt32LE(start) !== 0x04034b50) throw new ZipRefused('damaged file');
        const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
        const raw = zip.subarray(from, from + packed);
        if (method === 0) {
          if (raw.length !== size) throw new ZipRefused('damaged file');
          return Buffer.from(raw);
        }
        if (method !== 8) throw new ZipRefused('packed in a way we do not open');
        // The stated size is only a claim. This stops a small file from growing past it.
        const out = inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
        if (out.length !== size) throw new ZipRefused('damaged file');
        return out;
      },
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
}

export function safeName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? '';
  const clean = last.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return clean || 'file';
}

export function unzip(zip: Buffer, limits: { files: number; bytes: number }): { name: string; bytes: Buffer }[] {
  const wanted = zipEntries(zip).filter((e) => !e.folder && !e.link);
  if (wanted.length > limits.files) throw new ZipRefused('too many files');
  if (wanted.reduce((sum, e) => sum + e.size, 0) > limits.bytes) throw new ZipRefused('too big when unpacked');
  if (wanted.some((e) => e.locked)) throw new ZipRefused('locked with a password');
  const used = new Set<string>();
  return wanted.map((entry) => {
    const bytes = entry.read();
    if (isPlainZip(bytes)) throw new ZipRefused('a zip inside a zip');
    let name = safeName(entry.name);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = safeName(entry.name).replace(/(\.[^.]*)?$/, ` (${n})$1`);
    used.add(name.toLowerCase());
    return { name, bytes };
  });
}

// Newer office files are zips too. Those are letters, not boxes of files.
export function isPlainZip(bytes: Buffer): boolean {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  try {
    return !zipEntries(bytes).some((e) => e.name === '[Content_Types].xml' || e.name === 'mimetype');
  } catch {
    return true;
  }
}
