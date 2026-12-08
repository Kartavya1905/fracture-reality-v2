/**
 * Devpost gallery screenshots (devpost-media/screenshots/NN_*.png) from the local V2 production build on 5417.
 * Headless Edge on the real GPU (ANGLE D3D11), 1200×800 CSS at device scale 1.5 = 1800×1200 PNG, so the game's
 * adaptive quality never steps down. Moves go through the QA hook `__fracture.move` (the same tryMove as the
 * controls); powers and Vision use their real keys. Run `npm run serve:local` first.
 * Usage: node --import tsx scripts/validation/devpost-media.ts [names...]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { Move } from '../../src/shared/engine/types';
import { REALITIES, SIGNATURE, dailyPuzzle } from '../../src/shared/puzzles/daily';
import { partnerOf, validateMove } from '../../src/shared/engine/moves';
import { initialState } from '../../src/shared/engine/sim';

const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'http://localhost:5417/game.html';
const OUT = join(process.cwd(), 'devpost-media', 'screenshots');
mkdirSync(OUT, { recursive: true });
const ONLY = new Set(process.argv.slice(2));
type Hooks = { __fracture: { orbit(deg: number): void; openReality(id: string): void; move(m: Move): void; project(s: number): { x: number; y: number }; state(): { fps: number; solved: boolean } } };

const shot = async (page: Page, name: string) => {
  if (ONLY.size && !ONLY.has(name)) return;
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log('saved', name, 'fps', await page.evaluate(() => (window as unknown as Hooks).__fracture.state().fps));
};
const move = async (page: Page, m: Move, wait = 700) => {
  await page.evaluate((x) => (window as unknown as Hooks).__fracture.move(x), m);
  await page.waitForTimeout(wait);
};
const open = async (page: Page, id: string) => {
  await page.evaluate((x) => (window as unknown as Hooks).__fracture.openReality(x), id);
  await page.waitForTimeout(3500);
};
const hideCoach = (page: Page) => page.evaluate(() => ((document.getElementById('coach') as HTMLElement).hidden = true));
const hideToasts = (page: Page) => page.evaluate(() => document.querySelectorAll<HTMLElement>('.toast').forEach((t) => (t.hidden = true)));

async function desktop(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1.5, extraHTTPHeaders: { 'x-test-user': 'playtester' } });
  await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
  await ctx.addInitScript({ content: 'window.__name = (f) => f;' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('PAGE ERROR', e.message));
  await page.goto(URL);
  await page.waitForSelector('#home:not([hidden])', { timeout: 30000 });
  await page.waitForTimeout(3000);
  await shot(page, '01_home_screen');

  // Today's daily (world #8 on 2026-12-08): two moves into its verified solution.
  const day = new Date().toISOString().slice(0, 10);
  const daily = dailyPuzzle(day) as unknown as { solution: Move[]; title: string };
  await page.click('#h-daily');
  await page.waitForTimeout(3500);
  await page.mouse.click(600, 90);
  for (const m of daily.solution.slice(0, 2)) await move(page, m, 900);
  await page.waitForTimeout(800);
  console.log('daily', day, daily.title);
  await shot(page, '02_daily_challenge');
  await page.goto(URL);
  await page.waitForSelector('#home:not([hidden])', { timeout: 30000 });
  await page.waitForTimeout(1500);

  // The Divided Kingdom: both realities, the paradox forecast, the lenses, restoration and the archive.
  await page.click('#h-signature');
  await page.waitForTimeout(3500);
  await page.mouse.click(600, 90);
  await page.waitForTimeout(600);
  await shot(page, '03_parallel_realities');
  for (const m of SIGNATURE.solution.slice(0, 3)) await move(page, m, 600);
  await page.waitForTimeout(800);
  await page.keyboard.press('t');
  await page.waitForSelector('.forecast', { timeout: 5000 });
  await page.waitForTimeout(500);
  await shot(page, '04_butterfly_paradox');
  await page.click('.fc-cancel');
  await page.waitForTimeout(400);
  // The Vision legend sits on the right: orbit a little so the Cryogenic world clears it.
  const ORBIT = Number(process.env.ORBIT ?? 18);
  await page.evaluate((d) => (window as unknown as Hooks).__fracture.orbit(d), ORBIT);
  await page.keyboard.press('Escape');
  await page.keyboard.press('v'); // Resource
  await page.waitForTimeout(1200);
  await shot(page, '08_resource_vision');
  await page.keyboard.press('v');
  await page.keyboard.press('v');
  await page.keyboard.press('v'); // back to Normal
  await page.evaluate((d) => (window as unknown as Hooks).__fracture.orbit(-d), ORBIT);
  await page.waitForTimeout(800);
  await move(page, SIGNATURE.solution[3]!, 650);
  await shot(page, '04b_heat_crossing');
  await page.waitForTimeout(1200);
  // Hazard Vision after cooling Ember: the heat woke Frost's vent, so its forest is burning (shown in red).
  await page.evaluate((d) => (window as unknown as Hooks).__fracture.orbit(d), ORBIT);
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.keyboard.press('v'); // Hazard
  await page.waitForTimeout(1200);
  await shot(page, '09_hazard_vision');
  await page.keyboard.press('v');
  await page.keyboard.press('v'); // back to Normal
  await page.evaluate((d) => (window as unknown as Hooks).__fracture.orbit(-d), ORBIT);
  await page.waitForTimeout(600);
  for (const m of SIGNATURE.solution.slice(4)) await move(page, m, 350);
  await page.waitForSelector('#restore-text', { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(1700);
  await shot(page, '10_world_restoration');
  await page.waitForSelector('#result:not([hidden])', { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(900);
  await shot(page, '10b_result_card');
  await page.click('#r-levels');
  await page.waitForTimeout(700);
  await page.evaluate(() => document.querySelector('.archive')?.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(400);
  await shot(page, '11_community_discoveries');
  await page.click('#m-home');
  await page.waitForTimeout(600);

  // Gravity Flip: the sweep the moment it is cast (mid-solution, so nothing is saved).
  const grav = REALITIES.find((l) => l.solution.some((m) => m.t === 'gravity'))!;
  await open(page, grav.id);
  await hideCoach(page);
  const gi = grav.solution.findIndex((m) => m.t === 'gravity');
  for (const m of grav.solution.slice(0, gi)) await move(page, m, 400);
  await page.waitForTimeout(700);
  await move(page, grav.solution[gi]!, 380);
  await hideToasts(page);
  console.log('gravity', grav.id, gi, '/', grav.solution.length);
  await shot(page, '05_gravity_flip');

  // Quantum Link: a crystal beaming into the other reality, captured before the level is finished.
  const link = REALITIES.find((l) => {
    const i = l.solution.findIndex((m) => m.t === 'link');
    return i >= 0 && i < l.solution.length - 1;
  }) ?? REALITIES.find((l) => l.solution.some((m) => m.t === 'link'))!;
  await open(page, link.id);
  await hideCoach(page);
  const li = link.solution.findIndex((m) => m.t === 'link');
  for (const m of link.solution.slice(0, li + 1)) await move(page, m, 400);
  await page.waitForTimeout(900);
  await hideToasts(page);
  console.log('link', link.id, li, '/', link.solution.length);
  await shot(page, '06_quantum_link');

  // Entanglement: dragging an island whose twin lives in the other reality (a drag the twin can follow).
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
  await hideCoach(page);
  const a = await page.evaluate((x) => (window as unknown as Hooks).__fracture.project(x), pick.from);
  const b = await page.evaluate((x) => (window as unknown as Hooks).__fracture.project(x), pick.to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 16 });
  await page.waitForTimeout(700);
  console.log('entangled', pick, await page.textContent('#drag-note').catch(() => ''));
  await shot(page, '07_entanglement');
  await page.mouse.up();
  await ctx.close();
}

async function phone(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, extraHTTPHeaders: { 'x-test-user': 'playtester_phone' } });
  await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
  await ctx.addInitScript({ content: 'window.__name = (f) => f;' });
  const mp = await ctx.newPage();
  await mp.goto(URL);
  await mp.waitForSelector('#home:not([hidden])', { timeout: 30000 });
  await mp.waitForTimeout(2000);
  await mp.tap('#h-signature');
  await mp.waitForTimeout(3500);
  await mp.tap('body', { position: { x: 195, y: 300 } }).catch(() => undefined);
  for (const m of SIGNATURE.solution.slice(0, 2)) await move(mp, m, 700);
  await mp.keyboard.press('Escape'); // deselect: the island card would cover the reality switcher
  await mp.waitForTimeout(900);
  await shot(mp, '12_mobile_gameplay');
  await ctx.close();
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  await desktop(browser);
  await phone(browser);
} finally {
  await browser.close();
}
