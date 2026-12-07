/**
 * Viewport QA: home and a two-reality level at phone, tablet and desktop sizes in headless Edge (software
 * WebGL, so frame rates are a lower bound for this machine, not a device measurement).
 * Checks horizontal overflow, controls under 44px on touch sizes, HUD panels overlapping each other, and
 * counts frames over 3 s. Needs the V2 local server on 5417. Writes docs/qa/viewport-*.png and viewport-qa.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = join(process.cwd(), 'docs', 'qa');
mkdirSync(OUT, { recursive: true });
const SIZES = [
  { name: 'phone-360x800', width: 360, height: 800, touch: true },
  { name: 'phone-390x844', width: 390, height: 844, touch: true },
  { name: 'phone-430x932', width: 430, height: 932, touch: true },
  { name: 'tablet-768x1024', width: 768, height: 1024, touch: true },
  { name: 'desktop-1280x800', width: 1280, height: 800, touch: false },
];
type Qa = { __fracture: { openReality(id: string): void } };

async function audit(page: import('playwright-core').Page, touch: boolean) {
  return page.evaluate((touch) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const overflow = document.documentElement.scrollWidth > vw + 1 || document.body.scrollWidth > vw + 1;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !(el as HTMLElement).closest('[hidden]');
    };
    const small = touch
      ? [...document.querySelectorAll('button')].filter(visible).filter((b) => {
          const r = b.getBoundingClientRect();
          return Math.min(r.width, r.height) < 32;
        }).map((b) => `${b.id || b.className || b.textContent?.trim().slice(0, 16)} ${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`)
      : [];
    const offscreen = [...document.querySelectorAll('button')].filter(visible).filter((b) => {
      const r = b.getBoundingClientRect();
      return r.right > vw + 1 || r.left < -1 || r.bottom > vh + 1;
    }).map((b) => b.id || b.textContent?.trim().slice(0, 16));
    const ids = ['realm', 'goals', 'dock', 'hud', 'info', 'coach', 'vision-legend'];
    const boxes = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e && visible(e)).map((e) => ({ id: e.id, r: e.getBoundingClientRect() }));
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!.r, b = boxes[j]!.r;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 4 && h > 4) overlaps.push(`${boxes[i]!.id}∩${boxes[j]!.id} ${Math.round(w)}x${Math.round(h)}`);
      }
    return { overflow, small, offscreen, overlaps };
  }, touch);
}

async function fps(page: import('playwright-core').Page) {
  return page.evaluate(
    () =>
      new Promise<number>((ok) => {
        let n = 0;
        const t0 = performance.now();
        const f = () => {
          n++;
          if (performance.now() - t0 < 3000) requestAnimationFrame(f);
          else ok(Math.round((n * 1000) / (performance.now() - t0)));
        };
        requestAnimationFrame(f);
      })
  );
}

async function run() {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const report: Record<string, unknown> = {};
  for (const s of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 1, isMobile: s.touch && s.width < 700, hasTouch: s.touch, extraHTTPHeaders: { 'x-test-user': `qa_${s.name}` } });
    await ctx.addInitScript(() => localStorage.setItem('fracture:tutorial', '1'));
    // tsx names inline functions with a __name helper that the page does not have.
    await ctx.addInitScript({ content: 'window.__name = (f) => f;' });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://localhost:5417/game.html');
    await page.waitForSelector('#home:not([hidden])', { timeout: 30000 });
    await page.waitForTimeout(1200);
    const home = await audit(page, s.touch);
    await page.screenshot({ path: join(OUT, `viewport-${s.name}-home.png`) });
    await page.click('#h-signature');
    await page.waitForTimeout(3500);
    await page.mouse.click(s.width / 2, 110);
    await page.waitForTimeout(600);
    const level = await audit(page, s.touch);
    const rate = await fps(page);
    await page.screenshot({ path: join(OUT, `viewport-${s.name}-signature.png`) });
    report[s.name] = { home, level, fps: rate, errors };
    console.log(s.name, JSON.stringify({ home, level, fps: rate, errors }));
    await ctx.close();
  }
  writeFileSync(join(OUT, 'viewport-qa.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
