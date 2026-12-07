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
import { ARCHITECT, CAMPAIGN, REALITIES, SIGNATURE, SURVIVAL, TUTORIAL_PUZZLE, dailyPuzzle } from '../../src/shared/puzzles/daily';
import { solve } from '../../src/shared/engine/solver';
import { initialState } from '../../src/shared/engine/sim';
import type { GeneratedPuzzle, Move } from '../../src/shared/engine/types';

// ── 1. Setup ────────────────────────────────────────────────────────────────
const ROOT = join(import.meta.dirname, '..', '..');
const SHOTS = join(ROOT, 'tests', 'screenshots');
const PORT = 5429;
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
  check('a touch unlocks audio on mobile', ['running', 'suspended'].includes((await au(page)).state), (await au(page)).state);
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

// ── Audio ───────────────────────────────────────────────────────────────────
type Em = { key: string; type: string | null; dist: number; gain: number; est: number; pan: number; norm: number; y: number; pos: { x: number; z: number }; root: { x: number; z: number } | null; layers: Record<string, number> };
type Au = { state: string; muted: boolean; scene: string; settings: Record<string, number | boolean>; buses: Record<string, number>; master: number; buffers: number; nodes: number; voices: number; counts: Record<string, number>; emitters: Em[] };
const au = (page: Page) => page.evaluate(() => (window as unknown as { __fracture: { audio(): Au } }).__fracture.audio());
const fx = <T>(page: Page, name: string) => page.evaluate((n) => (window as unknown as { __fracture: Record<string, () => unknown> }).__fracture[n]!() as T, name);
/** Polls the audio state for up to 2 s: AudioContext.resume() is async and slow under CPU load. */
const auState = async (page: Page, want: string) => {
  for (let i = 0; i < 20; i++) {
    const st = (await au(page)).state;
    if (st === want) return st;
    await page.waitForTimeout(100);
  }
  return (await au(page)).state;
};
const cnt = async (page: Page, k: string) => (await au(page)).counts[k] ?? 0;
const islands = (a: Au) => a.emitters.filter((e) => e.key.startsWith('i:'));

/** Orbits the camera by dragging empty sky (a real pointer gesture), then waits for damping to settle. Returns the turn in degrees. */
async function orbit(page: Page, dx: number, hookDeg?: number): Promise<number> {
  const ear = async () => (await page.evaluate(() => (window as unknown as { __fracture: { audio(): { ear: { x: number; z: number } } } }).__fracture.audio().ear));
  const e0 = await ear();
  if (hookDeg !== undefined) await page.evaluate((d) => (window as unknown as { __fracture: { orbit(d: number): void } }).__fracture.orbit(d), hookDeg);
  else if (dx) {
    const x0 = dx > 0 ? 70 : 1210;
    await page.mouse.move(x0, 560);
    await page.mouse.down();
    await page.mouse.move(x0 + dx, 560, { steps: 24 });
    await page.mouse.up();
  }
  let prev = e0;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(250);
    const e = await ear();
    if (Math.hypot(e.x - prev.x, e.z - prev.z) < 0.004) break;
    prev = e;
  }
  const e1 = await ear();
  const c = await page.evaluate(() => {
    const em = (window as unknown as { __fracture: { audio(): { emitters: { root: { x: number; z: number } | null }[] } } }).__fracture.audio().emitters.filter((x) => x.root);
    return { x: em.reduce((a, x) => a + x.root!.x, 0) / em.length, z: em.reduce((a, x) => a + x.root!.z, 0) / em.length };
  });
  const a0 = Math.atan2(e0.z - c.z, e0.x - c.x);
  const a1 = Math.atan2(e1.z - c.z, e1.x - c.x);
  return Math.abs(((((a1 - a0) * 180) / Math.PI + 540) % 360) - 180);
}

async function audioScenario(browser: Browser, daily: GeneratedPuzzle) {
  console.log('audio · unlock, spatial mix, interactions, settings, lifecycle');
  const page = await newPage(browser, 'e2e_audio', { skipTutorial: true });
  await bootHome(page);
  check('silent until the player taps (no AudioContext)', (await au(page)).state === 'locked');
  await openDaily(page);
  await page.waitForFunction(() => (window as unknown as { __fracture: { audio(): Au } }).__fracture.audio().voices > 3, null, { timeout: 20000 });
  let a = await au(page);
  check('first tap starts audio and the world sounds', a.state === 'running' && a.scene === 'play', `${a.state}, ${a.voices} voices, ${a.buffers} buffers`);
  check('one body emitter per island, no duplicates', islands(a).length === daily.islands.length && new Set(a.emitters.map((e) => e.key)).size === a.emitters.length);
  const types = daily.islands.map((i) => i.type);
  const dupes = types.filter((t, i) => types.indexOf(t) !== i);
  check('duplicate island types share loudness (1/√n)', islands(a).every((e) => Math.abs(e.norm - 1 / Math.sqrt(types.filter((t) => t === e.type).length)) < 0.01), dupes.length ? `dupes: ${[...new Set(dupes)].join(',')}` : 'no duplicates today');

  // Spatial: half an orbit swaps left and right and the near/far order (after the intro camera settles).
  await orbit(page, 0, 0); // a programmatic orbit also stops the automatic camera refit
  const before = islands(await au(page));
  const near = before.reduce((m, e) => (e.dist < m.dist ? e : m));
  const far = before.reduce((m, e) => (e.dist > m.dist ? e : m));
  const turn = await orbit(page, 0, 180);
  const after = islands(await au(page));
  const by = (k: string) => after.find((e) => e.key === k)!;
  const sided = before.filter((e) => Math.abs(e.pan) > 0.12);
  const flipped = sided.filter((e) => Math.sign(by(e.key).pan) !== Math.sign(e.pan)).length;
  check('orbiting half a turn swaps left and right', turn > 150 && sided.length > 0 && flipped / sided.length >= 0.75, `turned ${turn.toFixed(0)}°, ${flipped}/${sided.length} flipped`);
  check('the nearest island gets quieter, the farthest louder', by(near.key).gain < near.gain && by(far.key).gain > far.gain && by(far.key).dist < by(near.key).dist, `${near.type} ${near.gain}→${by(near.key).gain}, ${far.type} ${far.gain}→${by(far.key).gain}`);
  const wf = before.find((e) => e.type === 'waterfall');
  const vo = before.find((e) => e.type === 'volcano');
  if (wf && vo) check('waterfall vs volcano levels reverse with the view', Math.sign(wf.gain - vo.gain) !== Math.sign(by(wf.key).gain - by(vo.key).gain) || Math.abs(wf.gain - vo.gain) < 0.02);
  const mean = (l: Em[]) => l.reduce((s2, e) => s2 + e.gain, 0) / l.length;
  const m0 = mean(after);
  await page.mouse.move(640, 400);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -240);
  await page.waitForTimeout(1500);
  check('zooming in brings the world closer (louder)', mean(islands(await au(page))) > m0 * 1.08, `${m0.toFixed(3)} → ${mean(islands(await au(page))).toFixed(3)}`);
  const terr = after.filter((e) => e.y > 7);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 240);
  await page.waitForTimeout(1500);
  await orbit(page, 0, 180); // back to the opening view for the taps below
  if (terr.length) check('terrace islands sit higher in the sound field', terr.every((e) => e.y > Math.min(...after.map((x) => x.y)) + 5));

  // Interactions
  const path = pathFor(daily);
  const first = path.find((m) => m.t !== 'wait')!;
  const slot = first.t === 'rot' ? first.s : first.a;
  await page.keyboard.press('Escape');
  const s0 = await cnt(page, 'select');
  await tapSlot(page, slot, false);
  await tapSlot(page, slot, false);
  check('selecting plays one click (re-tapping does not repeat it)', (await cnt(page, 'select')) === s0 + 1);
  const r0 = await cnt(page, 'rotate');
  const spread = (l: Em[]) => Math.max(...l.filter((e) => e.root).map((e) => Math.hypot(e.pos.x - e.root!.x, e.pos.z - e.root!.z)));
  const onIsland = (l: Em[]) => spread(l) < 7;
  await page.keyboard.press('r');
  await page.waitForTimeout(700);
  check('a turn plays grind + lock once', (await cnt(page, 'rotate')) === r0 + 1 && (await cnt(page, 'lock')) >= 1);
  const worst = (await au(page)).emitters.filter((e) => e.root).sort((p, q) => Math.hypot(q.pos.x - q.root!.x, q.pos.z - q.root!.z) - Math.hypot(p.pos.x - p.root!.x, p.pos.z - p.root!.z))[0]!;
  check('emitters stay on their islands through a turn', onIsland((await au(page)).emitters), `max offset ${spread((await au(page)).emitters).toFixed(1)} (${worst.key} ${worst.type} at ${JSON.stringify(worst.pos)} root ${JSON.stringify(worst.root)})`);
  await page.keyboard.press('z');
  await page.waitForTimeout(300);
  check('undo has its own sound', (await cnt(page, 'undo')) === 1);
  await page.keyboard.press('y');
  await page.waitForTimeout(300);
  check('redo has its own sound', (await cnt(page, 'redo')) === 1 && (await cnt(page, 'rotate')) === r0 + 1);
  await page.keyboard.press('z');
  await page.waitForTimeout(300);
  const fixed = await fx<number[]>(page, 'fixed');
  const movable = (await fx<number[]>(page, 'occupied')).filter((x) => !fixed.includes(x));
  if (fixed.length && movable.length) {
    await tapSlot(page, movable[0]!, false);
    await page.keyboard.press('m');
    await tapSlot(page, fixed[0]!, false);
    check('an invalid move gives one muted knock', (await cnt(page, 'invalid')) === 1);
  }
  const swap = path.find((m): m is Extract<Move, { t: 'swap' }> => m.t === 'swap');
  if (swap) {
    const pr = (x: number) => page.evaluate((v) => (window as unknown as { __fracture: { project(s: number): { x: number; y: number } } }).__fracture.project(v), x);
    const [pa, pb] = [await pr(swap.a), await pr(swap.b)];
    const p0 = await cnt(page, 'pickup');
    const posBefore = islands(await au(page));
    await page.mouse.move(pa.x, pa.y);
    await page.mouse.down();
    await page.mouse.move(pb.x, pb.y, { steps: 14 });
    await page.mouse.up();
    await page.waitForTimeout(900);
    check('drag: one lift on pickup, one snap on landing', (await cnt(page, 'pickup')) === p0 + 1 && (await cnt(page, 'snap')) >= 1);
    const posAfter = islands(await au(page));
    const moved = posAfter.filter((e) => {
      const was = posBefore.find((x) => x.key === e.key)!;
      return Math.hypot(e.pos.x - was.pos.x, e.pos.z - was.pos.z) > 6;
    });
    check('a moved island carries its emitter to the new slot', moved.length >= 1 && onIsland(posAfter), `${moved.length} moved`);
    await page.keyboard.press('z');
    await page.waitForTimeout(300);
  }
  await page.keyboard.press('h');
  await page.waitForTimeout(1500);
  check('hint chime', (await cnt(page, 'hint')) === 1);

  // Solve: environmental layers change, chain cues and exactly one flourish, no clipping.
  const layersBefore = JSON.stringify((await au(page)).emitters.map((e) => e.layers));
  const linksBefore = (await au(page)).emitters.filter((e) => e.key.startsWith('l:')).length;
  if (await page.isEnabled('#reset-btn')) await page.click('#reset-btn');
  await page.waitForTimeout(400);
  for (const m of path) await play(page, m, false);
  await page.waitForSelector('#result:not([hidden])', { timeout: 15000 });
  let peak = 0;
  for (let i = 0; i < 12; i++) {
    peak = Math.max(peak, await fx<number>(page, 'peak'));
    await page.waitForTimeout(150);
  }
  a = await au(page);
  check('restored world sounds different (simulation-driven layers)', JSON.stringify(a.emitters.map((e) => e.layers)) !== layersBefore);
  check('flowing water and bridges get their own emitters', a.emitters.filter((e) => e.key.startsWith('l:')).length >= linksBefore);
  check('connections confirmed by sound', (await cnt(page, 'connect')) > 0);
  check('exactly one completion flourish', (await cnt(page, 'complete')) === 1);
  check('no clipping at the output, all sources playing', peak > 0.001 && peak < 1, `peak ${peak.toFixed(3)}, ${a.voices} voices`);
  check('voice limit respected', a.voices <= 28, `${a.voices}`);
  await page.evaluate(() => ((document.getElementById('result') as HTMLElement).hidden = true));

  // Settings: mute, volumes, persistence.
  await page.click('#mute-btn');
  await page.waitForTimeout(300);
  a = await au(page);
  check('mute silences and suspends audio', a.muted && a.state === 'suspended' && a.master === 0, `${a.state} master ${a.master}`);
  await page.click('#mute-btn');
  check('unmute resumes', (await auState(page, 'running')) === 'running');
  await page.click('#settings-btn');
  await page.locator('#vol-env').fill('0');
  await page.locator('#vol-master').fill('55');
  await page.waitForTimeout(200);
  a = await au(page);
  check('world-sound slider drives its bus; master slider drives master', a.buses.env === 0 && Math.abs(a.master - 0.55) < 0.05, `env ${a.buses.env}, master ${a.master}`);
  await page.locator('#vol-env').fill('25');
  await page.click('#settings-btn');
  await page.reload();
  await page.waitForSelector('#home:not([hidden])', { timeout: 30000 });
  a = await au(page);
  check('volume settings persist across reloads', a.settings.env === 0.25 && a.settings.master === 0.55 && a.state === 'locked');
  await openDaily(page);
  await page.waitForTimeout(800);

  // Lifecycle: hidden tab suspends, visible resumes; level changes rebuild without leaks.
  const setVis = (v: string) => page.evaluate((st) => {
    Object.defineProperty(document, 'visibilityState', { value: st, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, v);
  await setVis('hidden');
  await page.waitForTimeout(400);
  check('hidden tab suspends audio', (await au(page)).state === 'suspended');
  await setVis('visible');
  check('returning resumes audio', (await auState(page, 'running')) === 'running');
  const n0 = await au(page);
  for (let i = 0; i < 3; i++) {
    await page.click('#home-btn');
    await page.waitForSelector('#home:not([hidden])');
    check(`menu keeps only the atmosphere (${i + 1})`, (await au(page)).scene === 'menu');
    await page.click('#h-campaign');
    await page.waitForSelector('#menu button[data-level]');
    await page.click('#menu button[data-level]');
    await page.waitForTimeout(700);
    const c = await au(page);
    check(`level change rebuilds emitters (${i + 1})`, islands(c).length === (await page.evaluate(() => (window as unknown as { __fracture: { occupied(): number[] } }).__fracture.occupied().length)) && c.scene === 'play');
    await page.click('#home-btn');
    await page.waitForSelector('#home:not([hidden])');
    await page.click('#h-daily');
    await page.waitForTimeout(700);
  }
  const n1 = await au(page);
  check('no audio node leak after repeated level loads', n1.emitters.length === n0.emitters.length && Math.abs(n1.nodes - n0.nodes) <= 8, `nodes ${n0.nodes} → ${n1.nodes}`);
  const fps = await page.evaluate(() => (window as unknown as { __fracture: { state(): { fps: number } } }).__fracture.state().fps);
  check('render loop keeps running with audio on', fps > 20, `~${fps} fps headless software GL (not a device measurement)`);
  await page.context().close();

  // No Web Audio at all: the game still plays.
  const bare = await newPage(browser, 'e2e_noaudio', { skipTutorial: true });
  await bare.addInitScript(() => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
  });
  await bootHome(bare);
  await openDaily(bare);
  await play(bare, path[0]!, false);
  check('without Web Audio the game still plays', (await au(bare)).state === 'unsupported' && (await snap(bare)).moves === 1);
  await bare.context().close();
}

/** A level finished while the server refuses saves is kept, opens the next level, and syncs later. */
async function failedSave(browser: Browser) {
  console.log('saves · server down at level end, then sync');
  const page = await newPage(browser, 'e2e_saves', { skipTutorial: true });
  let refused = 0;
  await page.route('**/api/level', (r) => {
    refused++;
    return r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ status: 'error', message: 'Server busy' }) });
  });
  await bootHome(page);
  await page.click('#h-campaign');
  await page.click('button[data-level="c1-1"]');
  await page.waitForTimeout(500);
  for (const m of CAMPAIGN[0]!.solution) await play(page, m, false);
  await page.waitForSelector('#result:not([hidden]) .big-stars', { timeout: 15000 });
  check('save was attempted and refused', refused >= 1, `${refused} refused`);
  check('result says it is kept on the device', await page.isVisible('#result .sync-note'));
  check('Next level is enabled after a refused save', await page.isEnabled('#r-next'));
  await page.click('#r-next');
  await page.waitForTimeout(500);
  check('Next level opens c1-2', (await snap(page)).puzzle === 'c1-2');
  await page.click('#home-btn');
  await page.click('#h-campaign');
  await page.waitForSelector('#menu .levels');
  check('campaign menu keeps the finished level', await page.isEnabled('button[data-level="c1-2"]'));
  const server = () => page.evaluate(async () => (await (await fetch('/api/profile')).json()) as { levels: Record<string, unknown> });
  check('server does not have it yet', !(await server()).levels['c1-1']);

  await page.unroute('**/api/level');
  await bootHome(page); // a reload replays the queue
  await page.waitForFunction(() => localStorage.getItem('fracture:pending@e2e_saves') === '[]', null, { timeout: 15000 });
  check('queued result reaches the server after reload', !!(await server()).levels['c1-1']);
  await page.click('#h-campaign');
  await page.waitForSelector('#menu .levels');
  check('progress still shown after sync', await page.isEnabled('button[data-level="c1-2"]'));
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

/** Two-reality moves, played the way a player does: number keys pick the reality, power keys fire powers. */
async function playReality(page: Page, p: GeneratedPuzzle, m: Move) {
  const show = async (slot: number | null) => {
    const r = slot === null ? null : (p.slots.find((s) => s.id === slot)!.r ?? 0);
    await page.keyboard.press(r === null ? '0' : String(r + 1));
    await page.waitForTimeout(750); // camera glide
  };
  const before = (await snap(page)).moves;
  if (m.t === 'gravity' || m.t === 'thermal') {
    await show(p.slots.find((s) => (s.r ?? 0) === m.r)!.id);
    await page.keyboard.press(m.t === 'gravity' ? 'g' : 't');
  } else if (m.t === 'rewind') await page.keyboard.press('b');
  else if (m.t === 'link') {
    await show(m.a);
    if ((await snap(page)).selected !== m.a) await tapSlot(page, m.a, false);
    await page.keyboard.press('l');
    await page.waitForTimeout(750);
    await tapSlot(page, m.b, false);
  } else if (m.t === 'phase') {
    await show(m.a);
    if ((await snap(page)).selected !== m.a) await tapSlot(page, m.a, false);
    await page.keyboard.press('p');
    await page.waitForTimeout(750);
    await tapSlot(page, m.b, false);
  } else {
    await show(m.t === 'rot' ? m.s : m.t === 'swap' ? m.a : null);
    return play(page, m, false);
  }
  await page.waitForTimeout(350);
  const after = await snap(page);
  if (after.moves !== before + 1 && !after.solved) throw new Error(`reality move ${JSON.stringify(m)} did not register`);
}

async function realities(browser: Browser) {
  console.log('realities · expansion menu → two-reality levels → powers → discoveries');
  const page = await newPage(browser, 'e2e_realities', { skipTutorial: true });
  await bootHome(page);
  await page.click('#h-realities');
  await page.waitForSelector('#menu .levels');
  check('realities menu shows 6 chapters', (await page.locator('#menu .chapter').count()) === 6);
  check('secret discoveries are listed', (await page.locator('#menu .list li').count()) === 6);
  await page.screenshot({ path: join(SHOTS, 'desktop-11-realities-menu.png') });
  for (const [k, l] of REALITIES.slice(0, 5).entries()) {
    if (k === 0) await page.click(`button[data-level="${l.id}"]`);
    else {
      await page.click('#r-next');
    }
    await page.waitForTimeout(600);
    check(`${l.id} starts`, (await snap(page)).puzzle === l.id);
    if (k === 0) {
      check('reality switcher is shown', await page.isVisible('#realm-chips'));
      check('switcher has a chip per reality, Both and Vision', (await page.locator('#realm-chips button').count()) === 4);
      await page.keyboard.press('2');
      await page.waitForTimeout(800);
      check('second reality becomes active', ((await page.getAttribute('#realm-chips button[data-r="1"]', 'aria-pressed')) ?? '') === 'true');
      await page.screenshot({ path: join(SHOTS, 'desktop-12-reality-two.png') });
      await page.keyboard.press('v');
      check('Vision cycles to Resource', ((await page.textContent('#vision-btn')) ?? '').includes('Resource'));
      await page.keyboard.press('v');
      await page.keyboard.press('v');
      await page.keyboard.press('v');
      await page.keyboard.press('1');
      await page.waitForTimeout(800);
    }
    if (k === 4) {
      check('power buttons show charges', (await page.locator('#realm-powers button').count()) >= 1);
      await page.screenshot({ path: join(SHOTS, 'desktop-13-reality-powers.png') });
    }
    for (const m of l.solution) await playReality(page, l, m);
    await page.waitForSelector('#result:not([hidden]) .big-stars', { timeout: 15000 });
    const st = await page.locator('#result .big-stars .stars').textContent();
    check(`${l.id} earns 3 stars at par from the server`, (st ?? '').startsWith('★★★'), st ?? '');
    if (k === 0) await page.screenshot({ path: join(SHOTS, 'desktop-14-reality-result.png') });
  }
  check('chapter 2 opened after 3 of 4', (await snap(page)).puzzle === REALITIES[4]!.id);
  await page.click('#r-home');
  check('home counts restored reality levels', ((await page.textContent('#h-realities')) ?? '').includes(`5/${REALITIES.length}`));
  // Every other power, played through the real controls (opened with the QA hook; locked levels are not saved).
  const phased = REALITIES.find((x) => x.solution.some((m) => m.t === 'phase'))?.id;
  for (const id of ['r3-1', 'r4-1', 'r5-1', 'r6-1', ...(phased ? [phased] : [])]) {
    const l = REALITIES.find((x) => x.id === id);
    if (!l) continue;
    await page.evaluate((x) => (window as unknown as { __fracture: { openReality(id: string): void } }).__fracture.openReality(x), id);
    await page.waitForTimeout(700);
    const kinds = [...new Set(l.solution.map((m) => m.t))].join('+');
    for (const m of l.solution) await playReality(page, l, m);
    await page.waitForTimeout(400);
    check(`${id} solved through the controls (${kinds})`, (await snap(page)).solved);
    if (id === 'r4-1') await page.screenshot({ path: join(SHOTS, 'desktop-15-entangled.png') });
    await page.click('#r-home').catch(() => undefined);
    if (!(await page.isVisible('#home'))) await page.click('#home-btn');
  }
  // Tiers: from a steep camera the upper island (r3-1 slot 24 sits on slot 20) turns see-through,
  // taps reach the lower island through it, and the ghost itself stays selectable.
  type Qa = { openReality(id: string): void; tilt(d: number): void; ghosts(): { ghosts: number[] }; project(s: number): { x: number; y: number } | null };
  await page.evaluate(() => (window as unknown as { __fracture: Qa }).__fracture.openReality('r3-1'));
  await page.waitForTimeout(900);
  await page.keyboard.press('2');
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window as unknown as { __fracture: Qa }).__fracture.tilt(64));
  await page.waitForTimeout(600);
  const g = await page.evaluate(() => (window as unknown as { __fracture: Qa }).__fracture.ghosts());
  check('steep view ghosts the upper tier', g.ghosts.includes(24), JSON.stringify(g));
  for (const slot of [20, 24]) {
    const pt = await page.evaluate((sl) => (window as unknown as { __fracture: Qa }).__fracture.project(sl), slot);
    if (pt) await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(300);
    check(`tap selects slot ${slot} ${slot === 20 ? 'through the ghost' : 'on the ghost'}`, (await snap(page)).selected === slot, `selected ${(await snap(page)).selected}`);
  }
  await page.screenshot({ path: join(SHOTS, 'desktop-16-tier-ghost.png') });
  await page.context().close();
}

/**
 * The signature challenge, played the way a newcomer would from the home screen, including the paradox:
 * the forecast must warn that cooling Ember burns Frost's forest, the player turns Frost's vent first, then commits.
 * With RECORD=1 the run is saved as a video (docs/evidence).
 */
async function signature(browser: Browser) {
  console.log('signature · home hero → forecast warns → protect Frost → cool Ember → restored at par');
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    extraHTTPHeaders: { 'x-test-user': 'e2e_signature' },
    ...(process.env.RECORD === '1' ? { recordVideo: { dir: join(ROOT, 'docs', 'evidence'), size: { width: 1280, height: 800 } } } : {}),
  });
  await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`signature: ${e.message}`));
  await bootHome(page);
  check('home leads with the signature challenge', (await page.locator('#home .daily').first().getAttribute('id')) === 'h-signature');
  await page.click('#h-signature');
  await page.waitForTimeout(1500);
  check('signature starts with both worlds in view', (await snap(page)).puzzle === SIGNATURE.id && ((await page.getAttribute('#realm-chips button[data-r="all"]', 'aria-pressed')) ?? '') === 'true');
  await page.screenshot({ path: join(SHOTS, 'desktop-17-signature-start.png') });
  await page.mouse.click(640, 120); // dismiss the short intro
  const p = SIGNATURE;
  for (const m of [{ t: 'rot', s: 3, ccw: true }, { t: 'rot', s: 21 }, { t: 'swap', a: 21, b: 22 }] as Move[]) await playReality(page, p, m);
  await page.keyboard.press('0');
  await page.waitForTimeout(700);
  await page.keyboard.press('t');
  await page.waitForTimeout(400);
  const warn = (await page.textContent('#coach')) ?? '';
  check('forecast shows both worlds before committing', warn.includes('Infernal') && warn.includes('Cryogenic') && warn.includes('heat lands here'));
  const coolEmber = warn.slice(warn.indexOf('Cool Infernal'), warn.indexOf('Cool Cryogenic'));
  check('forecast warns: cooling Ember thaws Frost but burns its forest', coolEmber.includes('spring thaws') && coolEmber.includes('Forest burns'), coolEmber.slice(0, 300));
  await page.hover('.fc-opt[data-r="0"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, 'desktop-18-paradox-forecast.png') });
  await page.click('.fc-cancel');
  check('forecast commits nothing until chosen', (await snap(page)).moves === 3);
  await playReality(page, p, { t: 'rot', s: 23 });
  await page.keyboard.press('0');
  await page.waitForTimeout(700);
  await page.keyboard.press('t');
  await page.waitForTimeout(300);
  const safe = (await page.textContent('#coach')) ?? '';
  const coolEmber2 = safe.slice(safe.indexOf('Cool Infernal'), safe.indexOf('Cool Cryogenic'));
  check('with the vent turned away, Frost no longer burns', coolEmber2.includes('spring thaws') && !coolEmber2.includes('burns'), coolEmber2.slice(0, 300));
  await page.click('.fc-opt[data-r="0"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(SHOTS, 'desktop-19-heat-crossing.png') });
  await page.waitForTimeout(1200);
  check('the heat crossed: Ember cooled, Frost spring thawed', (await snap(page)).moves === 5);
  await page.keyboard.press('v');
  await page.waitForTimeout(300);
  const resLegend = (await page.textContent('#vision-legend')) ?? '';
  check('Resource Vision legend reads alive counts and shortfalls in words', (await page.isVisible('#vision-legend')) && resLegend.includes('alive') && /short|no shortfall/.test(resLegend), resLegend.slice(0, 200));
  await page.keyboard.press('v');
  await page.waitForTimeout(300);
  const hazLegend = (await page.textContent('#vision-legend')) ?? '';
  check('Hazard Vision legend names cooled and overheated worlds', hazLegend.includes('cooled') && hazLegend.includes('overheated'), hazLegend.slice(0, 200));
  await page.screenshot({ path: join(SHOTS, 'desktop-21-vision-legend.png') });
  await page.keyboard.press('v');
  await page.keyboard.press('v');
  await page.waitForTimeout(200);
  check('Normal Vision hides the legend', !(await page.isVisible('#vision-legend')));
  await playReality(page, p, { t: 'swap', a: 3, b: 0 });
  const seq = await page.waitForSelector('#restore-text', { timeout: 6000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(500);
  check('restoration sequence plays after the result is saved', seq);
  await page.screenshot({ path: join(SHOTS, 'desktop-22-restoration.png') });
  const end = await snap(page);
  check('The Divided Kingdom restored at par through the controls', end.solved && end.moves === p.par);
  await page.waitForSelector('#result:not([hidden])', { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  check('server records 3 stars', ((await page.textContent('#result')) ?? '').includes('★★★'));
  await page.screenshot({ path: join(SHOTS, 'desktop-20-signature-restored.png') });
  const card = (await page.textContent('#result .eyebrow')) ?? '';
  check('signature result names the challenge', card.includes('Signature challenge') && !card.includes('undefined'), card);
  await page.click('#r-levels');
  await page.waitForTimeout(500);
  check('Levels closes the result card', !(await page.isVisible('#result')));
  const arch = (await page.textContent('#menu')) ?? '';
  check('discovery archive lists secrets as silhouettes with real community counts', arch.includes('Discovery archive') && arch.includes('the community has found'), arch.slice(arch.indexOf('Discovery'), arch.indexOf('Discovery') + 200));
  await page.screenshot({ path: join(SHOTS, 'desktop-23-discovery-archive.png') });
  await ctx.close();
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
  const only = process.env.E2E_ONLY;
  if (!only) {
    await desktop(browser, daily);
    await resume(browser, daily);
    await mobile(browser, daily);
    await modes(browser);
    await failedSave(browser);
    await community(browser);
    await audioScenario(browser, daily);
  }
  if (!only || only === 'realities') await realities(browser);
  if (!only || only === 'signature') await signature(browser);
} catch (e) {
  check('scenario completed', false, (e as Error).message.split('\n')[0]);
} finally {
  await browser?.close();
  server.kill();
}
// The refused saves in failedSave() are deliberate 503s; locked reality levels opened with the QA hook are refused (403).
const noise = pageErrors.filter((e) => !/GPU stall|WebGL-|swiftshader/i.test(e) && !/^e2e_saves: console Failed to load resource.*503/.test(e) && !/^e2e_realities: console Failed to load resource.*403/.test(e));
check('no page errors', noise.length === 0, noise.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed · screenshots in tests/screenshots`);
process.exit(failed.length ? 1 : 0);
