/**
 * Gameplay audit captures: the same moments in V1 (local build, read-only) and V2, saved side by side.
 * Needs both local servers running: V1 on 5317 (fracture-local), V2 on 5417 (fracture-v2-local).
 * Usage: node --import tsx scripts/validation/capture-audit.ts [shot-set]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';

const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = join(process.cwd(), 'docs', 'audit');
const SET = process.argv[2] ?? 'baseline';
const VIEW = process.env.DESKTOP === '1' ? { width: 1280, height: 800 } : { width: 390, height: 844 };
mkdirSync(OUT, { recursive: true });

type Qa = { __fracture: { openReality(id: string): void; state(): { mode: string } } };

async function run() {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const shot = async (page: Page, name: string) => {
    await page.screenshot({ path: join(OUT, `${SET}-${name}.png`) });
    console.log('saved', `${SET}-${name}.png`);
  };
  const open = async (ver: 'v1' | 'v2', user: string, tutorialDone: boolean) => {
    const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: process.env.DESKTOP === '1' ? 1 : 2, isMobile: process.env.DESKTOP !== '1', hasTouch: process.env.DESKTOP !== '1', extraHTTPHeaders: { 'x-test-user': user } });
    if (tutorialDone) await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${ver === 'v1' ? 5317 : 5417}/game.html`);
    return page;
  };
  for (const ver of (process.env.VERS?.split(',') ?? ['v1', 'v2']) as ('v1' | 'v2')[]) {
    // First visit: what a new player sees in the first seconds.
    if (process.env.SKIP_FIRST !== '1') {
    const first = await open(ver, `audit_${SET}_${ver}_new`, false);
    await first.waitForTimeout(3000);
    await shot(first, `${ver}-first-3s`);
    await first.waitForTimeout(7000);
    await shot(first, `${ver}-first-10s`);
    await first.context().close();
    }
    // Returning player: home and the daily.
    const home = await open(ver, `audit_${SET}_${ver}_ret`, true);
    await home.waitForSelector('#home:not([hidden])', { timeout: 30000 });
    await home.waitForTimeout(1500);
    await shot(home, `${ver}-home`);
    await home.click('#h-daily');
    await home.waitForTimeout(3500);
    await shot(home, `${ver}-daily`);
    if (ver === 'v2') {
      for (const id of process.env.LEVELS?.split(',') ?? ['r1-1', 'r2-1', 'r3-1']) {
        await home.evaluate((x) => (window as unknown as Qa).__fracture.openReality(x), id);
        await home.waitForTimeout(3500);
        if (process.env.HIDE_COACH === '1') await home.evaluate(() => ((document.getElementById('coach') as HTMLElement).hidden = true));
        await shot(home, `v2-${id}`);
      }
    }
    await home.context().close();
  }
  await browser.close();
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
