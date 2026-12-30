// The sample bill and the one sample old paper for "Photograph my own letter". They have nothing to do with Walter.
// Run: node fixtures/sample_pair.ts     Needs LibreOffice, and a browser at BROWSER_KIT for the photo.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LABEL } from './family.ts';

export const BILL = [
  'Dunmere Boat Yard',
  '4 Slipway Lane, Dunmere',
  '14 December 2026',
  'Arthur Selby, 7 Quarry Cottages, Dunmere',
  '$140.00 is due for winter storage of your boat, account DB-318, 1 October 2014 to 31 March 2015.',
  'Our books show no payment. Pay by 11 January 2027.',
  'Pay to: Dunmere Boat Yard, 4 Slipway Lane. By phone: 555-0184. Email: accounts@dunmereboatyard.example',
];
export const RECEIPT = [
  'Dunmere Boat Yard',
  '4 Slipway Lane, Dunmere',
  '6 October 2014',
  'Arthur Selby, 7 Quarry Cottages, Dunmere',
  'Receipt',
  'We received $140.00 from Arthur Selby for winter storage, account DB-318, 1 October 2014 to 31 March 2015. Paid in full. Thank you.',
  'Your boat is in the long shed, between the ferry and somebody’s bath.',
];

const page = (text: string[]) => `<html><head><meta charset="utf-8"><title>Dunmere Boat Yard</title><meta name="author" content="${LABEL}"><meta name="description" content="${LABEL}"><style>@page{size:8.5in 11in;margin:1in}body{font-family:"Liberation Serif";font-size:14pt;color:#222222}p{margin:0 0 13pt 0}</style></head><body><p style="font-size:25pt;font-weight:bold;color:#1c4a63;margin-bottom:2pt;border-bottom:2pt solid #1c4a63">${text[0]}</p><p style="font-size:10pt;color:#555555;margin-bottom:26pt">${text[1]}</p>${text.slice(2).map((l) => `<p>${l}</p>`).join('')}</body></html>`;

// The sheet on a wooden table, a little crooked, with the light from one side.
const onTheTable = (sheet: Buffer) => `<style>
  body { margin: 0; width: 1200px; height: 1200px; overflow: hidden; background: #7a5230; }
  svg { position: absolute; inset: 0; }
  .sheet { position: absolute; left: 95px; top: 70px; width: 1020px; height: 1010px; overflow: hidden; background: #f8f3e6; transform: perspective(3200px) rotateX(5deg) rotateY(-2deg) rotate(-.9deg); box-shadow: 8px 18px 34px #0009, 1px 2px 4px #0008; }
  .sheet img { width: 1020px; margin-top: -26px; mix-blend-mode: multiply; }
  .sheet::before { content: ''; position: absolute; z-index: 1; left: 0; right: 0; top: 640px; height: 10px; background: linear-gradient(#0002, #fff6); }
  .light { position: absolute; inset: 0; background: linear-gradient(115deg, #fff2, #0000 45%, #1a0e0438); }
</style><svg width="1200" height="1200"><filter id="wood"><feTurbulence type="fractalNoise" baseFrequency=".004 .16" numOctaves="4" seed="8"/><feColorMatrix values="0 0 0 0 .2  0 0 0 0 .11  0 0 0 0 .04  1.5 0 0 0 -.42"/></filter><rect width="1200" height="1200" filter="url(#wood)"/><path d="M0 296h1200M0 597h1200M0 899h1200" stroke="#26160b" stroke-width="4"/></svg>
<div class="sheet"><img src="data:image/png;base64,${sheet.toString('base64')}"></div><div class="light"></div>`;

if (import.meta.main) {
  const work = mkdtempSync(join(tmpdir(), 'pair-'));
  const out = join(import.meta.dirname, '../page');
  writeFileSync(join(work, 'receipt.html'), page(RECEIPT));
  execFileSync('soffice', [`-env:UserInstallation=file://${join(work, 'office')}`, '--headless', '--infilter=HTML (StarWriter)', '--convert-to', 'doc:MS Word 97', 'receipt.html'], { cwd: work, stdio: 'pipe' });
  copyFileSync(join(work, 'receipt.doc'), join(out, 'sample-receipt.doc'));
  const { chromium } = await import(process.env.BROWSER_KIT!);
  const browser = await chromium.launch();
  const shot = async (html: string, width: number, height: number, how: object) => {
    const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1.25 });
    await tab.setContent(html, { waitUntil: 'load' });
    return tab.screenshot(how) as Promise<Buffer>;
  };
  const sheet = (text: string[]) => page(text).replace('</style>', 'html{background:#fff}body{margin:1in 1in 0}</style>');
  const bill = await shot(sheet(BILL), 816, 808, {});
  await shot(onTheTable(bill), 1200, 1200, { path: join(out, 'sample-bill.jpg'), type: 'jpeg', quality: 72 });
  await shot(sheet(RECEIPT), 816, 700, { path: join(out, 'sample-receipt.jpg'), type: 'jpeg', quality: 80 });
  await browser.close();
}
