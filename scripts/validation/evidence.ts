/**
 * Evidence screenshots for the submission (docs/evidence/NN-*.png), from the local V2 build on 5417 in headless
 * Edge. Moves are played through the QA hook `__fracture.move`, which calls the same tryMove as the controls.
 * Usage: node --import tsx scripts/validation/evidence.ts
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import type { Move } from '../../src/shared/engine/types';
import { REALITIES, SIGNATURE } from '../../src/shared/puzzles/daily';
import { partnerOf, validateMove } from '../../src/shared/engine/moves';
import { initialState } from '../../src/shared/engine/sim';

const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = join(process.cwd(), 'docs', 'evidence');
mkdirSync(OUT, { recursive: true });
type Hooks = { __fracture: { openReality(id: string): void; move(m: Move): void; project(s: number): { x: number; y: number } } };

const shot = async (page: Page, name: string) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log('saved', name);
};
const open = (page: Page, id: string) => page.evaluate((x) => (window as unknown as Hooks).__fracture.openReality(x), id);
const move = async (page: Page, m: Move, wait = 900) => {
  await page.evaluate((x) => (window as unknown as Hooks).__fracture.move(x), m);
  await page.waitForTimeout(wait);
};
const quiet = (page: Page) => page.evaluate(() => ((document.getElementById('coach') as HTMLElement).hidden = true));

async function run() {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'x-test-user': `evidence_${Date.now()}` } });
  await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
  await ctx.addInitScript({ content: 'window.__name = (f) => f;' });
  const page = await ctx.newPage();
  await page.goto('http://localhost:5417/game.html');
  await page.waitForSelector('#home:not([hidden])', { timeout: 30000 });
  await page.waitForTimeout(1500);
  await shot(page, '01-home');

  // Signature challenge at the start, then the paradox forecast and the heat crossing the fracture.
  await page.click('#h-signature');
  await page.waitForTimeout(3000);
  await shot(page, '02-signature-challenge');
  await page.mouse.click(640, 120);
  for (const m of SIGNATURE.solution.slice(0, 3)) await move(page, m, 500);
  await page.waitForTimeout(800);
  // Butterfly Paradox: pressing T first shows what cooling each world would do to both.
  await page.keyboard.press('t');
  await page.waitForSelector('.forecast', { timeout: 5000 });
  await page.waitForTimeout(400);
  await shot(page, '11-butterfly-paradox-forecast');
  await page.click('.fc-cancel');
  await move(page, SIGNATURE.solution[3]!, 650);
  await shot(page, '03-two-connected-realities-heat-crossing');
  await page.keyboard.press('v');
  await page.keyboard.press('v');
  await page.waitForTimeout(600);
  await shot(page, '07-reality-vision-hazard-legend');
  await page.keyboard.press('v');
  await page.keyboard.press('v');
  for (const m of SIGNATURE.solution.slice(4)) await move(page, m, 300);
  await page.waitForSelector('#restore-text', { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await shot(page, '08-restoration-sequence');
  await page.waitForSelector('#result:not([hidden])', { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  await shot(page, '12-result-card');
  await page.click('#r-levels');
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('.archive')?.scrollIntoView());
  await page.waitForTimeout(300);
  await shot(page, '09-community-discovery-archive');
  await page.click('#m-home');
  await page.waitForTimeout(500);

  // Gravity Flip: the sweep the moment it is cast.
  const grav = REALITIES.find((l) => l.solution.some((m) => m.t === 'gravity'))!;
  await open(page, grav.id);
  await page.waitForTimeout(2500);
  await quiet(page);
  const gi = grav.solution.findIndex((m) => m.t === 'gravity');
  for (const m of grav.solution.slice(0, gi)) await move(page, m, 300);
  await page.waitForTimeout(600);
  await move(page, grav.solution[gi]!, 350);
  await shot(page, '04-gravity-flip');

  // Quantum bridge: a crystal linked to an island in the other reality.
  const link = REALITIES.find((l) => l.solution.some((m) => m.t === 'link'))!;
  await open(page, link.id);
  await page.waitForTimeout(2500);
  await quiet(page);
  for (const m of link.solution) await move(page, m, 300);
  await page.waitForTimeout(400);
  await shot(page, '05-quantum-bridge');
  await page.waitForTimeout(4000);
  await page.click('#r-home').catch(() => undefined);
  await page.waitForTimeout(500);

  // Entangled preview: dragging an island whose twin lives in the other reality.
  // First entangled level and drag where the twin can follow (checked with the engine's own validateMove).
  let pick: { id: string; from: number; to: number } | null = null;
  for (const l of REALITIES.filter((x) => (x.entangled ?? []).length)) {
    const st = initialState(l);
    for (let i = 0; i < l.islands.length && !pick; i++) {
      if (!partnerOf(l, i) || l.islands[i]!.fixed) continue;
      const from = st.slot[i]!;
      const r = l.slots.find((x) => x.id === from)!.r ?? 0;
      for (const sl of l.slots.filter((x) => (x.r ?? 0) === r && x.id !== from))
        if (!validateMove(l, st, { t: 'swap', a: from, b: sl.id })) {
          pick = { id: l.id, from, to: sl.id };
          break;
        }
    }
    if (pick) break;
  }
  if (!pick) throw new Error('no entangled drag where the twin can follow');
  await open(page, pick.id);
  await page.waitForTimeout(2500);
  await quiet(page);
  const proj = (s: number) => page.evaluate((x) => (window as unknown as Hooks).__fracture.project(x), s);
  const a = await proj(pick.from);
  const b = await proj(pick.to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.waitForTimeout(500);
  console.log('entangled drag', pick, await page.textContent('#drag-note').catch(() => ''));
  await shot(page, '06-entangled-preview');
  await page.mouse.up();
  await ctx.close();

  // Mobile: the signature challenge on a 390×844 phone viewport (emulated, not a device).
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-test-user': `evidence_m_${Date.now()}` } });
  await phone.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
  const mp = await phone.newPage();
  await mp.goto('http://localhost:5417/game.html');
  await mp.waitForSelector('#home:not([hidden])', { timeout: 30000 });
  await mp.waitForTimeout(1200);
  await mp.tap('#h-signature');
  await mp.waitForTimeout(3000);
  await mp.tap('body', { position: { x: 195, y: 300 } }).catch(() => undefined);
  await mp.waitForTimeout(600);
  await shot(mp, '10-mobile-390x844');
  await phone.close();
  await browser.close();
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
