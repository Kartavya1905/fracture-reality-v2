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
import { ARCHITECT, CAMPAIGN, SURVIVAL, TUTORIAL_PUZZLE, dailyPuzzle } from '../../src/shared/puzzles/daily';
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

type Snap = { mode: string; moves: number; solved: boolean; selected: number | null; puzzle: string; home: boolean; board: number | null };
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
  await page.waitForTimeout(1500); // first frames compile shaders slowly under software GL
}

/** Returning players land on the home screen; the daily is its primary action. */
async function bootHome(page: Page) {
  await page.goto(`${BASE}/game.html`);
  await page.waitForSelector('#home:not([hidden]) #h-daily', { timeout: 30000 });
  await page.waitForTimeout(1200);
}
async function openDaily(page: Page) {
  await page.click('#h-daily');
  await page.waitForTimeout(500);
}

async function tapSlot(page: Page, slot: number, touch: boolean) {
  const p = await page.evaluate((s) => (window as unknown as { __fracture: { project(s: number): { x: number; y: number } } }).__fracture.project(s), slot);
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(350);
}

/** Plays one move the way a player does: tap to select, then Left/Right to turn or Move + tap the destination. */
async function play(page: Page, m: Move, touch: boolean) {
  const s0 = await snap(page);
  const before = s0.moves;
  if (m.t === 'wait') {
    await page.click('#wait-btn');
    await page.waitForTimeout(350);
    if ((await snap(page)).moves !== before + 1) throw new Error('wait did not register');
    return;
  }
  const from = m.t === 'rot' ? m.s : m.a;
  const sel = (await snap(page)).selected;
  if (sel !== from) await tapSlot(page, from, touch); // taps only select, even with another island selected
  if (m.t === 'rot') {
    if (touch) await page.tap(m.ccw ? '#rotl-btn' : '#rotate-btn');
    else await page.keyboard.press(m.ccw ? 'q' : 'r');
    await page.waitForTimeout(350);
  } else {
    if (touch) await page.tap('#move-btn');
    else await page.keyboard.press('m');
    await page.waitForTimeout(150);
    await tapSlot(page, m.b, touch);
  }
  const after = await snap(page);
  // A solving move may already have handed over to the next mode (tutorial → daily) under slow software GL.
  if (after.moves !== before + 1 && !after.solved && after.mode === s0.mode) throw new Error(`move ${JSON.stringify(m)} did not register (${before} → ${after.moves}, mode ${after.mode}, selected ${after.selected})`);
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
    const occupied = await page.evaluate(() => (window as unknown as { __fracture: { occupied(): number[] } }).__fracture.occupied());
    const other = occupied.find((s) => s !== swap.a)!;
    await tapSlot(page, swap.a, false);
    await tapSlot(page, other, false);
    const t = await snap(page);
    check('tapping a second island only moves the selection', t.moves === before && t.selected === other, `moves ${t.moves}, selected ${t.selected}, tapped ${other} of ${occupied.join(',')}, first ${swap.a}`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, 'desktop-05b-drag.png') });
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    check('dragging an island onto a spot moves it', (await snap(page)).moves === before + 1);
    await page.keyboard.press('z');
    await page.waitForTimeout(300);
    const box = (await page.locator('#scene').boundingBox())!;
    await page.mouse.move(box.x + 12, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + box.height / 2 + 30, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    check('dragging empty sky orbits without moving anything', (await snap(page)).moves === before);
    await tapSlot(page, swap.a, false);
    await page.click('#rotl-btn');
    await page.waitForTimeout(300);
    await page.click('#rotate-btn');
    await page.waitForTimeout(300);
    check('Left and Right buttons each turn the island', (await snap(page)).moves === before + 2);
    await page.click('#move-btn');
    check('Move button arms move mode', (await page.getAttribute('#move-btn', 'aria-pressed')) === 'true');
    await tapSlot(page, swap.b, false);
    check('Move then tap swaps the islands', (await snap(page)).moves === before + 3);
    check('move mode ends after the swap', (await page.getAttribute('#move-btn', 'aria-pressed')) !== 'true');
  }
  await play(page, path[0]!, false);
  await page.click('#reset-btn');
  await page.waitForTimeout(400);
  check('reset clears practice moves', (await snap(page)).moves === 0);

  await page.reload();
  await page.waitForSelector('#home:not([hidden]) #h-daily', { timeout: 30000 });
  check('returning player lands on the home screen with the daily first', ((await page.textContent('#h-daily')) ?? '').includes('Restored'));
  await page.waitForTimeout(900); // loading veil fades out
  await page.screenshot({ path: join(SHOTS, 'desktop-05-home.png') });
  await openDaily(page);
  check('reload after completion keeps the score locked (practice)', (await snap(page)).mode === 'practice');
  const fps = await page.evaluate(() => (window as unknown as { __fracture: { state(): { fps: number } } }).__fracture.state().fps);
  check('render loop running', fps > 0, `~${Math.round(fps)} fps in headless software GL; not a device measurement`);
  await page.context().close();
}

async function resume(browser: Browser, daily: GeneratedPuzzle) {
  console.log('resume · saved progress survives a reload');
  const page = await newPage(browser, 'e2e_resume', { skipTutorial: true });
  await bootHome(page);
  await openDaily(page);
  await play(page, pathFor(daily)[0]!, false);
  await page.waitForTimeout(1800); // client saves 1.2 s after the last move
  await page.reload();
  await bootHome(page);
  check('home offers Continue for a world in progress', ((await page.textContent('#h-daily')) ?? '').includes('Continue'));
  await openDaily(page);
  check('in-progress moves restored from the server', (await snap(page)).moves === 1);
  await page.context().close();
}

async function mobile(browser: Browser, daily: GeneratedPuzzle) {
  console.log('mobile · touch solve, second discoverer');
  const page = await newPage(browser, 'e2e_mobile', { mobile: true, skipTutorial: true });
  await bootHome(page);
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS, 'mobile-00-home.png') });
  const hb = await page.locator('#home .home-card').boundingBox();
  check('home screen fits the phone viewport', !!hb && hb.y >= 0 && hb.y + hb.height <= 844, hb ? `${Math.round(hb.height)}px tall` : 'no box');
  await openDaily(page);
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

async function modes(browser: Browser) {
  console.log('modes · campaign, survival, architect, my world');
  const page = await newPage(browser, 'e2e_modes', { skipTutorial: true });
  await bootHome(page);
  await page.click('#h-campaign');
  await page.waitForSelector('#menu .levels');
  check('campaign shows 6 chapters', (await page.locator('#menu .chapter').count()) === 6);
  check('only the first level is open', (await page.locator('#menu .levels button:not([disabled])').count()) === 1);
  await page.screenshot({ path: join(SHOTS, 'desktop-06-campaign.png') });
  await page.click('button[data-level="c1-1"]');
  await page.waitForTimeout(500);
  check('campaign level starts', (await snap(page)).puzzle === 'c1-1');
  for (const m of CAMPAIGN[0]!.solution) await play(page, m, false);
  await page.waitForSelector('#result:not([hidden]) .big-stars', { timeout: 15000 });
  const st = await page.locator('#result .big-stars .stars').textContent();
  check('stars awarded by the server', (st ?? '').startsWith('★★'), st ?? '');
  await page.screenshot({ path: join(SHOTS, 'desktop-07-level-result.png') });
  await page.click('#r-next');
  await page.waitForTimeout(500);
  check('next level opens after a win', (await snap(page)).puzzle === 'c1-2');
  for (const m of CAMPAIGN[1]!.solution) await play(page, m, false);
  await page.waitForSelector('#result:not([hidden]) .big-stars', { timeout: 15000 });
  check('a new My World fragment is granted every 2 levels', ((await page.textContent('#result')) ?? '').includes('New fragment'));

  await page.click('#r-home');
  await page.click('#h-challenges');
  const s = SURVIVAL[0]!;
  await page.click(`button[data-id="${s.id}"]`);
  await page.waitForTimeout(500);
  check('survival shows the Wait control', await page.isVisible('#wait-btn'));
  await page.screenshot({ path: join(SHOTS, 'desktop-08-survival.png') });
  for (const m of s.solution) await play(page, m, false);
  await page.waitForSelector('#result:not([hidden]) .big-stars', { timeout: 15000 });
  check('survival solved and scored', ((await page.textContent('#result')) ?? '').includes('Survival'));

  await page.click('#r-home');
  await page.click('#h-challenges');
  const a = ARCHITECT[0]!;
  await page.click(`button[data-id="${a.id}"]`);
  await page.waitForTimeout(500);
  for (const m of a.solution) await play(page, m, false);
  await page.screenshot({ path: join(SHOTS, 'desktop-09-architect.png') });
  await page.click('#finish-btn');
  await page.waitForSelector('#result:not([hidden]) .big-stars', { timeout: 15000 });
  check('architect optimum earns 3 stars', ((await page.locator('#result .big-stars .stars').textContent()) ?? '').startsWith('★★★'));
  await page.waitForTimeout(600);
  check('architect leaderboard lists the player', ((await page.textContent('#r-leaders')) ?? '').includes('e2e_modes'));

  await page.click('#r-home');
  await page.click('#h-world');
  await page.waitForSelector('#builder:not([hidden])');
  const n0 = (await snap(page)).board ?? 0;
  await page.click('#builder button[data-add="waterfall"]');
  await page.click('#builder button[data-add="forest"]');
  check('fragments placed in My World', (await snap(page)).board === n0 + 2);
  await page.screenshot({ path: join(SHOTS, 'desktop-10-my-world.png') });
  await page.waitForTimeout(1400); // debounced save
  await page.reload();
  await bootHome(page);
  check('My World persists on the server', ((await page.textContent('#h-world')) ?? '').includes(`${n0 + 2} placed`));
  await page.context().close();
}

async function community(browser: Browser) {
  console.log('community · build → validate → publish → another player solves');
  const maker = await newPage(browser, 'e2e_maker', { skipTutorial: true });
  await bootHome(maker);
  await maker.click('#h-community');
  await maker.waitForSelector('#c-create');
  await maker.click('#c-create');
  await maker.waitForSelector('#builder:not([hidden])');
  for (const t of ['waterfall', 'forest', 'desert']) await maker.click(`#builder button[data-add="${t}"]`);
  // Waterfall (slot 0) pours south; turn it east so water runs through the forest to the oasis.
  await maker.keyboard.press('Escape');
  await tapSlot(maker, 0, false);
  await maker.keyboard.press('q'); // one counter-clockwise turn = three clockwise
  await maker.waitForTimeout(250);
  await maker.screenshot({ path: join(SHOTS, 'desktop-11-editor.png') });
  await maker.click('#b-next');
  await maker.waitForSelector('#e-title');
  await maker.fill('#e-title', 'E2E Oasis');
  await maker.click('#e-go');
  await maker.waitForTimeout(800);
  check('editor scrambles into a verified test puzzle', (await snap(maker)).mode === 'test', ((await maker.textContent('#e-msg').catch(() => '')) ?? '').slice(0, 80));
  await maker.click('#banner button');
  await maker.waitForSelector('#menu button[data-cp]', { timeout: 10000 });
  check('published puzzle appears in the library', ((await maker.textContent('#menu')) ?? '').includes('E2E Oasis'));
  await maker.screenshot({ path: join(SHOTS, 'desktop-12-community.png') });
  await maker.context().close();

  const player = await newPage(browser, 'e2e_player', { mobile: true, skipTutorial: true });
  await bootHome(player);
  await player.tap('#h-community');
  await player.waitForSelector('#menu button[data-cp]');
  const id = await player.getAttribute('#menu button[data-cp]', 'data-cp');
  await player.tap('#menu button[data-cp]');
  await player.waitForTimeout(600);
  const entry = (await (await fetch(`${BASE}/api/community/${id}`)).json()) as { puzzle: GeneratedPuzzle };
  for (const m of pathFor(entry.puzzle)) await play(player, m, true);
  await player.waitForSelector('#result:not([hidden]) #r-sol', { timeout: 15000 });
  await player.waitForTimeout(600);
  check('community solve recorded as a new solution', ((await player.textContent('#result')) ?? '').includes('New solution'));
  await player.tap('#r-sol');
  await player.waitForSelector('#r-sols li button');
  check('solutions are explorable after solving', (await player.locator('#r-sols li').count()) >= 1);
  await player.screenshot({ path: join(SHOTS, 'mobile-04-community-result.png') });
  await player.context().close();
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
  await modes(browser);
  await community(browser);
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
