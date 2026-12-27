// Builds Walter's whole computer, and the three sample letters, from the two lists next to this file.
// Run: node fixtures/build.ts <folder>     Needs LibreOffice, poppler and ImageMagick.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { everyday } from './everyday.ts';
import { COMPANIES, HOUSE, LABEL, PAPERS, SAMPLES, WALTER, type Paper } from './family.ts';
import { oneStreamFile, worksFile } from './oldformats.ts';

const work = mkdtempSync(join(tmpdir(), 'build-'));
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: work, stdio: 'pipe' });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function table(lines: string[]): string {
  const rows = lines.map((l) => l.slice(2, -2).split(' | '));
  const widest = rows[0].map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)));
  // Kept as words, so that $33.60 stays $33.60.
  return `<table>${widest.map((w) => `<col width="${w * 8 + 16}">`).join('')}${rows.map((r) => `<tr>${r.map((c) => `<td sdnum="1033;0;@">${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
}
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

const NOISE_NAMES = /pinefield|evergreen|tarnbeck|quillfeather|fernbrake|sorrel lane|gable finch|gorsewick|bellwether|oxlip|wrenfield|brindlemoth/i;
const MONTH = '(January|February|March|April|May|June|July|August|September|October|November|December)';
const NEVER = /\b(doctor|hospital|medicine|pills?|nurse|surgery|clinic|illness|ZIP|\d{5}(?!\d))\b/;

export function checkEverydayPaper(p: Paper) {
  const all = [p.name, p.folder, ...p.text].join('\n');
  if (NOISE_NAMES.test(all)) throw new Error(`${p.name} names a company it may not`);
  if (NEVER.test(all.replace(/LP-\d+|CT-\d+/g, ''))) throw new Error(`${p.name} holds a word it may not`);
  if (/\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}/.test(all)) throw new Error(`${p.name} has a date in digits only`);
  for (const m of all.matchAll(new RegExp(`(\\d{1,2}) ${MONTH} (\\d{4})`, 'g'))) if (Date.parse(`${m[0]} UTC`) > Date.UTC(2016, 11, 11)) throw new Error(`${p.name} is later than the last paper`);
}

function page(p: { name: string; text: string[] }): string {
  const head = `<html><head><meta charset="utf-8"><title>${esc(p.name)}</title><meta name="author" content="${LABEL}"><meta name="description" content="${LABEL}"><style>@page{size:8.5in 11in;margin:1in}`;
  const [first, ...rest] = p.text;
  const company = Object.keys(COMPANIES).find((c) => first.startsWith(c));
  if (!company) return `${head}body{font-family:"Liberation Serif";font-size:13pt}p{margin:0 0 11pt 0}</style></head><body>${p.text.map((l) => `<p>${esc(l)}</p>`).join('')}</body></html>`;
  const { ink, face, line, centred } = COMPANIES[company];
  const side = centred ? 'center' : 'left';
  const under = first === company ? `<p align="${side}" style="font-size:10pt;color:#555555;margin-bottom:26pt">${esc(line.includes('@') ? '' : line)}</p>` : '';
  return `${head}body{font-family:"Liberation ${face}";font-size:13pt;color:#222222}p{margin:0 0 12pt 0}</style></head><body><p align="${side}" style="font-size:${first === company ? 24 : 17}pt;font-weight:bold;color:${ink};margin-bottom:${first === company ? 2 : 14}pt;border-bottom:2pt solid ${ink}">${esc(first)}</p>${under}${rest.map((l) => `<p>${esc(l)}</p>`).join('')}</body></html>`;
}

const PROFILE = join(work, 'office');
const office = (args: string[]) => run('soffice', [`-env:UserInstallation=file://${PROFILE}`, '--headless', ...args]);

// Many at once, because starting the office program is the slow part.
function convertAll(jobs: { html: string; out: string }[], to: string, from: string) {
  for (let i = 0; i < jobs.length; i += 60) {
    const some = jobs.slice(i, i + 60);
    const dir = mkdtempSync(join(work, 'set-'));
    some.forEach((j, n) => writeFileSync(join(dir, `${n}.html`), j.html));
    office([`--infilter=${from}`, '--convert-to', to, '--outdir', dir, ...some.map((_, n) => join(dir, `${n}.html`))]);
    some.forEach((j, n) => copyFileSync(join(dir, `${n}.${to.split(':')[0]}`), j.out));
  }
}

function lockWordFile(path: string) {
  const lib = join(PROFILE, 'user/basic/Standard');
  mkdirSync(lib, { recursive: true });
  const doctype = (kind: string, file: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE ${kind} PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "${file}">\n`;
  writeFileSync(join(lib, 'script.xlb'), `${doctype('library:library', 'library.dtd')}<library:library xmlns:library="http://openoffice.org/2000/library" library:name="Standard" library:readonly="false" library:passwordprotected="false"><library:element library:name="Module1"/></library:library>`);
  writeFileSync(join(lib, 'dialog.xlb'), `${doctype('library:library', 'library.dtd')}<library:library xmlns:library="http://openoffice.org/2000/library" library:name="Standard" library:readonly="false" library:passwordprotected="false"/>`);
  writeFileSync(join(lib, 'Module1.xba'), `${doctype('script:module', 'module.dtd')}<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1" script:language="StarBasic">
Sub LockFile(source As String, target As String)
Dim a(0) As New com.sun.star.beans.PropertyValue
a(0).Name = "Hidden" : a(0).Value = True
d = StarDesktop.loadComponentFromURL(ConvertToURL(source), "_blank", 0, a())
Dim b(1) As New com.sun.star.beans.PropertyValue
b(0).Name = "FilterName" : b(0).Value = "MS Word 97"
b(1).Name = "Password" : b(1).Value = "bluteapot"
d.storeToURL(ConvertToURL(target), b())
d.close(True)
End Sub
</script:module>`);
  const plain = join(work, 'plain.doc');
  const locked = join(work, 'locked.doc');
  copyFileSync(path, plain);
  office([`macro:///Standard.Module1.LockFile("${plain}","${locked}")`]);
  copyFileSync(locked, path);
}

function picture(pdf: string, out: string, p: Paper) {
  run('pdftoppm', ['-r', '150', '-singlefile', '-png', pdf, join(work, 'sheet')]);
  const h = hash(p.name);
  const tilt = ((h % 17) - 8) / 10;
  const sheet = join(work, 'sheet.png');
  const paper = ['#fbf8f0', '#f6f0e1', '#faf7f2', '#f3ecdc'][h % 4];
  const label = ['-set', 'comment', LABEL];
  if (p.photo) {
    // The top two thirds of the sheet, on a wooden table, lit from one side.
    const lean = 14 + (h % 22);
    run('magick', [
      '-seed', String(h % 9999),
      '(', '-size', '7x420', 'xc:gray50', '+noise', 'Random', '-colorspace', 'Gray', '-resize', '1500x1500!', '-blur', '0x1.2', '-normalize', '+level-colors', '#54371f,#94683f',
      '-stroke', '#2c1b0e', '-strokewidth', '4', '-draw', 'line 0,372 1500,375 line 0,748 1500,746 line 0,1123 1500,1126', ')',
      '(', sheet, '-gravity', 'north', '-crop', '100%x72%+0+0', '+repage', '-fill', paper, '-opaque', 'white',
      // It came folded in an envelope.
      '-stroke', 'none', '-fill', '#00000012', '-draw', 'rectangle 0,780 1275,794', '-fill', '#ffffff50', '-draw', 'rectangle 0,794 1275,800', '-virtual-pixel', 'transparent', '-alpha', 'set', '+distort', 'Perspective',
      `0,0 ${lean},9 1275,0 1262,${lean} 1275,1188 1275,1180 0,1188 0,1172`, '-background', 'none', '-rotate', String(tilt * 1.6),
      '(', '+clone', '-background', '#000000', '-shadow', '55x14+10+16', ')', '+swap', '-background', 'none', '-layers', 'merge', '+repage', ')',
      '-gravity', 'center', '-composite',
      '(', '-size', '1500x1500', `gradient:#ffffff-#b9b0a2`, '-rotate', String((h % 4) * 90), ')', '-compose', 'multiply', '-composite',
      '-attenuate', '0.12', '+noise', 'Gaussian', '-gaussian-blur', '0x0.5', ...label, '-quality', '82', `jpg:${out}`,
    ]);
  } else if (p.as === 'tif') {
    run('magick', [sheet, '-background', 'white', '-rotate', String(tilt), '+repage', '-colorspace', 'Gray', '-attenuate', '0.3', '+noise', 'Gaussian', '-threshold', '58%', '-density', '150', ...label, '-compress', 'Group4', `tif:${out}`]);
  } else {
    run('magick', [sheet, '-gravity', 'north', '-crop', `100%x${62 + (h % 30)}%+0+0`, '+repage', '-fill', paper, '-opaque', 'white', '-background', paper, '-rotate', String(tilt), '+repage', '-attenuate', '0.16', '+noise', 'Gaussian', '-gaussian-blur', '0x0.6', '-density', '150', ...label, '-quality', '78', `jpg:${out}`]);
  }
}

function mailFile(p: Paper): string {
  const at = new Date(`${p.date}T10:${String(hash(p.name) % 60).padStart(2, '0')}:00Z`);
  const date = at.toUTCString().replace('GMT', '+0000');
  return [`From: ${p.mail!.from}`, `To: ${p.mail!.to}`, `Date: ${date}`, `Subject: ${p.mail!.subject}`, `Message-ID: <${hash(p.name)}.${hash(p.date)}@larchmail.example>`, `Comments: ${LABEL}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', p.text.join('\r\n\r\n'), ''].join('\r\n');
}

export function build(root: string, papers: Paper[]) {
  const places = papers.map((p) => {
    const path = join(root, p.folder, p.name);
    mkdirSync(dirname(path), { recursive: true });
    return { p, path };
  });
  const as = (...kinds: string[]) => places.filter(({ p }) => kinds.includes(p.as));

  for (const { p, path } of as('txt')) writeFileSync(path, p.text.join('\r\n') + '\r\n');
  for (const { p, path } of as('eml')) writeFileSync(path, mailFile(p));
  for (const { p, path } of as('wps')) writeFileSync(path, worksFile(p.text));

  convertAll(as('doc').filter(({ p }) => !p.name.startsWith('Copy of ')).map(({ p, path }) => ({ html: page(p), out: path })), 'doc:MS Word 97', 'HTML (StarWriter)');
  convertAll(as('xls').map(({ p, path }) => ({ html: `<html><head><meta charset="utf-8"><title>${esc(p.name)}</title><meta name="author" content="${LABEL}"></head><body>${table(p.text)}</body></html>`, out: path })), 'xls:MS Excel 97', 'calc_HTML_WebQuery');
  convertAll(as('pdf').map(({ p, path }) => ({ html: page(p), out: path })), 'pdf:writer_pdf_Export', 'HTML (StarWriter)');

  const drawn = as('jpg', 'tif').map(({ p, path }, i) => ({ p, path, pdf: join(work, `drawn-${i}.pdf`) }));
  convertAll(drawn.map(({ p, pdf }) => ({ html: page(p), out: pdf })), 'pdf:writer_pdf_Export', 'HTML (StarWriter)');
  for (const { p, path, pdf } of drawn) picture(pdf, path, p);

  for (const { p, path } of places) {
    if (p.locked) lockWordFile(path);
    if (p.cut) {
      const whole = readFileSync(path);
      const lastWords = whole.lastIndexOf(WALTER, undefined, 'utf16le');
      if (lastWords < 0) throw new Error(`${p.name} has no last words to cut after`);
      writeFileSync(path, whole.subarray(0, lastWords + WALTER.length * 2 + 9));
    }
  }
  // A copy is the same bytes as the first one.
  for (const { p, path } of places) {
    if (!p.name.startsWith('Copy of ')) continue;
    const first = places.find((o) => o.p.name === p.name.slice(8) && o.p.date === p.date && o.p.folder !== p.folder) ?? places.find((o) => o.p.name === p.name.slice(8))!;
    copyFileSync(first.path, path);
  }
  for (const { p, path } of places) utimesSync(path, new Date(`${p.date}T12:00:00Z`), new Date(`${p.date}T12:00:00Z`));
}

// Things every old computer has and nobody asked for.
function clutter(root: string) {
  for (const folder of ['Scans', 'Bills', 'Garden', 'Letters', 'Misc', 'Lou', 'New Folder (2)', 'Email saved']) {
    writeFileSync(join(root, folder, 'Thumbs.db'), oneStreamFile('Catalog', Buffer.alloc(4096 + 64 * (hash(folder) % 9), 7)));
  }
  for (const [folder, name] of [['Misc', 'Shortcut to Garden'], ['Misc', 'Shortcut to Scans'], ['New Folder (2)', 'Shortcut to New Folder (2)'], ['Letters', 'Shortcut to printer'], ['Bills', 'Shortcut to Bills'], ['Garden', 'Shortcut to shed'], ['Lou', 'Shortcut to Lou'], ['Email saved', 'Shortcut to Email saved']]) {
    const link = Buffer.alloc(76 + 40);
    link.writeUInt32LE(0x4c, 0);
    Buffer.from('0114020000000000c000000000000046', 'hex').copy(link, 4);
    writeFileSync(join(root, folder, `${name}.lnk`), link);
  }
  writeFileSync(join(root, 'Misc', 'new document.doc'), '');
  writeFileSync(join(root, 'MADE-UP FAMILY.txt'), `${LABEL}\r\n\r\nWalter, Carol, Lou, Ray, their town and every company here are invented. A script wrote these files from two lists. The photos and scans are simulated.\r\n`);
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? join(import.meta.dirname, 'walter'));
  const noise = everyday();
  noise.forEach(checkEverydayPaper);
  build(root, [...PAPERS, ...noise]);
  clutter(root);

  const letters = join(dirname(root), 'letters');
  mkdirSync(letters, { recursive: true });
  build(letters, SAMPLES.map((s): Paper => ({ folder: '', name: `${s.id}.jpg`, as: 'jpg', date: s.date, photo: true, text: s.text })));
  console.log(`${PAPERS.length + noise.length} papers for ${WALTER}, ${HOUSE}`);
}
