/**
 * e2e.ts: end-to-end browser test of the built client against the local harness.
 *
 *   npm run build && npm run test:e2e        (EDGE=path to override the browser)
 *
 * 1. Starts scripts/dev/local-server.ts on a spare port with a fixed DAY (steamvalley: swaps,
 *    rotations and a volcano hazard).
 * 2. Drives the installed Microsoft Edge through playwright-core (no browser download).
 * 3. Scenarios: desktop onboarding → daily → undo/redo → solve → results → archive/leaderboard
 *    → inspect → practice/reset → reload lock; progress resume; mobile touch solve + second
 *    discoverer. Each one plays real taps on projected island positions.
 * 4. Saves screenshots to tests/screenshots and fails on any assertion or page error.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { TUTORIAL_PUZZLE, dailyPuzzle } from '../../src/shared/puzzles/daily';
import { solve } from '../../src/shared/engine/solver';
import { initialState } from '../../src/shared/engine/sim';
import type { GeneratedPuzzle, Move } from '../../src/shared/engine/types';

// ── 1. Setup ────────────────────────────────────────────────────────────────
const ROOT = join(import.meta.dirname, '..', '..');
const SHOTS = join(ROOT, 'tests', 'screenshots');
const PORT = 5329;
const DAY = process.env.DAY ?? '2026-12-06';
const BASE = `http://localhost:${PORT}`;
const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
mkdirSync(SHOTS, { recursive: true });

type Snap = { mode: string; moves: number; solved: boolean; selected: number | null; puzzle: string };
const results: { name: string; ok: boolean; detail?: string }[] = [];
const pageErrors: string[] = [];

function check(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, ...(detail ? { detail } : {}) });
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` (${detail})` : ''}`);
}

function pathFor(p: GeneratedPuzzle): Move[] {
  const r = solve(p, initialState(p));
  if (!r.path) throw new Error(`no solution for ${p.id}`);
  return r.path;
}

async function startServer(): Promise<ChildProcess> {
  const proc = spawn(process.execPath, ['--import', 'tsx', 'scripts/dev/local-server.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DAY },
    stdio: 'pipe',
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/init`)).ok) return proc;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  proc.kill();
  throw new Error('local server did not start');
}

// ── 2. Page helpers ─────────────────────────────────────────────────────────
const snap = (page: Page) => page.evaluate(() => (window as unknown as { __fracture: { state(): Snap } }).__fracture.state());

async function newPage(browser: Browser, user: string, opts: { mobile?: boolean; skipTutorial?: boolean } = {}) {
  const ctx: BrowserContext = await browser.newContext({
    viewport: opts.mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    deviceScaleFactor: opts.mobile ? 2 : 1,
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    extraHTTPHeaders: { 'x-test-user': user },
    reducedMotion: 'no-preference',
  });
  if (opts.skipTutorial) await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${user}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${user}: console ${m.text()}`);
  });
  return page;
}

async function boot(page: Page, mode: string) {
  await page.goto(`${BASE}/game.html`);
  await page.waitForFunction((m) => (window as unknown as { __fracture?: { state(): Snap } }).__fracture?.state().mode === m, mode, { timeout: 30000 });
  await page.waitForTimeout(600);
}

async function tapSlot(page: Page, slot: number, touch: boolean) {
  const p = await page.evaluate((s) => (window as unknown as { __fracture: { project(s: number): { x: number; y: number } } }).__fracture.project(s), slot);
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(350);
}

/** Plays one move with real taps: select (if needed) then rotate or tap the destination. */
async function play(page: Page, m: Move, touch: boolean) {
  const from = m.t === 'rot' ? m.s : m.a;
  const before = (await snap(page)).moves;
  const sel = (await snap(page)).selected;
  if (sel !== from) {
    // Tapping another island while one is selected would swap them: deselect first.
    if (sel !== null) await page.keyboard.press('Escape');
    await tapSlot(page, from, touch);
  }
  if (m.t === 'rot') {
    if (touch) await page.tap('#rotate-btn');
    else await page.keyboard.press('r');
    await page.waitForTimeout(350);
  } else {
    await tapSlot(page, m.b, touch);
  }
  const after = (await snap(page)).moves;
  if (after !== before + 1) throw new Error(`move ${JSON.stringify(m)} did not register (${before} → ${after})`);
}

// ── 3. Scenarios ────────────────────────────────────────────────────────────
async function desktop(browser: Browser, daily: GeneratedPuzzle) {
  console.log('desktop · onboarding → daily → results → archive');
  const page = await newPage(browser, 'e2e_desktop');
  await boot(page, 'tutorial');
  check('tutorial starts for a new player', (await snap(page)).puzzle === 'tutorial');
  check('coach explains the first step', await page.isVisible('#coach'));
  await page.screenshot({ path: join(SHOTS, 'desktop-01-tutorial.png') });

  for (const m of pathFor(TUTORIAL_PUZZLE)) await play(page, m, false);
  await page.waitForFunction(() => (window as unknown as { __fracture: { state(): Snap } }).__fracture.state().mode === 'daily', null, { timeout: 15000 });
  check('tutorial hands over to the daily world', (await snap(page)).puzzle === daily.id, daily.id);
  check('par shown in HUD', (await page.textContent('#par-label'))?.includes(String(daily.par)) ?? false);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, 'desktop-02-daily.png') });

  const path = pathFor(daily);
  await play(page, path[0]!, false);
  await page.keyboard.press('z');
  await page.waitForTimeout(300);
  check('undo restores move count', (await snap(page)).moves === 0);
  await page.keyboard.press('y');
  await page.waitForTimeout(300);
  check('redo reapplies the move', (await snap(page)).moves === 1);

  for (const m of path.slice(1)) await play(page, m, false);
  await page.waitForSelector('#result:not([hidden])', { timeout: 15000 });
  await page.waitForTimeout(900);
  const score = await page.textContent('#result .score b');
  check('server-verified score shown', Number(score) >= 1000, `score ${score}`);
  check('flawless at par with no hints', (await page.textContent('#result'))?.includes('Flawless') ?? false);
  check('first discovery announced', (await page.textContent('#result'))?.includes('First discovery') ?? false);
  await page.screenshot({ path: join(SHOTS, 'desktop-03-result.png') });

  await page.click('#r-archive');
  await page.waitForSelector('#l-disc li');
  check('archive lists the discovery', (await page.textContent('#l-disc'))?.includes('e2e_desktop') ?? false);
  await page.click('#t-lead');
  check('leaderboard lists the player', (await page.textContent('#l-lead'))?.includes('u/e2e_desktop') ?? false);
  await page.screenshot({ path: join(SHOTS, 'desktop-04-archive.png') });
  await page.click('#a-close');
  check('closing the archive returns to the result card', await page.isVisible('#result'));

  await page.click('#r-archive');
  await page.waitForSelector('#l-disc li button');
  await page.click('#l-disc li button');
  await page.waitForTimeout(500);
  check('inspect loads a discovered configuration', (await snap(page)).mode === 'inspect');
  await page.click('#banner button');
  await page.waitForTimeout(500);
  check('back to practice from inspect', (await snap(page)).mode === 'practice');
  await page.keyboard.press('h');
  await page.waitForTimeout(1500);
  check('hint suggests a move (local solver in practice)', ((await page.textContent('#coach')) ?? '').startsWith('Hint:'));
  const swap = path.find((m): m is Extract<Move, { t: 'swap' }> => m.t === 'swap');
  if (swap) {
    await page.keyboard.press('Escape');
    const proj = (s: number) => page.evaluate((x) => (window as unknown as { __fracture: { project(s: number): { x: number; y: number } } }).__fracture.project(x), s);
    const [a, b] = [await proj(swap.a), await proj(swap.b)];
    const before = (await snap(page)).moves;
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    check('drag-and-drop moves an island', (await snap(page)).moves === before + 1);
  }
  await play(page, path[0]!, false);
  await page.click('#reset-btn');
  await page.waitForTimeout(400);
  check('reset clears practice moves', (await snap(page)).moves === 0);

  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __fracture?: { state(): Snap } }).__fracture?.state().mode === 'practice', null, { timeout: 30000 });
  check('reload after completion keeps the score locked (practice)', true);
  const fps = await page.evaluate(() => (window as unknown as { __fracture: { state(): { fps: number } } }).__fracture.state().fps);
  check('render loop running', fps > 0, `~${Math.round(fps)} fps in headless software GL; not a device measurement`);
  await page.context().close();
}

async function resume(browser: Browser, daily: GeneratedPuzzle) {
  console.log('resume · saved progress survives a reload');
  const page = await newPage(browser, 'e2e_resume', { skipTutorial: true });
  await boot(page, 'daily');
  await play(page, pathFor(daily)[0]!, false);
  await page.waitForTimeout(1800); // client saves 1.2 s after the last move
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __fracture?: { state(): Snap } }).__fracture?.state().mode === 'daily', null, { timeout: 30000 });
  check('in-progress moves restored from the server', (await snap(page)).moves === 1);
  await page.context().close();
}

async function mobile(browser: Browser, daily: GeneratedPuzzle) {
  console.log('mobile · touch solve, second discoverer');
  const page = await newPage(browser, 'e2e_mobile', { mobile: true, skipTutorial: true });
  await boot(page, 'daily');
  await page.screenshot({ path: join(SHOTS, 'mobile-01-daily.png') });
  const path = pathFor(daily);
  await tapSlot(page, path[0]!.t === 'rot' ? path[0]!.s : path[0]!.a, true);
  check('tap selects an island and shows its card', await page.isVisible('#info'));
  await page.screenshot({ path: join(SHOTS, 'mobile-02-selected.png') });
  for (const m of path) await play(page, m, true);
  await page.waitForSelector('#result:not([hidden])', { timeout: 15000 });
  await page.waitForTimeout(900);
  const text = (await page.textContent('#result')) ?? '';
  check('second solver credited to the first discoverer', text.includes('first found by u/e2e_desktop'));
  const box = await page.locator('#result .card').boundingBox();
  check('result card fits the phone viewport', !!box && box.y >= 0 && box.y + box.height <= 844, box ? `${Math.round(box.height)}px tall` : 'no box');
  await page.screenshot({ path: join(SHOTS, 'mobile-03-result.png') });
  await page.context().close();
}

// ── 4. Run ──────────────────────────────────────────────────────────────────
const server = await startServer();
let browser: Browser | null = null;
try {
  browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const daily = dailyPuzzle(DAY);
  console.log(`day ${DAY} · ${daily.id} · par ${daily.par}`);
  await desktop(browser, daily);
  await resume(browser, daily);
  await mobile(browser, daily);
} catch (e) {
  check('scenario completed', false, (e as Error).message.split('\n')[0]);
} finally {
  await browser?.close();
  server.kill();
}
const noise = pageErrors.filter((e) => !/GPU stall|WebGL-|swiftshader/i.test(e));
check('no page errors', noise.length === 0, noise.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed · screenshots in tests/screenshots`);
process.exit(failed.length ? 1 : 0);
