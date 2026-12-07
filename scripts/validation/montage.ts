/** Joins audit captures into one side-by-side image. Usage: montage.ts <out.png> <label=file.png>... */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const [out, ...items] = process.argv.slice(2);
const dir = join(process.cwd(), 'docs', 'audit');
const cells = items.map((it) => {
  const [label, file] = it.split('=');
  const b64 = readFileSync(join(dir, file!)).toString('base64');
  return `<figure><img src="data:image/png;base64,${b64}"><figcaption>${label}</figcaption></figure>`;
});
const html = `<body style="margin:0;background:#111;display:flex;gap:8px;padding:8px;font:600 18px system-ui;color:#eee">
<style>figure{margin:0;width:300px}img{width:300px;display:block;border-radius:6px}figcaption{padding:6px 2px}</style>${cells.join('')}</body>`;
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const page = await browser.newPage({ viewport: { width: 8 + items.length * 308, height: 700 } });
await page.setContent(html);
await page.screenshot({ path: join(dir, out!), fullPage: true, type: out!.endsWith('.jpg') ? 'jpeg' : 'png', quality: out!.endsWith('.jpg') ? 80 : undefined });
await browser.close();
console.log('saved', out);
