import { navigateTo, showShareSheet, showToast } from '@devvit/web/client';
import type { ArchiveResponse, CommunityEntry, CompleteResponse, InitResponse, LevelKind, LevelRecord, LevelResult, Profile } from '../../shared/api';
import { ISLANDS, ISLAND_TYPES, SIDE_NAME, SIDE_VEC } from '../../shared/engine/islands';
import { applyMove, decodeState, partnerOf, timeOf } from '../../shared/engine/moves';
import { BONUS_SLACK, utcDay } from '../../shared/engine/score';
import { crumbledSlots, lastEvent, simulate } from '../../shared/engine/sim';
import type { DiscoveryId, Env, GeneratedPuzzle, IslandType, Move, Objective, PortSide, Power, SimResult } from '../../shared/engine/types';
import { VARIANTS, architectStars, levelUnlocked, realityUnlocked, starsFor, unlockedFragments, unlockedVariants, type Variant, type WorldPiece } from '../../shared/progression';
import { ARCHITECT, CAMPAIGN, CHAPTERS, REALITIES, REALITY_CHAPTERS, SIGNATURE, SURVIVAL, TUTORIAL_PUZZLE, dailyPuzzle, worldNumber, type Level } from '../../shared/puzzles/daily';
import { World } from '../rendering/world';
import { RES_LABEL, iconImg } from '../ui/icons';
import { ApiError, api } from './api';
import { SpatialAudio, type AudioSettings } from '../audio/engine';
import { chainDelays } from '../audio/profiles';
import { BOARD_MAX, Board, scrambleBoard, suggestGoals, trayCounts, type BoardKind } from './builder';
import { Controller } from './controller';
import { LAWS, POWERS, chargesLeft, effectiveLaw, isMulti, lawOf, realityOf } from '../../shared/engine/realities';
import type { MoveError } from '../../shared/engine/moves';

/** Player-facing reasons for rejected reality actions. */
const WHY: Partial<Record<MoveError, string>> = {
  'other-reality': 'Islands cannot simply move between realities. Use Phase Shift.',
  'same-reality': 'Phase Shift sends an island to another reality.',
  'no-charge': 'No charges left for that power.',
  entangled: 'Its entangled twin cannot follow, so nothing moves.',
  'not-crystal': 'Only a Crystal Spire can hold a quantum link.',
};
const realityName = (r: number) => LAWS[lawOf(ctl.puzzle, r)].name;
/** Secret discoveries: names and one-line lore (they are computed by the shared simulation). */
const SECRETS: Record<DiscoveryId, { name: string; text: string }> = {
  'amethyst-oasis': { name: 'Amethyst Oasis', text: 'A crystal beam carried water into a desert.' },
  'glacial-aurora': { name: 'Glacial Aurora', text: 'Heat from another reality thawed a glacier through a rift.' },
  'enchanted-forest': { name: 'Enchanted Forest', text: 'A forest drank from a crystal beam.' },
  'obsidian-garden': { name: 'Obsidian Garden', text: 'Cooled vents let life grow beside a volcano that would have burned it.' },
  'skyfall-spring': { name: 'Skyfall Spring', text: 'Water poured upward under reversed gravity brought an island to life.' },
  'world-harmony': { name: 'World Harmony', text: 'Every island in every reality alive at once.' },
};
type Vision = 'normal' | 'resource' | 'hazard' | 'quantum';
const VISIONS: Vision[] = ['normal', 'resource', 'hazard', 'quantum'];
const VISION_NAME: Record<Vision, string> = { normal: 'Normal', resource: 'Resource', hazard: 'Hazard', quantum: 'Quantum' };
/** Reality the camera frames (null: all), the active Vision mode, and whether Quantum Link waits for a target. */
let activeR: number | null = 0;
let vision: Vision = 'normal';
let linkMode = false;
let seenSecrets = new Set<string>();
const slotReality = (slot: number) => realityOf(ctl.puzzle.slots.find((x) => x.id === slot) ?? { id: 0, x: 0, z: 0, level: 0 });
import { enqueue, mergeProfile, nextLevel, record, retryable, type PendingLevel } from './records';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(`fracture:${k}`);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(`fracture:${k}`, v);
    } catch {
      /* storage may be blocked in embedded views */
    }
  },
};

type Mode = 'tutorial' | 'daily' | 'practice' | 'inspect' | 'campaign' | 'architect' | 'survival' | 'realities' | 'community' | 'test' | 'build';

let world: World;
let ctl: Controller;
let init: InitResponse;
let profile: Profile;
let mode: Mode = 'daily';
let offline = false;
let submitted = false;
let lastResult: CompleteResponse | null = null;
let hintTarget: Move | null = null;
let tutorialStep = 0;
let saveTimer: number | undefined;
let level: Level | null = null;
let levelKind: LevelKind | null = null;
let entry: CommunityEntry | null = null;
let board: Board | null = null;
let buildTarget: number | null = null;
let draft: { puzzle: GeneratedPuzzle; solution: Move[] } | null = null;
let inspectBack: (() => void) | null = null;
/** Taps only select. Moving is deliberate: drag the island, or select it, press Move, then tap the destination. */
let moveMode = false;

/** Spatial soundscape. Settings persist in localStorage; the AudioContext only starts on a player gesture. */
const audio = new SpatialAudio(loadAudioSettings(), (st) => store.set('audio', JSON.stringify(st)));
let prevSim: SimResult | null = null;
let redoing = false;
function loadAudioSettings(): Partial<AudioSettings> {
  try {
    const st = JSON.parse(store.get('audio') ?? '{}') as Partial<AudioSettings>;
    if (store.get('sound') === '0') st.muted = true;
    return st;
  } catch {
    return {};
  }
}
const idAt = (slot: number) => {
  const i = ctl.islandAt(slot);
  return i === undefined ? '' : ctl.puzzle.islands[i]!.id;
};
const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const loggedIn = () => !offline && !!init.username;

function toast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout((el as unknown as { _t?: number })._t);
  (el as unknown as { _t?: number })._t = window.setTimeout(() => el.classList.remove('show'), 2600);
}

function devvitToast(msg: string) {
  try {
    showToast(msg);
  } catch {
    toast(msg);
  }
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function fatal(msg?: string) {
  $('loading').classList.add('done');
  const f = $('fatal');
  if (msg) $('fatal-msg').textContent = msg;
  f.hidden = false;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const stars = (n: number, of = 3) => `<span class="stars" aria-label="${n} of ${of} stars">${'★'.repeat(n)}<i>${'★'.repeat(Math.max(0, of - n))}</i></span>`;

// ---------------------------------------------------------------- local progress (logged out / offline)
/** Device copy of level results: per Reddit account when logged in, so accounts on one device never mix. */
const levelsKey = () => (loggedIn() ? `levels@${init.username}` : 'levels');
const pendingKey = () => `pending@${init.username}`;
function pending(): PendingLevel[] {
  try {
    return JSON.parse(store.get(pendingKey()) ?? '[]') as PendingLevel[];
  } catch {
    return [];
  }
}
function localLevels(): Record<string, LevelRecord> {
  try {
    return JSON.parse(store.get(levelsKey()) ?? '{}') as Record<string, LevelRecord>;
  } catch {
    return {};
  }
}
function localProfile(): Profile {
  const levels = localLevels();
  const done = new Set(Object.keys(levels).filter((k) => k.startsWith('c')));
  const campaignStars = Object.entries(levels).reduce((a, [k, r]) => a + (k.startsWith('c') ? r.stars : 0), 0);
  let worldPieces: WorldPiece[] = [];
  try {
    worldPieces = JSON.parse(store.get('world') ?? '[]') as WorldPiece[];
  } catch {
    /* fresh world */
  }
  const total = init?.progress.total ?? 0;
  return {
    levels,
    campaignStars,
    fragments: unlockedFragments(done.size, total),
    variants: unlockedVariants({ dailyTotal: total, bestStreak: init?.progress.bestStreak ?? 0, campaignDone: done, campaignStars }),
    world: worldPieces,
    daily: { total, streak: init?.progress.streak ?? 0, bestStreak: init?.progress.bestStreak ?? 0 },
  };
}

// ---------------------------------------------------------------- boot
async function boot() {
  if (!hasWebGL()) return fatal();
  applySettings();
  try {
    world = new World($('scene') as HTMLCanvasElement);
    world.onFrame = () => audio.frame();
  } catch {
    return fatal();
  }
  world.reducedMotion = prefersReduced || store.get('motion') === '1';

  const bar = $('load-bar');
  const modelLoad = world.loadModels((p) => (bar.style.width = `${Math.round(20 + p * 70)}%`));
  try {
    init = await api.init();
  } catch (e) {
    offline = true;
    init = offlineInit(utcDay());
    console.warn('[fracture] offline mode', e);
  }
  try {
    profile = loggedIn() ? mergeProfile(await api.profile(), localLevels()) : localProfile();
  } catch {
    profile = localProfile();
  }
  void syncPending();
  window.addEventListener('online', () => void syncPending());
  try {
    await modelLoad;
  } catch {
    return fatal('The island models failed to load. Check your connection and reopen the post.');
  }
  bar.style.width = '100%';

  world.handlers = {
    // A tap only ever selects. Moving is deliberate: drag an island, or select it and press Move.
    tap: onTap,
    grabbable: (slot) => interactive() && ctl.islandAt(slot) !== undefined && ctl.isMovable(slot),
    dragStart,
    dragHover,
    drop,
  };
  wireUi();

  const tutorialDone = store.get('tutorial') === '1' || init.progress.completed || init.progress.saved.length > 0 || init.progress.total > 0;
  if (!tutorialDone) startTutorial();
  else showHome();
  setTimeout(() => $('loading').classList.add('done'), 250);
}

function offlineInit(day: string): InitResponse {
  const puzzle = dailyPuzzle(day);
  return {
    type: 'init',
    day,
    today: day,
    world: worldNumber(day),
    puzzle,
    tutorial: TUTORIAL_PUZZLE,
    username: null,
    progress: { completed: false, score: 0, moves: 0, hints: 0, streak: 0, bestStreak: 0, total: 0, best: 0, saved: [] },
    community: { players: 0, discoveries: 0, possible: puzzle.solutionCount },
    subreddit: null,
  };
}

function interactive() {
  if (mode === 'inspect') return false;
  if (mode === 'build' || mode === 'architect') return true;
  return !(ctl.solved && mode !== 'practice' && mode !== 'tutorial' && mode !== 'test');
}

function load(puzzle: GeneratedPuzzle, saved: Move[] = []) {
  moveMode = false;
  document.body.classList.remove('moving');
  ctl = new Controller(puzzle, saved);
  ctl.on((e) => {
    if (e.type === 'state') onState(e.move, e.undo);
    else if (e.type === 'select') onSelect();
    else if (e.type === 'invalid') {
      audio.invalid();
      toast(e.reason);
    }
  });
  world.setPuzzle(
    puzzle,
    (i) => ctl.state.slot[i]!,
    (i) => ctl.state.rot[i]!
  );
  linkMode = false;
  vision = 'normal';
  seenSecrets = new Set(ctl.sim.secrets ?? []);
  setReality(null, true); // both worlds in view: one fractured universe, not two boards
  world.setVision('normal', ctl.sim);
  world.applySim(ctl.sim);
  applyClimate();
  audio.load(puzzle, world);
  audio.applySim(ctl.sim, new Map(), { instant: true });
  audio.setScene('play');
  prevSim = ctl.sim;
  prevActive = new Set(Object.values(ctl.sim.islands).filter((s) => s.active && !s.scorched).map((s) => s.id));
  submitted = false;
  hintTarget = null;
  hideOverlays();
  markSurvival();
  renderHud();
  renderBuilder();
}

function hideOverlays() {
  for (const id of ['home', 'menu', 'result', 'archive', 'settings']) $(id).hidden = true;
  document.body.classList.remove('at-home');
}

// ---------------------------------------------------------------- home & menus
function showHome() {
  window.clearTimeout(saveTimer);
  if (mode === 'build') flushWorld();
  // The daily world stays alive behind the menu.
  mode = 'daily';
  level = null;
  levelKind = null;
  entry = null;
  board = null;
  if (!ctl || ctl.puzzle.id !== init.puzzle.id) load(init.puzzle, init.progress.completed ? [] : init.progress.saved);
  audio.setScene('menu');
  coach(null);
  setBanner(null);
  $('builder').hidden = true;
  document.body.classList.remove('building');
  hideOverlays();
  document.body.classList.add('at-home');
  const p = init.progress;
  const status = p.completed ? `Restored · ${p.score} pts` : p.saved.length ? `In progress · ${p.saved.length} moves` : 'A new world awaits';
  const chapterDone = (c: number) => CAMPAIGN.filter((l) => l.chapter === c && profile.levels[l.id]).length;
  const campaignDone = CAMPAIGN.filter((l) => profile.levels[l.id]).length;
  const h = $('home');
  const sigDone = !!profile.levels[SIGNATURE.id];
  const signature = `<button class="daily signature" id="h-signature">
      <span class="eyebrow">Signature challenge · two realities</span>
      <b>${escapeHtml(SIGNATURE.title)}</b>
      <span class="meta">${sigDone ? `Restored · ${'★'.repeat(profile.levels[SIGNATURE.id]!.stars)}` : 'Heal two worlds at once. Every change echoes across the fracture.'}</span>
      <span class="go">${sigDone ? 'Replay' : 'Play'}</span>
    </button>`;
  const realityDaily = isMulti(init.puzzle);
  h.innerHTML = `<div class="home-card">
    <div class="mark">FRACTURE</div>
    <div class="tagline">Two realities. One fractured universe. A new world every day.</div>
    ${sigDone ? '' : signature}
    <button class="daily${realityDaily ? ' signature' : ''}" id="h-daily">
      <span class="eyebrow">Daily Fracture · World #${init.world}${realityDaily ? ' · two realities' : ' · classic'}</span>
      <b>${escapeHtml(init.puzzle.title)}</b>
      <span class="meta">${status}${p.streak ? ` · ${p.streak}-day streak` : ''}</span>
      <span class="go">${p.completed ? 'Replay' : p.saved.length ? 'Continue' : 'Play'}</span>
    </button>
    <div class="home-grid">
      <button id="h-realities" class="realities-cta"><b>Parallel Realities</b><span>${REALITIES.filter((l) => profile.levels[l.id]).length}/${REALITIES.length} levels · ${(profile.secrets ?? []).length}/6 secrets</span></button>
      <button id="h-campaign"><b>Classic Fracture</b><span>${campaignDone}/60 · ${profile.campaignStars}★</span></button>
      <button id="h-challenges"><b>Challenges</b><span>Architect · Survival</span></button>
      <button id="h-world"><b>My World</b><span>${profile.world.length} placed · Sandbox</span></button>
      <button id="h-community"><b>Community</b><span>Play &amp; create</span></button>
    </div>
    <div class="home-foot"><button class="link" id="h-archive">World Archive</button><button class="link" id="h-settings">Settings</button><button class="link" id="h-tutorial">How to play</button></div>
    ${!loggedIn() ? `<p class="small">${offline ? 'Offline: progress stays on this device.' : 'Not logged in: campaign progress stays on this device.'}</p>` : ''}
  </div>`;
  void chapterDone;
  h.hidden = false;
  $('h-daily').onclick = () => startDaily();
  const sig = document.getElementById('h-signature');
  if (sig) sig.onclick = () => startLevel('realities', SIGNATURE);
  if (sigDone) $('h-realities').insertAdjacentHTML('beforebegin', `<button id="h-signature2"><b>${escapeHtml(SIGNATURE.title)}</b><span>Signature · replay</span></button>`);
  document.getElementById('h-signature2')?.addEventListener('click', () => startLevel('realities', SIGNATURE));
  $('h-campaign').onclick = () => showCampaign();
  $('h-realities').onclick = () => showRealities();
  $('h-challenges').onclick = () => showChallenges();
  $('h-world').onclick = () => startBuild('world');
  $('h-community').onclick = () => void showCommunity();
  $('h-archive').onclick = () => {
    h.hidden = true;
    void openArchive(false);
  };
  $('h-settings').onclick = () => ($('settings').hidden = !$('settings').hidden);
  $('h-tutorial').onclick = () => startTutorial();
  renderHud();
}

function menu(html: string): HTMLElement {
  const m = $('menu');
  $('home').hidden = true;
  m.innerHTML = `<div class="card wide">${html}<div class="btn-row"><button class="btn ghost" id="m-home">Home</button></div></div>`;
  m.hidden = false;
  $('m-home').onclick = () => showHome();
  return m;
}

function showCampaign() {
  const done = new Set(Object.keys(profile.levels));
  const html = CHAPTERS.map((name, c) => {
    const lv = CAMPAIGN.filter((l) => l.chapter === c + 1);
    const got = lv.reduce((a, l) => a + (profile.levels[l.id]?.stars ?? 0), 0);
    const open = levelUnlocked(lv[0]!.id, done);
    return `<section class="chapter ${open ? '' : 'locked'}"><h3>${c + 1}. ${name} <small>${got}/30★</small></h3>
      ${open ? '' : `<p class="small">Restore 7 levels of chapter ${c} to open.</p>`}
      <div class="levels">${lv
        .map((l, i) => {
          const rec = profile.levels[l.id];
          const unlocked = levelUnlocked(l.id, done);
          return `<button data-level="${l.id}" ${unlocked ? '' : 'disabled'} title="${escapeHtml(l.title)}"><b>${i + 1}</b>${rec ? stars(rec.stars) : unlocked ? '<span class="new">new</span>' : '<span class="lock">🔒</span>'}</button>`;
        })
        .join('')}</div></section>`;
  }).join('');
  const m = menu(`<div class="eyebrow">Campaign · ${profile.campaignStars}/180★</div><h2>Six chapters, sixty worlds</h2>${html}`);
  m.querySelectorAll<HTMLButtonElement>('button[data-level]').forEach((b) => (b.onclick = () => startLevel('campaign', CAMPAIGN.find((l) => l.id === b.dataset.level)!)));
}

function showRealities() {
  const done = new Set(Object.keys(profile.levels).filter((id) => profile.levels[id]!.stars > 0));
  const html = REALITY_CHAPTERS.map((name, c) => {
    const lv = REALITIES.filter((l) => l.chapter === c + 1);
    if (!lv.length) return '';
    const got = lv.reduce((a, l) => a + (profile.levels[l.id]?.stars ?? 0), 0);
    const open = realityUnlocked(lv[0]!.id, done);
    const laws = [...new Set(lv.flatMap((l) => (l.realities ?? []).map((r) => LAWS[r.law].name)))].join(' · ');
    return `<section class="chapter ${open ? '' : 'locked'}"><h3>${c + 1}. ${name} <small>${got}/${lv.length * 3}★</small></h3>
      <p class="small">${laws}${open ? '' : ` · Restore 3 levels of chapter ${c} to open.`}</p>
      <div class="levels">${lv
        .map((l, i) => {
          const rec = profile.levels[l.id];
          const unlocked = realityUnlocked(l.id, done);
          return `<button data-level="${l.id}" ${unlocked ? '' : 'disabled'} title="${escapeHtml(l.title)}"><b>${i + 1}</b>${rec ? stars(rec.stars) : unlocked ? '<span class="new">new</span>' : '<span class="lock">🔒</span>'}</button>`;
        })
        .join('')}</div></section>`;
  }).join('');
  const found = new Set(profile.secrets ?? []);
  const secrets = (Object.keys(SECRETS) as DiscoveryId[])
    .map((id) => {
      const mine = found.has(id);
      const first = profile.firstFinders?.[id];
      // Undiscovered entries stay silhouettes: no name, no hint, only whether anyone has found them.
      const title = mine ? escapeHtml(SECRETS[id].name) : `<span class="silhouette" aria-label="Undiscovered secret">${'▮'.repeat(Math.max(4, Math.min(12, SECRETS[id].name.length)))}</span>`;
      const who = first ? `First found by u/${escapeHtml(first)}${mine && first === init.username ? ' (you!)' : ''}` : 'No one in this community has found it yet';
      return `<li class="${mine ? 'found' : 'unfound'}"><div><b>${title}</b> <span class="who">${mine ? `${escapeHtml(SECRETS[id].text)} · ` : ''}${who}</span></div><span>${mine ? '◆' : '◇'}</span></li>`;
    })
    .join('');
  const nFound = (Object.keys(SECRETS) as DiscoveryId[]).filter((id) => found.has(id)).length;
  const nCommunity = Object.keys(profile.firstFinders ?? {}).length;
  const m = menu(`<div class="eyebrow">Expansion · ${REALITIES.filter((l) => profile.levels[l.id]).length}/${REALITIES.length}</div><h2>Parallel Realities</h2>
    <p class="small">Two worlds, two sets of physical laws, joined by rifts. Restore both at once.</p>${html}
    <h3>Discovery archive</h3><p class="small">Hidden transformations the laws allow. You have found ${nFound}/${Object.keys(SECRETS).length}; the community has found ${nCommunity}. The first finder of each is remembered.</p><ul class="list archive">${secrets}</ul>`);
  m.querySelectorAll<HTMLButtonElement>('button[data-level]').forEach((b) => (b.onclick = () => startLevel('realities', REALITIES.find((l) => l.id === b.dataset.level)!)));
}

function showChallenges() {
  const row = (kind: LevelKind, l: Level) => {
    const rec = profile.levels[l.id];
    const extra = kind === 'architect' ? `budget ${l.budget} · best ${rec?.value ?? '–'} / ${l.best ?? '?'}` : `${l.events?.length ?? 0} crumbles · par ${l.par}`;
    return `<li><div><b>${escapeHtml(l.title)}</b> <span class="who">${extra}</span></div><span>${rec ? stars(rec.stars) : ''}</span><button data-kind="${kind}" data-id="${l.id}">Play</button></li>`;
  };
  const m = menu(`<div class="eyebrow">Challenges</div><h2>Architect &amp; Survival</h2>
    <h3>Architect</h3><p class="small">Make the most prosperous world you can within a move budget. Stars compare you with the best layout the solver found.</p>
    <ul class="list">${ARCHITECT.map((l) => row('architect', l)).join('')}</ul>
    <h3>Survival</h3><p class="small">The ground crumbles on a schedule. Get every island to safety and still restore the world. Use Wait to let time pass.</p>
    <ul class="list">${SURVIVAL.map((l) => row('survival', l)).join('')}</ul>`);
  m.querySelectorAll<HTMLButtonElement>('button[data-kind]').forEach((b) => {
    const kind = b.dataset.kind as LevelKind;
    b.onclick = () => startLevel(kind, (kind === 'architect' ? ARCHITECT : SURVIVAL).find((l) => l.id === b.dataset.id)!);
  });
}

async function showCommunity() {
  const m = menu(`<div class="eyebrow">Community</div><h2>Player-made worlds</h2><p class="small">Loading…</p>`);
  let list: Awaited<ReturnType<typeof api.community>>['puzzles'] = [];
  let err = '';
  try {
    if (offline) throw new ApiError('The community library needs a connection.');
    list = (await api.community()).puzzles;
  } catch (e) {
    err = e instanceof Error ? e.message : 'Unavailable.';
  }
  if ($('menu') !== m || m.hidden) return;
  menu(`<div class="eyebrow">Community</div><h2>Player-made worlds</h2>
    <p class="small">Every puzzle here was checked for a solution before it was shared. Par is the creator’s verified solution.</p>
    <div class="btn-row"><button class="btn primary" id="c-create">Create a puzzle</button><button class="btn" id="c-sandbox">Sandbox</button></div>
    ${err ? `<p class="small">${escapeHtml(err)}</p>` : `<ul class="list">${
      list.length
        ? list
            .map(
              (c) =>
                `<li><div><b>${escapeHtml(c.title)}</b> <span class="who">u/${escapeHtml(c.author)} · ${c.islands} islands · par ${c.par} · ${c.solves}/${c.plays} solved</span></div><button data-cp="${c.id}">Play</button></li>`
            )
            .join('')
        : '<li>No community puzzles yet. Be the first to create one.</li>'
    }</ul>`}`);
  $('c-create').onclick = () => startBuild('editor');
  $('c-sandbox').onclick = () => startBuild('sandbox');
  $('menu')
    .querySelectorAll<HTMLButtonElement>('button[data-cp]')
    .forEach((b) => (b.onclick = () => void playCommunity(b.dataset.cp!)));
}

async function playCommunity(id: string) {
  try {
    const e = await api.communityGet(id, true);
    entry = e;
    level = null;
    levelKind = null;
    mode = 'community';
    load(e.puzzle);
    setBanner(envText(e.puzzle.env));
    coach(`${escapeHtml(e.puzzle.story)}<br/><small>By u/${escapeHtml(e.meta.author)} · ${e.solutions} distinct solution${e.solutions === 1 ? '' : 's'} found so far.</small>`);
  } catch (err) {
    toast(err instanceof ApiError ? err.message : 'Could not open that puzzle.');
  }
}

// ---------------------------------------------------------------- sessions
function startTutorial() {
  mode = 'tutorial';
  tutorialStep = 0;
  level = null;
  load(init.tutorial);
  setBanner(null);
  coach(`Welcome to FRACTURE. Resources only flow where terminals line up. <b>Tap the Forest</b> to select it.`);
}

function startDaily(practice = false) {
  level = null;
  levelKind = null;
  entry = null;
  mode = practice ? 'practice' : init.progress.completed || lastResult ? 'practice' : 'daily';
  load(init.puzzle, mode === 'daily' ? init.progress.saved : []);
  coach(null);
  if (mode === 'practice') setBanner(`Practice run · your score for today is locked in`);
  else if (offline) setBanner('Offline · progress will not be saved');
  else if (init.day !== init.today) setBanner(`Playing an earlier world (${init.day})`);
  else setBanner(envText(init.puzzle.env));
  if (mode === 'daily' && ctl.moves === 0) {
    const twin = isMulti(init.puzzle)
      ? `<br/><small><b>Two realities today.</b> ${(init.puzzle.realities ?? []).map((r) => `${LAWS[r.law].name}: ${escapeHtml(LAWS[r.law].rule)}`).join(' ')} Tap the chips to look across; rifts carry resources between them.</small>`
      : '';
    coach(`${init.puzzle.story} <br/><small>Tap an island to select it. Turn it with Left / Right. Drag it to a new spot (or press Move, then tap where it should go).</small>${twin}`);
    window.setTimeout(() => ctl.moves === 0 && mode === 'daily' && coach(null), 9000);
  }
}

function envText(env: Env | undefined): string | null {
  switch (env) {
    case 'drought':
      return '☀ Drought: every waterfall gives 1 less water';
    case 'monsoon':
      return '🌧 Monsoon: waterfalls give 1 more water; over 4 floods farms and villages';
    case 'heatwave':
      return '🔥 Heatwave: volcano vents scorch forests, farms and villages they face';
    default:
      return null;
  }
}

function startLevel(kind: LevelKind, l: Level) {
  level = l;
  levelKind = kind;
  entry = null;
  mode = kind;
  load(l);
  setBanner(envText(l.env));
  const intro =
    kind === 'architect'
      ? `<b>Architect.</b> ${escapeHtml(l.story)} Prosperity counts every living island (villages most). Press <b>Finish</b> when you are happy.`
      : kind === 'survival'
        ? `<b>Survival.</b> ${escapeHtml(l.story)}<br/><small>Amber ground is cracked and will fall; red falls after your next move, taking any island on it.</small>`
        : kind === 'realities'
          ? `${l.teach ? `<b>${escapeHtml(l.teach)}</b><br/>` : ''}${escapeHtml(l.story)}<br/><small>Worlds: ${(l.realities ?? []).map((r) => `<b style="color:${LAWS[r.law].color}">${LAWS[r.law].name}</b>`).join(' · ')}.${powerList(l)} Tap a world's chip to read its law.</small>`
          : `${l.teach ? `<b>New:</b> ${escapeHtml(l.teach)}<br/>` : ''}${escapeHtml(l.story)}`;
  coach(intro);
}

// ---------------------------------------------------------------- build modes (My World, Sandbox, Editor)
function startBuild(kind: BoardKind, keep?: Board) {
  level = null;
  levelKind = null;
  entry = null;
  draft = null;
  board = keep ?? new Board(kind, kind === 'world' ? profile.world : []);
  if (!keep && kind === 'sandbox') seedSandbox(board);
  mode = 'build';
  rebuild();
  setBanner(null);
  coach(
    kind === 'world'
      ? 'Your personal world. Place fragments you have earned, move and rotate them, and watch them come alive. Earn more in the campaign and daily worlds.'
      : kind === 'sandbox'
        ? 'Sandbox: every island type, no goals. Experiment with conditions and see what the simulation does.'
        : 'Editor, step 1: build the <b>solved</b> world you want players to reach. Next you pick goals, and FRACTURE scrambles it and proves it is solvable.'
  );
}

function seedSandbox(b: Board) {
  b.add('waterfall', 0);
  b.add('forest', 1);
  b.pieces[1]!.rot = 0;
}

function rebuild(select: number | null = null) {
  if (!board) return;
  load(board.puzzle());
  board.pieces.forEach((p, i) => {
    if (p.variant !== 'classic') world.tint(ctl.puzzle.islands[i]!.id, VARIANTS.find((v) => v.id === p.variant)!.tint);
  });
  if (select !== null) ctl.select(select);
  renderBuilder();
}

function placedOk(type: IslandType): boolean {
  if (!board) return false;
  if (board.kind !== 'world') return true;
  return (trayCounts(profile.fragments, board.pieces).get(type) ?? 0) > 0;
}

function renderBuilder() {
  const el = $('builder');
  document.body.classList.toggle('building', !!board && mode === 'build');
  if (!board || mode !== 'build') {
    el.hidden = true;
    return;
  }
  const b = board;
  const tray = b.kind === 'world' ? trayCounts(profile.fragments, b.pieces) : null;
  const sel = ctl.selected;
  const piece = sel !== null ? b.pieceAt(sel) : undefined;
  const palette = ISLAND_TYPES.map((t) => {
    const n = tray ? (tray.get(t) ?? 0) : null;
    const dis = n !== null && n <= 0;
    return `<button data-add="${t}" ${dis ? 'disabled' : ''}>${ISLANDS[t].name}${n !== null ? ` <i>${Math.max(0, n)}</i>` : ''}</button>`;
  }).join('');
  const envSel =
    b.kind !== 'world'
      ? `<label>Condition <select id="b-env">${(['calm', 'drought', 'monsoon', 'heatwave'] as Env[]).map((e) => `<option ${b.env === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>`
      : '';
  el.innerHTML = `<div class="palette">${palette}</div>
    <div class="b-row">
      <span class="b-stat">Prosperity <b>${ctl.sim.prosperity}</b> · ${b.pieces.length}/${BOARD_MAX[b.kind]} islands</span>
      ${envSel}
      <button id="b-store" ${piece ? '' : 'disabled'}>${b.kind === 'world' ? 'Store' : 'Remove'}</button>
      ${b.kind === 'world' ? `<button id="b-style" ${piece && profile.variants.length > 1 ? '' : 'disabled'}>Style${piece ? `: ${VARIANTS.find((v) => v.id === piece.variant)!.name}` : ''}</button><button id="b-sandbox">Sandbox</button>` : ''}
      ${b.kind === 'sandbox' ? '<button id="b-world">My World</button>' : ''}
      ${b.kind === 'editor' ? '<button class="primary" id="b-next">Goals &amp; test</button>' : ''}
    </div>
    ${b.kind === 'world' && profile.variants.length > 1 ? '' : b.kind === 'world' ? `<p class="small">Styles unlock with daily streaks and campaign stars.</p>` : ''}`;
  el.hidden = false;
  el.querySelectorAll<HTMLButtonElement>('button[data-add]').forEach((btn) => {
    btn.onclick = () => {
      const t = btn.dataset.add as IslandType;
      if (!placedOk(t)) return toast('No fragments of that kind left. Earn more in the campaign.');
      b.absorb(ctl.state);
      const target = buildTarget ?? (sel !== null && !b.pieceAt(sel) ? sel : null);
      const slot = b.add(t, target);
      if (slot === null) return toast('The board is full.');
      buildTarget = null;
      audio.place(null);
      rebuild(slot);
      scheduleWorldSave();
    };
  });
  const st = document.getElementById('b-store');
  if (st)
    st.onclick = () => {
      if (sel === null) return;
      b.absorb(ctl.state);
      b.remove(sel);
      rebuild();
      scheduleWorldSave();
    };
  const sy = document.getElementById('b-style');
  if (sy)
    sy.onclick = () => {
      if (!piece) return;
      const list = profile.variants;
      piece.variant = list[(list.indexOf(piece.variant) + 1) % list.length] as Variant;
      b.absorb(ctl.state);
      rebuild(sel);
      scheduleWorldSave();
    };
  const env = document.getElementById('b-env') as HTMLSelectElement | null;
  if (env)
    env.onchange = () => {
      b.absorb(ctl.state);
      b.env = env.value as Env;
      b.hazards = b.env === 'heatwave';
      rebuild();
    };
  const sb = document.getElementById('b-sandbox');
  if (sb) sb.onclick = () => (flushWorld(), startBuild('sandbox'));
  const wb = document.getElementById('b-world');
  if (wb) wb.onclick = () => startBuild('world');
  const nx = document.getElementById('b-next');
  if (nx) nx.onclick = () => editorGoals();
}

function scheduleWorldSave() {
  if (!board || board.kind !== 'world') return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushWorld, 900);
}

function flushWorld() {
  if (!board || board.kind !== 'world') return;
  window.clearTimeout(saveTimer);
  board.absorb(ctl.state);
  profile.world = board.pieces.map((p) => ({ ...p }));
  store.set('world', JSON.stringify(profile.world));
  if (loggedIn())
    void api.saveWorld(profile.world).catch((e: unknown) => toast(e instanceof ApiError ? e.message : 'Could not save your world.'));
}

function editorGoals() {
  if (!board) return;
  board.absorb(ctl.state);
  const p = board.puzzle();
  if (!p.islands.some((i) => i.type === 'waterfall' || i.type === 'volcano')) return toast('Add a waterfall or volcano first.');
  if (p.islands.length < 3) return toast('Use at least 3 islands.');
  const goals = suggestGoals(p);
  if (!goals.length) return toast('Nothing is restored yet. Connect some islands first.');
  const label = (o: Objective) => objectiveText(o, 0);
  const m = $('menu');
  m.innerHTML = `<div class="card">
    <div class="eyebrow">Editor · step 2</div><h2>Goals and test</h2>
    <label class="field">Title <input id="e-title" maxlength="40" placeholder="My fractured world" /></label>
    <label class="field">Story (optional) <input id="e-story" maxlength="140" placeholder="One line for players" /></label>
    <p class="small">Required goals (pick 1–4). Only goals your solved world already meets are offered.</p>
    <div class="checks">${goals.map((g, i) => `<label><input type="checkbox" data-g="${i}" ${i < 2 ? 'checked' : ''}/> ${label(g.o)}</label>`).join('')}</div>
    <label class="field">Scramble <input type="range" id="e-steps" min="3" max="8" value="5" /> <span id="e-steps-v">5 moves</span></label>
    <p class="small" id="e-msg">Waterfalls and volcanoes are anchored. FRACTURE scrambles the rest and searches for the shortest solution.</p>
    <div class="btn-row"><button class="btn primary" id="e-go">Scramble &amp; test</button><button class="btn ghost" id="e-back">Back to building</button></div>
  </div>`;
  m.hidden = false;
  const steps = $('e-steps') as HTMLInputElement;
  steps.oninput = () => ($('e-steps-v').textContent = `${steps.value} moves`);
  $('e-back').onclick = () => (m.hidden = true);
  $('e-go').onclick = () => {
    const req = [...m.querySelectorAll<HTMLInputElement>('input[data-g]')].filter((c) => c.checked).map((c) => goals[Number(c.dataset.g)]!.o);
    const title = ($('e-title') as HTMLInputElement).value.trim() || 'Untitled world';
    const res = scrambleBoard(board!, { title, story: ($('e-story') as HTMLInputElement).value, required: req, optional: [] }, Number(steps.value), Date.now() & 0xffffff);
    if (!res.ok) {
      $('e-msg').textContent = res.error;
      return;
    }
    draft = { puzzle: res.puzzle, solution: res.solution };
    const saved = board!;
    mode = 'test';
    load(res.puzzle);
    board = saved;
    setBanner(`Testing: par ${res.puzzle.par}${res.exact ? ' (shortest)' : ''} · solve it, or publish now`, { label: 'Publish', fn: () => void publishDraft() });
    coach(`Your puzzle, scrambled. A verified ${res.puzzle.par}-move solution exists. Play it to check it feels right, then publish. <button class="link" id="e-edit">Back to the editor</button>`);
    const ed = document.getElementById('e-edit');
    if (ed) ed.onclick = () => startBuild('editor', saved);
  };
}

async function publishDraft() {
  if (!draft) return;
  if (!loggedIn()) return toast('Publishing needs you to be logged in to Reddit.');
  try {
    const meta = await api.publish(draft.puzzle, draft.solution);
    devvitToast(`Published “${meta.title}”. Others can play it in Community.`);
    draft = null;
    board = null;
    void showCommunity();
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'Could not publish.');
  }
}

// ---------------------------------------------------------------- UI helpers
function setBanner(html: string | null, action?: { label: string; fn: () => void }) {
  const b = $('banner');
  if (!html) {
    b.hidden = true;
    return;
  }
  b.innerHTML = html;
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.onclick = action.fn;
    b.appendChild(btn);
  }
  b.hidden = false;
}

function coach(html: string | null) {
  const c = $('coach');
  c.hidden = !html;
  c.innerHTML = html ?? '';
  document.body.classList.toggle('coaching', !!html);
}

/** A move between two slots: a swap inside one reality, a Phase Shift across realities. */
function pairMove(a: number, b: number): Move {
  return slotReality(a) === slotReality(b) ? { t: 'swap', a, b } : { t: 'phase', a, b };
}

function setReality(r: number | null, instant = false) {
  activeR = r;
  world.setActiveReality(r, instant);
  const law = r === null ? null : LAWS[lawOf(ctl.puzzle, r)];
  document.body.style.setProperty('--sky', law?.sky ?? '');
  document.body.classList.toggle('reality-sky', !!law && isMulti(ctl.puzzle));
  if (!instant && law) audio.reality(lawOf(ctl.puzzle, r!));
  // Looking across means the intro has been read: clear the card so it never hides the other reality.
  if (!instant && mode !== 'tutorial' && !hintTarget) coach(null);
  renderRealm();
}

function usePower(pw: Power) {
  if (!interactive()) return;
  const sel = ctl.selected;
  if (pw === 'gravity' || pw === 'thermal') {
    // Butterfly levels (and Both view) first show what the power would do in every world, then the player commits.
    if (ctl.puzzle.paradox || activeR === null) return forecast(pw);
    return tryMove({ t: pw, r: activeR });
  }
  if (pw === 'rewind') return tryMove({ t: 'rewind' });
  if (pw === 'link') {
    const i = sel === null ? undefined : ctl.islandAt(sel);
    if (i === undefined || ctl.puzzle.islands[i]!.type !== 'crystal') return toast('Select a Crystal Spire first, then press Quantum Link and tap the island it should beam to.');
    linkMode = !linkMode;
    if (linkMode) {
      setReality(null);
      toast('Tap the island the crystal should beam to, in any reality.');
    }
    return renderRealm();
  }
  // Phase Shift: pick a destination in the other reality.
  if (sel === null || !ctl.isMovable(sel)) return toast('Select an island first, then Phase Shift and tap a spot in the other reality.');
  const n = ctl.puzzle.realities?.length ?? 1;
  setMoveMode(true);
  setReality(n === 2 ? 1 - slotReality(sel) : null);
  toast('Tap a spot in the other reality (an island there swaps places).');
}

// ---------------------------------------------------------------- consequences across realities
type Change = { r: number; text: string; good: boolean };
/** What a move would change, island by island, in every reality: computed by the real simulation. */
function consequences(m: Move): Change[] | null {
  if (!ctl.canMove(m)) return null;
  const p = ctl.puzzle;
  const after = applyMove(p, ctl.state, m, ctl.moves);
  const next = simulate(p, after, ctl.moves + 1, p.par);
  const out: Change[] = [];
  // The law itself changing comes first: that is what the player chose.
  for (let r = 0; r < (p.realities?.length ?? 1); r++) {
    const a = effectiveLaw(p, ctl.state, r);
    const b = effectiveLaw(p, after, r);
    if (!a.cooled && b.cooled) out.push({ r, text: 'cools: vents drop to 1 heat and stop burning', good: true });
    if (a.cooled && !b.cooled) out.push({ r, text: 'warms again', good: false });
    if (!a.overheated && b.overheated) out.push({ r, text: 'overheats: frozen springs thaw, vents wake and burn what they face', good: false });
    if (a.overheated && !b.overheated) out.push({ r, text: 'cools back down', good: true });
    if (a.flipped !== b.flipped) out.push({ r, text: 'gravity reverses: water pours the other way', good: true });
  }
  p.islands.forEach((isl, i) => {
    const a = ctl.sim.islands[isl.id];
    const b = next.islands[isl.id];
    const slot = p.slots.find((s) => s.id === ctl.state.slot[i]);
    if (!a || !b || !slot) return;
    const r = realityOf(slot);
    const name = ISLANDS[isl.type].name;
    const water = (st: typeof a) => st.outputs.filter((o) => o.res === 'water').reduce((n, o) => n + o.amount, 0);
    if (!a.scorched && b.scorched) out.push({ r, text: `${name} burns`, good: false });
    else if (a.scorched && !b.scorched) out.push({ r, text: `${name} stops burning`, good: true });
    if (isl.type === 'waterfall' && water(a) === 0 && water(b) > 0) out.push({ r, text: `spring thaws (+${water(b)} water)`, good: true });
    if (isl.type === 'waterfall' && water(a) > 0 && water(b) === 0) out.push({ r, text: 'spring freezes', good: false });
    if (isl.type === 'waterfall' && water(a) > 0 && water(b) > 0 && water(b) !== water(a)) out.push({ r, text: `spring ${water(b) > water(a) ? 'grows' : 'weakens'} to ${water(b)} water`, good: water(b) > water(a) });
    if (!ISLANDS[isl.type].source) {
      if (!a.active && b.active) out.push({ r, text: `${name} comes alive`, good: true });
      else if (a.active && !b.active && !b.scorched) out.push({ r, text: `${name} goes dormant`, good: false });
    }
  });
  return out;
}

/** Choose where a reality power lands, seeing its consequences in both worlds before committing. */
function forecast(pw: 'thermal' | 'gravity') {
  const p = ctl.puzzle;
  const n = p.realities?.length ?? 1;
  const verb = pw === 'thermal' ? 'Cool' : 'Flip gravity in';
  const opts = Array.from({ length: n }, (_, r) => {
    const m: Move = { t: pw, r };
    const ch = consequences(m);
    const law = LAWS[lawOf(p, r)];
    if (!ch) return `<button class="fc-opt" disabled><b>${verb} ${law.name}</b><span>Not available</span></button>`;
    const lines = Array.from({ length: n }, (_, k) => {
      const here = ch.filter((c) => c.r === k);
      const kl = LAWS[lawOf(p, k)];
      const extra = pw === 'thermal' && p.paradox && k !== r ? ' <em>(the heat lands here)</em>' : '';
      return `<li><b style="color:${kl.color}">${kl.name}</b>${extra}: ${here.length ? here.map((c) => `<span class="${c.good ? 'up' : 'down'}">${c.good ? '▲' : '▼'} ${escapeHtml(c.text)}</span>`).join(', ') : 'no change'}</li>`;
    }).join('');
    return `<button class="fc-opt" data-r="${r}" style="--law:${law.color}"><b>${verb} ${law.name}</b><ul>${lines}</ul></button>`;
  }).join('');
  coach(`<div class="forecast"><b>${POWERS[pw].name}</b> · ${chargesLeft(p, ctl.state, pw)} left. What would happen:${opts}<button class="link fc-cancel">Not yet</button></div>`);
  const c = $('coach');
  c.querySelectorAll<HTMLButtonElement>('.fc-opt[data-r]').forEach((b) => {
    const r = Number(b.dataset.r);
    const preview = () => world.previewLinks(simulate(p, applyMove(p, ctl.state, { t: pw, r }, ctl.moves), ctl.moves + 1, p.par));
    b.onmouseenter = preview;
    b.onfocus = preview;
    b.onclick = () => {
      coach(null);
      world.previewLinks(null);
      tryMove({ t: pw, r });
    };
  });
  c.querySelector<HTMLButtonElement>('.fc-cancel')!.onclick = () => {
    coach(null);
    world.previewLinks(null);
  };
}

/** The laws made visible: ice on frozen springs, crusted or roaring vents, icy or burning reality plates. */
function applyClimate() {
  const p = ctl.puzzle;
  if (!isMulti(p)) return;
  const n = p.realities!.length;
  const laws = Array.from({ length: n }, (_, r) => effectiveLaw(p, ctl.state, r));
  world.setClimate(
    laws.map((l) => ({ cooled: l.cooled, overheated: l.overheated })),
    p.islands.map((isl, i) => {
      const slot = p.slots.find((s) => s.id === ctl.state.slot[i]);
      const l = slot ? laws[realityOf(slot)]! : laws[0]!;
      return { id: isl.id, frozen: isl.type === 'waterfall' && l.frozenSprings, heat: l.cooled ? 0.25 : l.overheated ? 1.9 : 1 };
    })
  );
}

/** Moves that cross the fracture are seen crossing it: displaced heat, phased islands. */
function crossingEffect(m: Move) {
  const p = ctl.puzzle;
  const inReality = (r: number, types: IslandType[]) =>
    p.islands.filter((isl, i) => types.includes(isl.type) && realityOf(p.slots.find((s) => s.id === ctl.state.slot[i]) ?? { id: -1, x: 0, z: 0, level: 0 }) === r).map((i) => i.id);
  if (m.t === 'thermal' && p.paradox && (p.realities?.length ?? 1) === 2) {
    const other = 1 - m.r;
    const cooled = (ctl.state.cool ?? 0) & (1 << m.r);
    const [from, to] = cooled ? [m.r, other] : [other, m.r];
    const src = inReality(from, ['volcano']);
    const dst = inReality(to, ['volcano', 'waterfall']);
    world.stream(src.length ? src : inReality(from, ISLAND_TYPES), dst.length ? dst : inReality(to, ISLAND_TYPES), '#ff8a3a');
    audio.reality(lawOf(p, to));
  } else if (m.t === 'thermal') {
    world.sweep(m.r, (ctl.state.cool ?? 0) & (1 << m.r) ? '#8fd8ff' : '#ff8a3a', false);
  } else if (m.t === 'phase') {
    const i = ctl.islandAt(m.b);
    if (i !== undefined) world.stream([m.a], [p.islands[i]!.id], '#c58cff', undefined, 40);
  } else if (m.t === 'gravity') {
    world.sweep(m.r, '#4fd6e8', effectiveLaw(p, ctl.state, m.r).gravity === -1);
  } else if (m.t === 'rewind') {
    world.sweep(null, '#e6c27a', false);
  } else if (m.t === 'link') {
    const a = ctl.islandAt(m.a);
    const b = ctl.islandAt(m.b);
    if (a !== undefined && b !== undefined) world.stream([p.islands[a]!.id], [p.islands[b]!.id], '#c58cff', undefined, 36);
  }
}

function onTap(slot: number | null) {
  if (!interactive()) return;
  if (mode !== 'tutorial' && !hintTarget && !$('coach').hidden) coach(null);
  const sel = ctl.selected;
  if (linkMode && sel !== null && slot !== null && slot !== sel) {
    linkMode = false;
    tryMove({ t: 'link', a: sel, b: slot });
    return renderRealm();
  }
  if (moveMode && sel !== null && slot !== null && slot !== sel) {
    // The one tap that moves: choosing the destination after pressing Move.
    setMoveMode(false);
    tryMove(pairMove(sel, slot));
    return;
  }
  if (moveMode) setMoveMode(false);
  if (slot === null) {
    ctl.select(null);
    buildTarget = null;
    return;
  }
  if (ctl.islandAt(slot) !== undefined) {
    if (slot !== sel) {
      ctl.select(slot);
      audio.select(idAt(slot)); // one click per new selection, never on hover or re-tap
    }
    return;
  }
  ctl.select(null);
  if (mode === 'build') {
    buildTarget = slot;
    world.highlight(slot, () => 'none', () => undefined);
    toast('Empty spot chosen: pick an island to place here.');
  }
}

/** Drag-and-drop: the pressed island lifts off and follows the pointer; valid spots light up. */
function dragStart(slot: number): boolean {
  if (!interactive() || ctl.islandAt(slot) === undefined || !ctl.isMovable(slot)) return false;
  if (mode !== 'tutorial' && !hintTarget && !$('coach').hidden) coach(null);
  if (ctl.selected !== slot) ctl.select(slot);
  moveMode = true; // reuses the Move highlights, without the toast
  document.body.classList.add('moving');
  onSelect();
  world.beginCarry(idAt(slot));
  audio.pickup(idAt(slot));
  return true;
}

function dragHover(from: number, slot: number | null) {
  const p = ctl.puzzle;
  const i = ctl.islandAt(from);
  const twin = i === undefined ? undefined : partnerOf(p, i);
  if (slot === null || slot === from) {
    world.setDropTarget(null, false);
    world.setTwinTarget(null);
    world.previewLinks(null);
    dragNote(null);
    return;
  }
  const m: Move = pairMove(from, slot);
  const ok = ctl.canMove(m);
  world.setDropTarget(slot, ok);
  if (!ok) {
    world.setTwinTarget(null);
    dragNote(twin && ctl.whyNot(m) === 'entangled' ? WHY.entangled! : null);
    return world.previewLinks(null);
  }
  // Everything that would move (the island, whatever it swaps with, an entangled twin and whatever the twin
  // displaces) comes from the real move, so the preview can never disagree with what happens.
  const after = applyMove(p, ctl.state, m, ctl.moves);
  const placed: [string, number][] = p.islands.flatMap((isl, k) => (after.slot[k] !== ctl.state.slot[k] ? [[isl.id, after.slot[k]!] as [string, number]] : []));
  world.setTwinTarget(twin ? after.slot[twin.j]! : null);
  dragNote(twin ? `Its twin moves too (violet ring), ${twin.e.move === 'mirror' ? 'mirrored' : 'in step'}.` : null);
  world.previewLinks(ctl.preview(m), placed);
}

/** A one-line note while dragging (entangled twins), announced politely for screen readers. */
function dragNote(text: string | null) {
  let el = document.getElementById('drag-note');
  if (!el) {
    el = document.createElement('div');
    el.id = 'drag-note';
    el.className = 'drag-note';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.hidden = !text;
  el.textContent = text ?? '';
}

function drop(from: number, slot: number | null) {
  world.previewLinks(null);
  world.setTwinTarget(null);
  dragNote(null);
  moveMode = false;
  document.body.classList.remove('moving');
  const m: Move | null = slot !== null && slot !== from ? pairMove(from, slot) : null;
  const ok = !!m && interactive() && ctl.canMove(m);
  world.endCarry(ok ? slot : null);
  audio.drop(ok);
  if (m) tryMove(m); // an invalid drop explains itself and the island floats home
  onSelect();
}

function setMoveMode(on: boolean) {
  moveMode = on && ctl.selected !== null && ctl.isMovable(ctl.selected);
  document.body.classList.toggle('moving', moveMode);
  $('move-btn').setAttribute('aria-pressed', String(moveMode));
  onSelect();
  if (moveMode) {
    const i = ctl.islandAt(ctl.selected!)!;
    toast(`Tap where the ${ISLANDS[ctl.puzzle.islands[i]!.type].name} should go (an island there swaps places).`);
  }
}

function rotate(ccw: boolean) {
  if (ctl.selected === null) return;
  if (moveMode) setMoveMode(false);
  tryMove(ccw ? { t: 'rot', s: ctl.selected, ccw: true } : { t: 'rot', s: ctl.selected });
}

function tryMove(m: Move) {
  if (!interactive()) return;
  if (!ctl.canMove(m)) {
    audio.invalid();
    if (m.t === 'wait') return toast('Nothing left to wait for.');
    if (mode === 'architect' && level?.budget !== undefined && ctl.moves >= level.budget) return toast('Budget spent. Press Finish, or undo.');
    const why = ctl.whyNot(m);
    if (why && WHY[why]) return toast(WHY[why]!);
    if (m.t !== 'rot' && m.t !== 'swap' && m.t !== 'phase') return toast('Not a valid move.');
    if (ctl.puzzle.events?.length && crumbledSlots(ctl.puzzle, timeOf(ctl.state, ctl.moves)).has(m.t === 'rot' ? m.s : m.b)) return toast('That ground has crumbled away.');
    const fixedSlot = m.t === 'rot' ? m.s : ctl.isMovable(m.a) ? m.b : m.a;
    toast(ctl.islandAt(fixedSlot) !== undefined && !ctl.isMovable(fixedSlot) ? 'That island is anchored in place.' : 'Not a valid move.');
    return;
  }
  ctl.play(m);
}

function onSelect() {
  if (ctl.selected !== null) buildTarget = null;
  audio.focus(ctl.selected === null ? null : idAt(ctl.selected));
  world.highlight(
    ctl.selected,
    (slot) => (moveMode && ctl.selected !== null ? (ctl.islandAt(slot) === undefined || ctl.isMovable(slot) ? 'move' : 'blocked') : 'none'),
    (slot) => {
      const i = ctl.islandAt(slot);
      return i === undefined ? undefined : ctl.puzzle.islands[i]!.id;
    }
  );
  markSurvival();
  renderInfo();
  renderActions();
  if (mode === 'build') renderBuilder();
  if (mode === 'tutorial' && tutorialStep === 0 && ctl.selected !== null) {
    const i = ctl.islandAt(ctl.selected);
    if (i !== undefined && ctl.puzzle.islands[i]!.type === 'forest') {
      tutorialStep = 1;
      coach(`Its water terminal faces the wrong way. Press <b>Right</b> (turn clockwise) to face it toward the waterfall. <b>Left</b> turns the other way.`);
    }
  }
}

let prevActive = new Set<string>();

function markSurvival() {
  if (!ctl.puzzle.events?.length) return world.markSlots(new Set(), new Set());
  // Temporal rewinds move the clock back, so collapses follow clock time rather than the move count.
  const t = timeOf(ctl.state, ctl.moves);
  const gone = crumbledSlots(ctl.puzzle, t);
  const warn = new Set(ctl.puzzle.events.filter((e) => e.move === t + 1).map((e) => e.slot));
  const doomed = new Set(ctl.puzzle.events.filter((e) => e.move > t + 1).map((e) => e.slot));
  world.markSlots(gone, warn, doomed);
}

function onState(move: Move | null, undo: boolean) {
  world.syncState(
    (i) => ctl.state.slot[i]!,
    (i) => ctl.state.rot[i]!
  );
  // Chain reactions: islands that just came alive bloom (and sound) one link after another.
  const delays = chainDelays(prevSim, ctl.sim, undo);
  const added = world.applySim(ctl.sim, delays);
  audio.applySim(ctl.sim, delays, { undo });
  prevSim = ctl.sim;
  if (move && undo) audio.undo();
  else if (move && redoing) audio.redo();
  else if (move?.t === 'rot') audio.rotate(idAt(move.s));
  else if (move?.t === 'swap') audio.snap(idAt(move.b));
  else if (move && move.t !== 'wait') audio.power(move.t === 'phase' ? 'phase' : move.t);
  if (!undo) {
    const now = ctl.sim.secrets ?? [];
    const fresh = now.find((x) => !seenSecrets.has(x));
    for (const x of now) seenSecrets.add(x);
    if (fresh) {
      audio.discovery();
      toast(`Secret: ${SECRETS[fresh].name}. ${SECRETS[fresh].text}`);
    }
  }
  redoing = false;
  if (!undo && added.length) audio.connected(added);
  applyClimate();
  if (move && !undo) crossingEffect(move);
  const nowActive = new Set(Object.values(ctl.sim.islands).filter((s) => s.active && !s.scorched).map((s) => s.id));
  const restoredNow = [...nowActive].filter((id) => !prevActive.has(id)).length;
  prevActive = nowActive;
  void restoredNow;
  if (hintTarget) {
    hintTarget = null;
    coach(null);
  }
  if (!undo && Object.values(ctl.sim.islands).some((s) => s.lost) && (mode === 'survival' || mode === 'realities')) toast('An island fell with the ground.');
  if (vision !== 'normal') applyVision();
  onSelect();
  renderHud();
  if (mode === 'daily' && !offline) {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void api.progress(ctl.history).catch(() => undefined), 1200);
  }
  if (mode === 'build') {
    board?.absorb(ctl.state);
    scheduleWorldSave();
    return;
  }
  if (mode === 'architect') return;
  if (ctl.solved) void onSolved();
}

async function onSolved() {
  ctl.select(null);
  world.celebrate();
  audio.complete();
  if (mode === 'tutorial') {
    store.set('tutorial', '1');
    coach(`The forest drinks, and the desert oasis returns. That is the whole idea. <b>Now restore today’s world.</b>`);
    window.setTimeout(() => {
      coach(null);
      startDaily();
    }, 2600);
    return;
  }
  if (mode === 'inspect' || submitted) return;
  submitted = true;
  if (mode === 'test') {
    window.setTimeout(() => setBanner(`Solved in ${ctl.moves} (par ${ctl.puzzle.par}). Ready to share?`, { label: 'Publish', fn: () => void publishDraft() }), 900);
    return;
  }
  if (mode === 'campaign' || mode === 'survival' || mode === 'realities') {
    // Restoration: the camera pulls back to show every reality alive together (skipped with reduced motion).
    if (isMulti(ctl.puzzle) && activeR !== null) setReality(null);
    return void finishLevel();
  }
  if (mode === 'community') return void finishCommunity();
  if (mode === 'practice') {
    window.setTimeout(() => showResult(lastResult, true), 1400);
    return;
  }
  if (offline || !init.username) {
    window.setTimeout(() => showResult(null, false), 1400);
    return;
  }
  try {
    const [r] = await Promise.all([api.complete(ctl.history), new Promise((ok) => setTimeout(ok, 1500))]);
    lastResult = r;
    init.progress.completed = true;
    init.progress.score = r.score.total;
    init.progress.total = r.total;
    init.progress.streak = r.streak;
    profile.daily.total = r.total;
    showResult(r, false);
    void refreshProfile();
  } catch (e) {
    submitted = false;
    toast(e instanceof ApiError ? e.message : 'Could not save your result.');
    showResult(null, false);
  }
}

async function refreshProfile() {
  if (!loggedIn()) {
    profile = localProfile();
    return;
  }
  try {
    profile = mergeProfile(await api.profile(), localLevels());
  } catch {
    profile = mergeProfile(profile, localLevels());
  }
}

let syncing: Promise<void> | null = null;
/** Replays results the server has not confirmed, oldest first (later levels need the earlier ones). */
function syncPending(): Promise<void> {
  if (!loggedIn()) return Promise.resolve();
  syncing ??= (async () => {
    let q = pending();
    const sent = q.length;
    for (const item of [...q]) {
      try {
        const r = await api.level(item.kind, item.id, item.moves);
        const all = localLevels();
        record(all, item.id, r.best);
        store.set(levelsKey(), JSON.stringify(all));
      } catch (e) {
        if (!(e instanceof ApiError) || retryable(e)) break;
      }
      q = q.filter((x) => x.id !== item.id);
    }
    store.set(pendingKey(), JSON.stringify(q));
    if (sent && !q.length) await refreshProfile();
  })().finally(() => (syncing = null));
  return syncing;
}

/** Campaign, survival and architect results: verified by the server when logged in, kept locally otherwise. */
async function finishLevel() {
  if (!level || !levelKind) return;
  const l = level;
  const kind = levelKind;
  const moves = [...ctl.history];
  const value = kind === 'architect' ? ctl.sim.prosperity : undefined;
  const localStars = kind === 'architect' ? architectStars(value!, l.best ?? value!) : starsFor(l, ctl.sim, moves.length);
  const fragsBefore = profile.fragments.length;
  // Kept on the device first, so a failed request can never lose a completed level.
  const all = localLevels();
  const improved = record(all, l.id, { stars: localStars, moves: moves.length, ...(value !== undefined ? { value } : {}) });
  store.set(levelsKey(), JSON.stringify(all));
  let res: LevelResult | null = null;
  let unsynced = false;
  if (loggedIn()) {
    await syncPending();
    try {
      res = await api.level(kind, l.id, moves);
      const mine = localLevels();
      record(mine, l.id, res.best);
      store.set(levelsKey(), JSON.stringify(mine));
      await refreshProfile();
    } catch (e) {
      if (e instanceof ApiError && !retryable(e) && !pending().length) toast(e.message);
      else {
        store.set(pendingKey(), JSON.stringify(enqueue(pending(), { kind, id: l.id, moves, stars: localStars })));
        unsynced = true;
      }
      profile = mergeProfile(profile, localLevels());
    }
  } else profile = localProfile();
  res ??= { kind, id: l.id, stars: localStars, best: localLevels()[l.id]!, improved, ...(value !== undefined ? { value } : {}), newFragments: profile.fragments.slice(fragsBefore) };
  // The result is already saved (device first, then server), so the sequence can be skipped at any moment.
  if (kind === 'realities' && isMulti(ctl.puzzle)) await restorationSequence();
  window.setTimeout(() => showLevelResult(l, kind, res, localStars, value, unsynced), kind === 'architect' ? 200 : kind === 'realities' ? 0 : 1300);
}

/**
 * Restoration: each reality lights up in turn and energy crosses the fracture, then the result card.
 * About 2.4 s, skippable (tap, Skip or any key), and replaced by a short pause with reduced motion.
 */
function restorationSequence(): Promise<void> {
  const p = ctl.puzzle;
  if (world.reducedMotion) return new Promise((ok) => window.setTimeout(ok, 400));
  return new Promise((ok) => {
    const el = document.createElement('div');
    el.className = 'restore';
    el.setAttribute('role', 'status');
    el.innerHTML = '<p id="restore-text"></p><button class="btn ghost" id="restore-skip">Skip</button>';
    document.body.appendChild(el);
    const timers: number[] = [];
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('keydown', end);
      el.remove();
      ok();
    };
    const say = (t: string) => {
      const x = document.getElementById('restore-text');
      if (x) x.textContent = t;
    };
    const n = p.realities!.length;
    for (let r = 0; r < n; r++)
      timers.push(
        window.setTimeout(() => {
          const law = effectiveLaw(p, ctl.state, r);
          world.sweep(r, law.color, true);
          audio.reality(lawOf(p, r));
          say(`${law.name} restored`);
        }, 150 + r * 650)
      );
    timers.push(
      window.setTimeout(() => {
        const rifts = p.rifts ?? [];
        if (rifts.length) world.stream(rifts.map((x) => x.a), rifts.map((x) => x.b), '#ffe6a6', undefined, 48);
        world.celebrate();
        say(n === 2 ? 'Two realities. One world again.' : 'Every reality, one world again.');
      }, 150 + n * 650)
    );
    timers.push(window.setTimeout(end, 400 + n * 650 + 1100));
    el.onclick = end;
    window.addEventListener('keydown', end);
  });
}

function showLevelResult(l: Level, kind: LevelKind, r: LevelResult | null, localStars: number, value?: number, unsynced = false) {
  const m = $('result');
  const s = r?.stars ?? localStars;
  audio.achievement(s);
  const firstFrag = r?.newFragments?.[0];
  if (firstFrag) audio.fragment(firstFrag as IslandType);
  // Finishing this level is what opens the next one, whatever the server round trip did.
  const { next, open: nextOpen } = kind === 'campaign' ? nextLevel(CAMPAIGN, l, profile.levels) : kind === 'realities' ? (l.id === SIGNATURE.id ? { next: REALITIES[0], open: true } : nextLevel(REALITIES, l, profile.levels)) : { next: undefined, open: false };
  const gate = next && !nextOpen ? `<p class="small">${kind === 'realities' ? `Restore 3 of the 4 levels in Chapter ${l.chapter} to open Chapter ${next.chapter}.` : `Restore 7 of the 10 levels in Chapter ${l.chapter} to open Chapter ${next.chapter}.`}</p>` : '';
  const discs = r?.discoveries ?? [];
  if (discs.length) audio.discovery();
  const discHtml = discs.length
    ? `<ul class="list discoveries">${discs.map((d) => `<li><div><b>◆ ${escapeHtml(SECRETS[d.id as DiscoveryId]?.name ?? d.id)}</b> <span class="who">${d.first ? 'First in the whole community!' : d.finder ? `First found by u/${escapeHtml(d.finder)}` : 'New for you'}</span></div></li>`).join('')}</ul>`
    : (ctl.sim.secrets ?? []).length && !loggedIn()
      ? `<p class="small">Secret shown: ${(ctl.sim.secrets ?? []).map((x) => SECRETS[x].name).join(', ')}. Log in to record discoveries.</p>`
      : '';
  const sync = unsynced ? '<p class="small sync-note">Saved on this device. It syncs to your Reddit account automatically when the connection is back.</p>' : '';
  const head =
    kind === 'architect'
      ? `<div class="score"><b>${value}</b><span class="badge">prosperity · best known ${l.best}${l.bestExact ? '' : '+'}</span></div>${r?.rank ? `<p class="small">You rank #${r.rank} on this blueprint.</p>` : ''}`
      : `<div class="score"><b>${ctl.moves}</b><span class="badge">moves · par ${l.par}</span></div>`;
  const frags = r?.newFragments?.length ? `<p class="small">New fragment${r.newFragments.length > 1 ? 's' : ''} for My World: <b>${r.newFragments.map((t) => ISLANDS[t as IslandType]?.name ?? t).join(', ')}</b></p>` : '';
  m.innerHTML = `<div class="card">
    <div class="eyebrow">${kind === 'campaign' ? `Chapter ${l.chapter} · ${CHAPTERS[(l.chapter ?? 1) - 1]}` : kind === 'realities' ? (l.id === SIGNATURE.id ? 'Signature challenge · two realities' : `Parallel Realities · ${REALITY_CHAPTERS[(l.chapter ?? 1) - 1]}`) : kind === 'architect' ? 'Architect' : 'Survival'}</div>
    <h2 id="result-title">${escapeHtml(l.title)}</h2>
    <div class="big-stars">${stars(s)}</div>
    ${head}
    <p class="small">${kind === 'architect' ? '3★ matches the best layout the solver found; 2★ is 80%, 1★ is 50%.' : '1★ restored · 2★ within par · 3★ within par with every bonus.'}${r?.improved === false ? ' Your earlier best is kept.' : ''}</p>
    ${frags}${discHtml}${gate}${sync}
    <div class="btn-row">
      ${next ? `<button class="btn primary" id="r-next" ${nextOpen ? '' : 'disabled'}>Next level</button>` : ''}
      <button class="btn" id="r-retry">Retry</button>
      <button class="btn ghost" id="r-levels">${kind === 'campaign' || kind === 'realities' ? 'Levels' : 'Challenges'}</button>
      <button class="btn ghost" id="r-home">Home</button>
      ${postcardSupported() ? '<button class="btn ghost" id="r-postcard">Postcard</button>' : '<button class="btn ghost" id="r-copy">Copy result</button>'}
    </div>
    ${kind === 'architect' ? '<ul class="list" id="r-leaders"></ul>' : ''}
  </div>`;
  m.hidden = false;
  const nb = document.getElementById('r-next');
  if (nb && next) nb.onclick = () => startLevel(kind === 'realities' ? 'realities' : 'campaign', next);
  $('r-retry').onclick = () => startLevel(kind, l);
  const pc = document.getElementById('r-postcard');
  if (pc) pc.onclick = () => void sharePostcard(l, s, (r?.discoveries ?? []).map((d) => SECRETS[d.id as DiscoveryId]?.name ?? d.id));
  const cp = document.getElementById('r-copy');
  if (cp) cp.onclick = () => void copyResult(l, s);
  $('r-levels').onclick = () => {
    m.hidden = true;
    if (kind === 'campaign') showCampaign();
    else if (kind === 'realities') showRealities();
    else showChallenges();
  };
  $('r-home').onclick = () => showHome();
  if (kind === 'architect' && !offline)
    void api
      .architectLeaders(l.id)
      .then(({ leaders }) => {
        const ul = document.getElementById('r-leaders');
        if (ul) ul.innerHTML = leaders.map((x, i) => `<li><div><b>${i + 1}.</b> u/${escapeHtml(x.name)}</div><span>${x.value}</span></li>`).join('') || '<li>No architects yet.</li>';
      })
      .catch(() => undefined);
}

async function finishCommunity() {
  if (!entry) return;
  const e = entry;
  const m = $('result');
  let body = `<div class="score"><b>${ctl.moves}</b><span class="badge">moves · par ${e.puzzle.par}</span></div>`;
  if (loggedIn()) {
    try {
      const r = await api.communityComplete(e.meta.id, ctl.history);
      body += `<p class="small">${r.discovery.first ? '<b>New solution!</b> Nobody had restored it this way before.' : `Your solution is discovery #${r.discovery.index}.`} ${r.solutions} distinct solution${r.solutions === 1 ? '' : 's'} so far.</p>`;
    } catch (err) {
      body += `<p class="small">${err instanceof ApiError ? escapeHtml(err.message) : 'Result not saved.'}</p>`;
    }
  } else body += '<p class="small">Log in to Reddit to record your solution.</p>';
  m.innerHTML = `<div class="card">
    <div class="eyebrow">Community · u/${escapeHtml(e.meta.author)}</div><h2 id="result-title">${escapeHtml(e.puzzle.title)}</h2>${body}
    <div class="btn-row"><button class="btn primary" id="r-sol">Explore solutions</button><button class="btn" id="r-lib">Library</button><button class="btn ghost" id="r-home">Home</button></div>
    ${loggedIn() ? `<textarea class="note" id="r-note" maxlength="400" placeholder="Optional note (no spoilers)"></textarea><div class="btn-row"><button class="btn" id="r-invite">Invite the thread to play</button></div>` : ''}
    <ul class="list" id="r-sols" hidden></ul>
  </div>`;
  m.hidden = false;
  $('r-lib').onclick = () => void showCommunity();
  $('r-home').onclick = () => showHome();
  $('r-sol').onclick = async () => {
    const ul = $('r-sols');
    try {
      const { solutions } = await api.communitySolutions(e.meta.id);
      ul.innerHTML = solutions.map((s, i) => `<li><div><b>#${i + 1}</b> <span class="who">u/${escapeHtml(s.by)}</span></div><button data-code="${s.code}" data-i="${i + 1}">Inspect</button></li>`).join('') || '<li>No solutions recorded yet.</li>';
      ul.hidden = false;
      ul.querySelectorAll<HTMLButtonElement>('button[data-code]').forEach(
        (b) => (b.onclick = () => inspect(e.puzzle, b.dataset.code!, `Inspecting solution #${b.dataset.i}`, () => void playCommunity(e.meta.id)))
      );
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Solutions unavailable.');
    }
  };
  const inv = document.getElementById('r-invite');
  if (inv)
    inv.onclick = async () => {
      (inv as HTMLButtonElement).disabled = true;
      try {
        await api.communityComment(e.meta.id, (document.getElementById('r-note') as HTMLTextAreaElement | null)?.value ?? '');
        devvitToast('Posted to the thread.');
        inv.textContent = 'Posted';
      } catch (err) {
        (inv as HTMLButtonElement).disabled = false;
        toast(err instanceof ApiError ? err.message : 'Could not post the comment.');
      }
    };
}

// ---------------------------------------------------------------- HUD
function objectiveText(o: Objective, par = ctl?.puzzle.par ?? 0): string {
  switch (o.kind) {
    case 'activate':
      return `Restore the ${ISLANDS[o.type].name}`;
    case 'deliver':
      return `${RES_LABEL[o.res]} to the ${ISLANDS[o.to].name}`;
    case 'harmony':
      return 'Every island alive';
    case 'par':
      return `Within ${par} moves`;
    case 'noScorch':
      return 'Nothing scorched';
    case 'noFlood':
      return 'Nothing flooded';
    case 'produce':
      return `Produce ${o.n} ${RES_LABEL[o.res].toLowerCase()}`;
    case 'thrive':
      return 'Every village thriving';
    case 'prosper':
      return `Prosperity ${o.n}+`;
    case 'survive':
      return 'Every island survives';
  }
}

function hudLabel(): string {
  switch (mode) {
    case 'tutorial':
      return 'Tutorial';
    case 'campaign':
      return `Chapter ${level?.chapter} · Level ${level?.id.split('-')[1]}`;
    case 'architect':
      return 'Architect';
    case 'survival':
      return `Survival · turn ${ctl.moves}/${lastEvent(ctl.puzzle)}`;
    case 'realities':
      return `${level?.id === SIGNATURE.id ? 'Signature challenge' : `Realities ${level?.id.slice(1) ?? ''}`}${ctl.puzzle.events?.length ? ` · clock ${timeOf(ctl.state, ctl.moves)}/${lastEvent(ctl.puzzle)}` : ''}`;
    case 'community':
      return `Community · u/${entry?.meta.author ?? ''}`;
    case 'test':
      return 'Testing your puzzle';
    case 'build':
      return board?.kind === 'world' ? 'My World' : board?.kind === 'sandbox' ? 'Sandbox' : 'Puzzle editor';
    default:
      return `World #${init.world}${mode === 'inspect' ? ' · Archive' : ''}`;
  }
}

function renderHud() {
  const home = !$('home').hidden;
  $('top').hidden = false;
  $('actions').hidden = home;
  $('objectives').hidden = home || mode === 'build';
  const p = ctl.puzzle;
  $('world-label').textContent = hudLabel();
  $('world-title').textContent = p.title;
  const budget = mode === 'architect' ? (p.budget ?? 0) : 0;
  $('moves').textContent = String(ctl.moves);
  $('par-label').textContent = mode === 'architect' ? `/ ${budget} moves` : `/ par ${p.par}`;
  $('moves').parentElement!.hidden = mode === 'build';
  $('moves').parentElement!.classList.toggle('over', mode !== 'architect' && ctl.moves > p.par);
  const ul = $('objectives');
  const items = [
    ...p.required.map((o, i) => ({ o, met: ctl.sim.objectives.required[i]!, opt: false })),
    ...p.optional.map((o, i) => ({ o, met: ctl.sim.objectives.optional[i]!, opt: true })),
  ];
  let html = items
    .map(
      ({ o, met, opt }) =>
        `<li class="${opt ? 'opt' : ''} ${met ? 'met' : ''} ${o.kind === 'par' && !met ? 'fail' : ''}" title="${opt ? 'Bonus' : 'Required'}"><span class="dot">${met ? '✓' : ''}</span>${opt ? '★ ' : ''}${objectiveText(o)}</li>`
    )
    .join('');
  if (mode === 'architect' && level) {
    const v = ctl.sim.prosperity;
    html = `<li class="met prosper"><span class="dot">◆</span>Prosperity <b>${v}</b> / best ${level.best} ${stars(architectStars(v, level.best ?? v))}</li>` + html;
  }
  if (p.events?.length && mode !== 'build') {
    const t = timeOf(ctl.state, ctl.moves);
    const next = p.events.find((e) => e.move > t);
    const unit = mode === 'survival' ? 'move' : 'turn';
    html += `<li class="${next ? '' : 'met'}"><span class="dot">${next ? '!' : '✓'}</span>${next ? (next.move === t + 1 ? `Red ground falls after your next ${unit}` : `Next collapse at ${unit} ${next.move} (now ${t})`) : 'The ground is stable'}</li>`;
  }
  ul.innerHTML = html;
  renderActions();
  renderRealm();
}

function renderActions() {
  const can = interactive();
  const build = mode === 'build';
  ($('undo-btn') as HTMLButtonElement).disabled = !can || !ctl.history.length;
  ($('redo-btn') as HTMLButtonElement).disabled = !can || !ctl.redoStack.length;
  const canTurn = can && ctl.selected !== null && ctl.isMovable(ctl.selected);
  ($('rotate-btn') as HTMLButtonElement).disabled = !canTurn;
  ($('rotl-btn') as HTMLButtonElement).disabled = !canTurn;
  ($('move-btn') as HTMLButtonElement).disabled = !canTurn;
  $('move-btn').classList.toggle('primary', moveMode);
  const hb = $('hint-btn') as HTMLButtonElement;
  hb.hidden = build || mode === 'architect';
  hb.disabled = !can || ctl.solved;
  ($('reset-btn') as HTMLButtonElement).disabled = mode === 'inspect' ? false : !can || !ctl.history.length;
  $('reset-btn').querySelector('span')!.textContent = mode === 'inspect' ? 'Back' : 'Reset';
  $('reset-btn').hidden = build;
  const wait = $('wait-btn') as HTMLButtonElement;
  wait.hidden = !ctl.puzzle.events?.length || mode === 'build';
  wait.disabled = !can || !ctl.canMove({ t: 'wait' });
  const fin = $('finish-btn') as HTMLButtonElement;
  fin.hidden = mode !== 'architect';
  fin.disabled = !ctl.history.length || !ctl.sim.solved;
  fin.classList.toggle('primary', mode === 'architect' && !!level?.budget && ctl.moves >= level.budget);
}

function sideLabel(side: PortSide) {
  return side === 'D' ? 'below' : SIDE_NAME[side];
}

function renderInfo() {
  const el = $('info');
  if (ctl.selected === null) {
    el.hidden = true;
    return;
  }
  const i = ctl.islandAt(ctl.selected);
  if (i === undefined) {
    el.hidden = true;
    return;
  }
  const isl = ctl.puzzle.islands[i]!;
  const def = ISLANDS[isl.type];
  const st = ctl.sim.islands[isl.id];
  const rot = ctl.state.rot[i]!;
  const ports = def.ports
    .map((p) => {
      const side = p.side === 'D' ? 'D' : (((p.side + rot) % 4) as 0 | 1 | 2 | 3);
      const res = p.res === 'crystal' ? 'crystal' : p.res;
      const flow = p.dir === 'in' ? st?.inputs.find((f) => f.res === p.res) : undefined;
      const amt = p.dir === 'in' ? (flow ? ` <b class="${flow.have >= flow.need ? 'ok' : 'short'}">${flow.have}/${p.amount ?? 1}</b>` : '') : p.amount ? ` <b>${p.amount}</b>` : '';
      const verb = p.dir === 'in' ? (p.optional ? 'accepts' : 'needs') : p.res === 'crystal' ? 'beams' : p.amount === 0 ? 'passes on' : 'sends';
      return `<span>${iconImg(res, 16)} ${verb}${amt} ${p.res === 'relay' ? 'anything' : RES_LABEL[res].toLowerCase()} ${p.dir === 'in' ? 'from' : 'to'} ${sideLabel(side)}</span>`;
    })
    .join('');
  const tag = st?.lost
    ? '<span class="tag bad">Fell</span>'
    : st?.scorched
      ? '<span class="tag bad">Scorched</span>'
      : st?.flooded
        ? '<span class="tag bad">Flooded</span>'
        : st?.thriving
          ? '<span class="tag on">Thriving</span>'
          : st?.active
            ? '<span class="tag on">Restored</span>'
            : `<span class="tag">Needs ${(st?.missing ?? []).map((r) => RES_LABEL[r].toLowerCase()).join(', ') || 'input'}</span>`;
  const variant = mode === 'build' && board?.kind === 'world' ? board.pieceAt(ctl.selected)?.variant : undefined;
  el.innerHTML = `<h3>${def.name}${isl.fixed ? ' ⚓' : ''} ${tag}</h3><p>${def.blurb}</p><div class="ports">${ports}</div>${variant && variant !== 'classic' ? `<p class="small">Style: ${variant}</p>` : ''}`;
  el.hidden = false;
}

// ---------------------------------------------------------------- daily results
function shareText(r: CompleteResponse | null): string {
  const p = init.puzzle;
  const lines = [`FRACTURE · World #${init.world} · ${p.title}`];
  if (r) {
    lines.push(`Restored in ${r.moves} moves (par ${r.par}) · ${r.score.total} pts${r.score.perfect ? ' · flawless' : ''}`);
    if (r.streak > 1) lines.push(`${r.streak}-day restoration streak`);
  } else lines.push(`Restored in ${ctl.moves} moves (par ${p.par})`);
  lines.push('Can you rebuild it?');
  return lines.join('\n');
}

function showResult(r: CompleteResponse | null, practice: boolean) {
  const m = $('result');
  if (r && !practice) {
    audio.achievement(3);
    if (r.streak > 1) audio.streak();
  }
  const sub = init.subreddit;
  const p = init.puzzle;
  const optionalMet = ctl.sim.objectives.optional.filter(Boolean).length;
  let body: string;
  if (r) {
    const d = r.discovery;
    const disc = d.first
      ? `<b>First discovery!</b> You are the first to restore this exact configuration (#${d.index}${init.community.possible > 0 ? ` of ${r.community.possible} possible` : ''}).`
      : `Your configuration is discovery <b>#${d.index}</b>, first found by u/${d.firstBy ?? 'someone'}. ${d.finders} restorer${d.finders === 1 ? '' : 's'} built it.`;
    body = `
      <div class="score"><b>${r.score.total}</b>${r.score.perfect ? '<span class="badge">Flawless</span>' : ''}${r.repeat ? '<span class="badge">Already counted</span>' : ''}</div>
      <div class="rows">
        <span>Restoration</span><span>${r.score.base}</span>
        <span>Bonus objectives (${r.optionalMet})</span><span>+${r.score.bonus}</span>
        <span>Moves ${r.moves} / par ${r.par}</span><span>${r.score.movePenalty ? `−${r.score.movePenalty}` : '0'}</span>
        <span>Hints</span><span>${r.score.hintPenalty ? `−${r.score.hintPenalty}` : '0'}</span>
      </div>
      <div class="stats">
        <div><b>${r.streak}</b><span>day streak</span></div>
        <div><b>#${r.rank}</b><span>of ${r.community.players} today</span></div>
        <div><b>${r.total}</b><span>worlds restored</span></div>
      </div>
      <div class="discovery">${disc}<br/><span class="small">${r.community.discoveries} distinct restorations found by the community today${r.community.possible > 0 ? ` · ${r.community.possible} exist` : ''}.</span></div>`;
  } else {
    body = `
      <div class="score"><b>${ctl.moves}</b><span class="badge">moves · par ${p.par}</span></div>
      <p class="small">${practice ? 'Practice runs are not scored again.' : offline ? 'You are offline, so this result was not saved.' : 'Log in to Reddit to save your score, streak and discoveries.'} Bonus objectives met: ${optionalMet}/${p.optional.length}.</p>`;
  }
  m.innerHTML = `<div class="card">
    <div class="eyebrow">World #${init.world} restored</div>
    <h2 id="result-title">${p.title}</h2>
    ${body}
    <div class="btn-row">
      <button class="btn primary" id="r-share">Share result</button>
      <button class="btn" id="r-archive">World Archive</button>
    </div>
    ${r && !practice ? `<textarea class="note" id="r-note" maxlength="400" placeholder="Optional note for the thread (no spoilers)"></textarea>
    <div class="btn-row"><button class="btn" id="r-comment">Comment my result</button><button class="btn ghost" id="r-practice">Practice again</button></div>` : `<div class="btn-row"><button class="btn ghost" id="r-practice">Practice again</button>${!init.username && !offline ? '<button class="btn" id="r-login">Log in to save</button>' : '<button class="btn ghost" id="r-close">Close</button>'}</div>`}
    <div class="btn-row"><button class="btn ghost" id="r-home">Home: campaign, challenges, my world</button></div>
    ${sub ? `<p class="small">A new world fractures every day at 00:00 UTC. <button class="link" id="r-sub">Subscribe to r/${sub}</button> to catch tomorrow’s.</p>` : ''}
  </div>`;
  m.hidden = false;
  $('r-home').onclick = () => showHome();
  $('r-share').onclick = async () => {
    try {
      await showShareSheet({ title: 'FRACTURE', text: shareText(r) });
    } catch {
      try {
        await navigator.clipboard.writeText(shareText(r));
        toast('Result copied (spoiler-free).');
      } catch {
        toast('Sharing is not available here.');
      }
    }
  };
  $('r-archive').onclick = () => openArchive(false);
  $('r-practice').onclick = () => {
    m.hidden = true;
    startDaily(true);
  };
  const close = document.getElementById('r-close');
  if (close) close.onclick = () => (m.hidden = true);
  const login = document.getElementById('r-login');
  if (login)
    login.onclick = async () => {
      const mod = await import('@devvit/web/client');
      try {
        mod.showLoginPrompt();
      } catch {
        toast('Open this post on Reddit to log in.');
      }
    };
  const cm = document.getElementById('r-comment');
  if (cm)
    cm.onclick = async () => {
      const note = (document.getElementById('r-note') as HTMLTextAreaElement | null)?.value ?? '';
      (cm as HTMLButtonElement).disabled = true;
      try {
        await api.comment(note);
        devvitToast('Posted to the thread.');
        cm.textContent = 'Posted';
      } catch (e) {
        (cm as HTMLButtonElement).disabled = false;
        toast(e instanceof ApiError ? e.message : 'Could not post the comment.');
      }
    };
  const s = document.getElementById('r-sub');
  if (s)
    s.onclick = async () => {
      try {
        await api.subscribe();
        devvitToast(`Subscribed to r/${sub}.`);
        s.textContent = `Subscribed to r/${sub}`;
      } catch (e) {
        toast(e instanceof ApiError ? e.message : 'Could not subscribe right now.');
      }
    };
}

// ---------------------------------------------------------------- archive
async function openArchive(spoilers: boolean) {
  const m = $('archive');
  const fromResult = !$('result').hidden;
  $('result').hidden = true;
  const close = () => {
    m.hidden = true;
    if (fromResult && mode !== 'inspect') $('result').hidden = false;
    else if (document.body.classList.contains('at-home')) showHome();
  };
  m.hidden = false;
  m.innerHTML = `<div class="card"><div class="eyebrow">World #${init.world}</div><h2>World Archive</h2><p class="small">Loading…</p></div>`;
  let data: ArchiveResponse;
  try {
    if (offline) throw new ApiError('The archive needs a connection.');
    data = await api.archive(spoilers);
  } catch (e) {
    const forbidden = e instanceof ApiError && e.code === 'forbidden';
    m.innerHTML = `<div class="card"><div class="eyebrow">World #${init.world}</div><h2>World Archive</h2>
      <p class="small">${forbidden ? 'Every configuration players have restored today lives here. To protect the puzzle it stays hidden until you restore the world yourself.' : e instanceof Error ? e.message : 'Unavailable.'}</p>
      <div class="btn-row">${forbidden ? '<button class="btn" id="a-spoil">Reveal spoilers anyway</button>' : ''}<button class="btn primary" id="a-close">Back</button></div></div>`;
    $('a-close').onclick = close;
    const sp = document.getElementById('a-spoil');
    if (sp) sp.onclick = () => openArchive(true);
    return;
  }
  const c = data.community;
  const entries = data.entries.length
    ? data.entries
        .map(
          (e) =>
            `<li><div><b>#${e.index}</b> <span class="who">first by u/${escapeHtml(e.by)} · ${e.finders} restorer${e.finders === 1 ? '' : 's'}</span></div><button data-code="${e.code}" data-index="${e.index}">Inspect</button></li>`
        )
        .join('')
    : '<li>No restorations yet. Be the first.</li>';
  const leaders = data.leaders.length
    ? data.leaders
        .map((l, i) => `<li class="${data.me && data.me.rank === i + 1 ? 'me' : ''}"><div><b>${i + 1}.</b> u/${escapeHtml(l.name)}</div><span>${l.score} pts · ${l.moves} moves</span></li>`)
        .join('')
    : '<li>No scores yet today.</li>';
  m.innerHTML = `<div class="card">
    <div class="eyebrow">World #${init.world} · ${init.puzzle.title}</div><h2>World Archive</h2>
    <p class="small">${c.players} restorer${c.players === 1 ? '' : 's'} today · ${c.discoveries} distinct configuration${c.discoveries === 1 ? '' : 's'} discovered${c.possible > 0 ? ` of ${c.possible} possible` : ''}.</p>
    <div class="tabs" role="tablist"><button role="tab" aria-selected="true" id="t-disc">Discoveries</button><button role="tab" aria-selected="false" id="t-lead">Leaderboard</button></div>
    <ul class="list" id="l-disc">${entries}</ul>
    <ul class="list" id="l-lead" hidden>${leaders}</ul>
    ${data.me ? `<p class="small">You are #${data.me.rank} with ${data.me.score} pts.</p>` : ''}
    <div class="btn-row"><button class="btn primary" id="a-close">Back</button>${init.subreddit ? '<button class="btn" id="a-discuss">Discuss in comments</button>' : ''}</div>
  </div>`;
  $('a-close').onclick = close;
  const tabs: [string, string][] = [
    ['t-disc', 'l-disc'],
    ['t-lead', 'l-lead'],
  ];
  for (const [t, l] of tabs)
    $(t).onclick = () => {
      for (const [t2, l2] of tabs) {
        $(t2).setAttribute('aria-selected', String(t2 === t));
        $(l2).hidden = l2 !== l;
      }
    };
  const discuss = document.getElementById('a-discuss');
  if (discuss)
    discuss.onclick = () => {
      try {
        navigateTo(`https://www.reddit.com/r/${init.subreddit}/`);
      } catch {
        toast('Open the post comments below the game.');
      }
    };
  m.querySelectorAll<HTMLButtonElement>('button[data-code]').forEach((b) => {
    b.onclick = () => inspect(init.puzzle, b.dataset.code!, `Inspecting discovery #${b.dataset.index}`, () => startDaily(true));
  });
}

function inspect(puzzle: GeneratedPuzzle, code: string, label: string, back: () => void) {
  const st = decodeState(puzzle, code);
  if (!st) return toast('That configuration could not be loaded.');
  if (ctl.puzzle.id !== puzzle.id || mode === 'build') load(puzzle);
  hideOverlays();
  mode = 'inspect';
  inspectBack = back;
  ctl.load(st);
  setBanner(label, { label: 'Back', fn: back });
  renderHud();
}

// ---------------------------------------------------------------- hints & controls
async function hint() {
  if (!interactive() || ctl.solved || mode === 'build' || mode === 'architect') return;
  let move: Move | null;
  try {
    if (mode !== 'daily' || offline) {
      const { hintMove } = await import('../../shared/engine/solver');
      // Star levels: the 3-star route within par. Daily score: a bonus is worth a few moves over par.
      const slack = mode === 'daily' || mode === 'practice' ? BONUS_SLACK : 0;
      move = hintMove(ctl.puzzle, ctl.state, 120_000, ctl.moves, slack);
    } else {
      const r = await api.hint(ctl.history);
      move = r.move;
      init.progress.hints = r.hints;
    }
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No hint available right now.');
    return;
  }
  if (!move) return toast('No path found from here. Try Undo or Reset.');
  hintTarget = move;
  // Show the reality the hint is about, so its island is on screen.
  if (isMulti(ctl.puzzle)) {
    const focus = move.t === 'gravity' || move.t === 'thermal' ? move.r : move.t === 'rot' ? slotReality(move.s) : move.t === 'swap' || move.t === 'link' || move.t === 'phase' ? slotReality(move.a) : null;
    if (focus !== null && focus !== activeR) {
      activeR = focus;
      world.setActiveReality(focus);
      renderRealm();
    }
  }
  const name = (slot: number) => {
    const i = ctl.islandAt(slot);
    return i === undefined ? 'that island' : `the ${ISLANDS[ctl.puzzle.islands[i]!.type].name}`;
  };
  if (move.t === 'wait') coach('Hint: wait one turn.');
  else if (move.t === 'gravity') coach(`Hint: use <b>Gravity Flip</b> in the ${realityName(move.r)} reality.`);
  else if (move.t === 'thermal') coach(`Hint: use <b>Thermal Inversion</b> in the ${realityName(move.r)} reality.`);
  else if (move.t === 'rewind') coach('Hint: use <b>Temporal Rewind</b>.');
  else if (move.t === 'link') {
    ctl.select(move.a);
    coach(`Hint: use <b>Quantum Link</b> to aim this crystal at ${name(move.b)} (${realityName(slotReality(move.b))} reality).`);
  } else if (move.t === 'phase') {
    ctl.select(move.a);
    coach(`Hint: <b>Phase Shift</b> ${name(move.a)} into the ${realityName(slotReality(move.b))} reality (slot ${slotLabel(move.b)}).`);
  } else if (move.t === 'rot') {
    ctl.select(move.s);
    coach(`Hint: turn ${name(move.s)} ${move.ccw ? '<b>Left</b> (counter-clockwise)' : '<b>Right</b> (clockwise)'}.`);
  } else {
    ctl.select(move.a);
    const empty = ctl.islandAt(move.b) === undefined;
    coach(`Hint: press <b>Move</b> and put ${name(move.a)} ${empty ? 'on the empty spot' : `in place of ${name(move.b)}`} (slot ${slotLabel(move.b)}).`);
  }
  audio.hint();
}

/** Human-readable grid position, e.g. "row 2, column 3". */
function slotLabel(id: number): string {
  const s = ctl.puzzle.slots.find((x) => x.id === id);
  if (!s) return '?';
  const minX = Math.min(...ctl.puzzle.slots.map((x) => x.x));
  const minZ = Math.min(...ctl.puzzle.slots.map((x) => x.z));
  return `row ${s.z - minZ + 1}, column ${s.x - minX + 1}${s.level ? ', upper tier' : ''}`;
}

function moveSelected(side: 0 | 1 | 2 | 3) {
  if (ctl.selected === null) return;
  const s = ctl.puzzle.slots.find((x) => x.id === ctl.selected)!;
  const [dx, dz] = SIDE_VEC[side];
  const target = ctl.puzzle.slots.find((x) => x.x === s.x + dx && x.z === s.z + dz && x.level === s.level);
  if (target) tryMove({ t: 'swap', a: s.id, b: target.id });
}

function cycleSelection(dir: 1 | -1) {
  const slots = ctl.puzzle.islands
    .map((_, i) => ctl.state.slot[i]!)
    .filter((s) => s >= 0)
    .sort((a, b) => a - b);
  if (!slots.length) return;
  const cur = ctl.selected === null ? -1 : slots.indexOf(ctl.selected);
  ctl.select(slots[(cur + dir + slots.length) % slots.length]!);
}

/** Mute button and sliders mirror the saved audio settings. */
function syncAudioUi() {
  const st = audio.settings;
  const btn = $('mute-btn');
  btn.setAttribute('aria-pressed', String(st.muted));
  btn.setAttribute('aria-label', st.muted ? 'Sound off: turn sound on' : 'Sound on: mute');
  btn.classList.toggle('muted', st.muted);
  for (const key of ['master', 'env', 'interact', 'effects', 'atmos'] as const) ($(`vol-${key}`) as HTMLInputElement).value = String(Math.round(st[key] * 100));
  $('volumes').classList.toggle('off', st.muted);
}

function applySettings() {
  const motion = store.get('motion') === '1';
  const sound = store.get('sound') !== '0';
  const badges = store.get('badges') !== '0';
  ($('opt-motion') as HTMLInputElement).checked = motion || prefersReduced;
  ($('opt-sound') as HTMLInputElement).checked = sound;
  ($('opt-badges') as HTMLInputElement).checked = badges;
  audio.set({ muted: !sound });
  syncAudioUi();
  document.body.classList.toggle('reduce-motion', motion);
  if (world) {
    world.reducedMotion = motion || prefersReduced;
    world.badgeOpacity = badges ? 1 : 0;
  }
}

function redo() {
  redoing = true;
  ctl.redo();
  redoing = false;
}

function backFromInspect() {
  if (inspectBack) inspectBack();
  else startDaily(true);
}

function wireUi() {
  $('rotate-btn').onclick = () => rotate(false);
  $('rotl-btn').onclick = () => rotate(true);
  $('move-btn').onclick = () => setMoveMode(!moveMode);
  $('undo-btn').onclick = () => (setMoveMode(false), ctl.undo());
  $('redo-btn').onclick = () => (setMoveMode(false), redo());
  $('hint-btn').onclick = () => void hint();
  $('wait-btn').onclick = () => tryMove({ t: 'wait' });
  $('finish-btn').onclick = () => {
    if (mode !== 'architect' || submitted) return;
    submitted = true;
    world.celebrate();
    audio.complete();
    void finishLevel().finally(() => (submitted = false));
  };
  $('reset-btn').onclick = () => {
    if (mode === 'inspect') return backFromInspect();
    if (ctl.moves > 0) audio.reset(); // the world exhales before it restarts
    ctl.reset();
  };
  $('home-btn').onclick = () => showHome();
  $('archive-btn').onclick = () => void openArchive(false);
  $('brand').onclick = () => coach($('coach').hidden ? `${escapeHtml(ctl.puzzle.story)}` : null);
  $('settings-btn').onclick = () => ($('settings').hidden = !$('settings').hidden);
  // Audio starts only from a real gesture inside the game (never while someone scrolls past the post).
  for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.addEventListener(ev, () => audio.unlock(), { capture: true, passive: true });
  $('mute-btn').onclick = () => {
    const muted = !audio.settings.muted;
    store.set('sound', muted ? '0' : '1');
    ($('opt-sound') as HTMLInputElement).checked = !muted;
    audio.set({ muted });
    syncAudioUi();
  };
  for (const key of ['master', 'env', 'interact', 'effects', 'atmos'] as const) {
    const el = $(`vol-${key}`) as HTMLInputElement;
    el.addEventListener('input', () => audio.set({ [key]: Number(el.value) / 100 }));
  }
  for (const [id, key] of [
    ['opt-motion', 'motion'],
    ['opt-sound', 'sound'],
    ['opt-badges', 'badges'],
  ] as const) {
    $(id).addEventListener('change', (e) => {
      store.set(key, (e.target as HTMLInputElement).checked ? '1' : '0');
      applySettings();
    });
  }
  $('replay-tutorial').onclick = () => {
    $('settings').hidden = true;
    startTutorial();
  };
  for (const id of ['result', 'archive', 'menu']) {
    $(id).addEventListener('click', (e) => {
      if (e.target === $(id)) $(id).hidden = true;
    });
  }
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (!$('home').hidden) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      $('settings').hidden = true;
      $('archive').hidden = true;
      if (moveMode) setMoveMode(false);
      else ctl.select(null);
    } else if (k === 'r' && !e.shiftKey) rotate(false);
    else if (k === 'q' || (k === 'r' && e.shiftKey)) rotate(true);
    else if (k === 'm') setMoveMode(!moveMode);
    else if (k === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey) redo();
    else if (k === 'z') ctl.undo();
    else if (k === 'y') redo();
    else if (k === 'h') void hint();
    else if (k === 'w' && ctl.puzzle.events?.length) tryMove({ t: 'wait' });
    else if (isMulti(ctl.puzzle) && /^[0-9]$/.test(k) && Number(k) <= (ctl.puzzle.realities?.length ?? 1)) setReality(k === '0' ? null : Number(k) - 1);
    else if (isMulti(ctl.puzzle) && k === 'v') cycleVision();
    else if (k === 'g' && ctl.puzzle.powers?.gravity) usePower('gravity');
    else if (k === 't' && ctl.puzzle.powers?.thermal) usePower('thermal');
    else if (k === 'l' && ctl.puzzle.powers?.link) usePower('link');
    else if (k === 'b' && ctl.puzzle.powers?.rewind) usePower('rewind');
    else if (k === 'p' && ctl.puzzle.powers?.phase) usePower('phase');
    else if (k === ']' || k === 'n') cycleSelection(1);
    else if (k === '[' || k === 'p') cycleSelection(-1);
    else if (k === 'arrowup') moveSelected(0);
    else if (k === 'arrowright') moveSelected(1);
    else if (k === 'arrowdown') moveSelected(2);
    else if (k === 'arrowleft') moveSelected(3);
    else return;
    e.preventDefault();
  });
  // Debug/QA hook for automated tests; read-only snapshot plus navigation used by the e2e suite.
  (window as unknown as { __fracture: unknown }).__fracture = {
    state: () => ({ mode, moves: ctl.moves, solved: ctl.solved, selected: ctl.selected, puzzle: ctl.puzzle.id, fps: world.fps, sim: ctl.sim, home: !$('home').hidden, board: board?.pieces.length ?? null }),
    project: (slot: number) => world.project(slot, 2.3), // just above the island top surface: where a player taps
    audio: () => audio.debug(),
    peak: () => audio.peak(),
    orbit: (deg: number) => world.orbitBy((deg * Math.PI) / 180),
    fixed: () => ctl.puzzle.islands.map((isl, i) => (isl.fixed ? ctl.state.slot[i]! : -1)).filter((x) => x >= 0),
    occupied: () => ctl.puzzle.slots.map((s) => s.id).filter((id) => ctl.islandAt(id) !== undefined),
    reality: () => ({ active: activeR, vision, state: ctl.state }),
    ghosts: () => world.ghostInfo(),
    tilt: (deg: number) => world.tiltTo(deg),
    // QA only: plays a move through the same path as the controls (evidence captures).
    move: (m: Move) => tryMove(m),
    // QA only: opens a reality level directly (the server still enforces gating when a result is saved).
    openReality: (id: string) => {
      const l = [SIGNATURE, ...REALITIES].find((x) => x.id === id);
      if (l) startLevel('realities', l);
    },
  };
}

// ---------------------------------------------------------------- parallel realities UI
function renderRealm() {
  const el = document.getElementById('realm');
  if (!el || !ctl) return;
  const p = ctl.puzzle;
  const multi = isMulti(p) && $('home').hidden === true;
  el.hidden = !multi;
  document.body.classList.toggle('multi', multi);
  if (!multi) return;
  const n = p.realities!.length;
  // A dot marks a reality that still has a dormant island (an unresolved dependency).
  const pending = (r: number) => p.islands.some((isl, i) => (ctl.state.slot[i] ?? -1) >= 0 && slotReality(ctl.state.slot[i]!) === r && !ISLANDS[isl.type].source && !ctl.sim.islands[isl.id]?.active);
  const chips = p.realities!.map((_, r) => {
    const law = effectiveLaw(p, ctl.state, r);
    return `<button class="chip ${activeR === r ? 'on' : ''}" data-r="${r}" style="--law:${law.color}" title="${escapeHtml(law.rule)} (key ${r + 1})" aria-pressed="${activeR === r}"><i></i>${law.name}${law.flipped ? ' ⇅' : ''}${law.cooled ? ' ❄' : ''}${pending(r) ? '<em class="pend" aria-label="has dormant islands"></em>' : ''}</button>`;
  });
  chips.push(`<button class="chip ${activeR === null ? 'on' : ''}" data-r="all" title="Show every reality (key 0)" aria-pressed="${activeR === null}">${n === 2 ? 'Both' : 'All'}</button>`);
  chips.push(`<button class="chip vision" id="vision-btn" title="Reality Vision (V): Normal, Resource, Hazard, Quantum">Vision: ${VISION_NAME[vision]}</button>`);
  const can = interactive();
  const powers = (Object.entries(p.powers ?? {}) as [Power, number][])
    .filter(([, c]) => c > 0)
    .map(([pw]) => {
      const left = chargesLeft(p, ctl.state, pw);
      const armed = (pw === 'link' && linkMode) || (pw === 'phase' && moveMode && ctl.selected !== null);
      return `<button class="power ${armed ? 'on' : ''}" data-pw="${pw}" ${left <= 0 || !can ? 'disabled' : ''} title="${escapeHtml(POWERS[pw].rule)}"><b>${POWERS[pw].name}</b><span>${left} left · ${POWERS[pw].key}</span></button>`;
    })
    .join('');
  $('realm-chips').innerHTML = chips.join('');
  $('realm-powers').innerHTML = powers;
  $('realm-powers').hidden = !powers;
  el.querySelectorAll<HTMLButtonElement>('button[data-r]').forEach((b) => (b.onclick = () => setReality(b.dataset.r === 'all' ? null : Number(b.dataset.r))));
  el.querySelectorAll<HTMLButtonElement>('button[data-pw]').forEach((b) => (b.onclick = () => usePower(b.dataset.pw as Power)));
  $('vision-btn').onclick = () => cycleVision();
  renderLegend();
}

/**
 * Reality Vision legend: what the current lens means in words and icons (never colour alone),
 * computed from the same simulation and laws the solver uses.
 */
function renderLegend() {
  const el = document.getElementById('vision-legend');
  if (!el) return;
  el.hidden = vision === 'normal';
  if (vision === 'normal') return;
  const p = ctl.puzzle;
  const now = timeOf(ctl.state, ctl.moves);
  const inR = (r: number) => p.islands.flatMap((isl, i) => ((ctl.state.slot[i] ?? -1) >= 0 && slotReality(ctl.state.slot[i]!) === r ? [{ isl, st: ctl.sim.islands[isl.id], slot: ctl.state.slot[i]! }] : []));
  const rows = p.realities!.map((_, r) => {
    const law = effectiveLaw(p, ctl.state, r);
    const here = inR(r);
    const bits: string[] = [];
    if (vision === 'resource') {
      const live = here.filter((h) => h.st?.active).length;
      bits.push(`◉ ${live}/${here.length} alive`);
      const short = new Map<string, number>();
      for (const h of here) for (const f of h.st?.inputs ?? []) if (f.have < f.need) short.set(f.res, (short.get(f.res) ?? 0) + f.need - f.have);
      bits.push(short.size ? `▼ short: ${[...short].map(([res, k]) => `${res} ${k}`).join(', ')}` : '✓ no shortfall');
    } else if (vision === 'hazard') {
      if (law.cooled) bits.push('❄ cooled: vents tame');
      else if (law.overheated) bits.push('🔥 overheated: vents burn, springs thaw');
      else if (law.hazards) bits.push('⚠ vents burn what they face');
      if (law.frozenSprings) bits.push('❄ springs frozen');
      const scorched = here.filter((h) => h.st?.scorched).length;
      const flooded = here.filter((h) => h.st?.flooded).length;
      if (scorched) bits.push(`✕ ${scorched} scorched`);
      if (flooded) bits.push(`≈ ${flooded} flooded`);
      const doom = (p.events ?? []).filter((e) => e.move > now && slotReality(e.slot) === r);
      if (doom.length) bits.push(`⌛ ${doom.length} crumbling (move ${Math.min(...doom.map((e) => e.move))})`);
      if (bits.length === 0) bits.push('✓ safe');
    } else {
      const rifts = (p.rifts ?? []).filter((x) => slotReality(x.a) === r || slotReality(x.b) === r).length;
      const twins = (p.entangled ?? []).filter((e) => here.some((h) => h.isl.id === e.a || h.isl.id === e.b)).length;
      const crystals = here.filter((h) => h.isl.type === 'crystal').length;
      if (rifts) bits.push(`◈ ${rifts} rift${rifts > 1 ? 's' : ''}`);
      if (twins) bits.push(`∞ ${twins} entangled`);
      if (crystals) bits.push(`◆ ${crystals} crystal${crystals > 1 ? 's' : ''}`);
      if (law.flipped) bits.push('⇅ gravity reversed');
      const pend = (p.events ?? []).filter((e) => e.move > now && slotReality(e.slot) === r);
      if (pend.length) bits.push(`⌛ ${pend.length} temporal event${pend.length > 1 ? 's' : ''} pending`);
      if (bits.length === 0) bits.push('no quantum links');
    }
    return `<li style="--law:${law.color}"><i></i><b>${law.name}</b> ${bits.map((b) => `<span>${escapeHtml(b)}</span>`).join('')}</li>`;
  });
  const key = vision === 'resource' ? 'Bright = alive · grey = dormant' : vision === 'hazard' ? 'Red = scorched, flooded or doomed' : 'Violet = rifts, crystals, twins';
  el.innerHTML = `<p>${VISION_NAME[vision]} Vision · ${key}</p><ul>${rows.join('')}</ul>`;
}

/**
 * Result postcards: a snapshot of the restored 3D world with the level, stars and secrets, saved as an image.
 * Offered only where the platform can share or download a file (standalone pages, or Web Share with files);
 * inside the Reddit post's embedded view the button is not shown.
 */
function postcardSupported(): boolean {
  try {
    const top = window.top === window;
    const share = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] });
    return top || share;
  } catch {
    return false;
  }
}

/** Text share fallback where an image cannot be saved (e.g. inside the Reddit post view). */
async function copyResult(l: Level, s: number) {
  const laws = (l.realities ?? []).map((r) => LAWS[r.law].name).join(' + ');
  const text = `FRACTURE${laws ? ` · ${laws}` : ''} · ${l.title} ${'★'.repeat(s)}${'☆'.repeat(3 - s)} in ${ctl.moves} moves (par ${l.par})`;
  try {
    await navigator.clipboard.writeText(text);
    toast('Result copied. Paste it in a comment.');
  } catch {
    toast(text);
  }
}

async function sharePostcard(l: Level, s: number, secrets: string[]) {
  const img = new Image();
  img.src = world.snapshot();
  await img.decode().catch(() => undefined);
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 675;
  const g = c.getContext('2d');
  if (!g) return toast('Postcards are not supported here.');
  const k = Math.max(c.width / (img.width || 1), c.height / (img.height || 1));
  g.fillStyle = '#0b1426';
  g.fillRect(0, 0, c.width, c.height);
  if (img.width) g.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
  const grad = g.createLinearGradient(0, c.height - 220, 0, c.height);
  grad.addColorStop(0, 'rgba(5,8,15,0)');
  grad.addColorStop(1, 'rgba(5,8,15,0.92)');
  g.fillStyle = grad;
  g.fillRect(0, c.height - 220, c.width, 220);
  g.fillStyle = '#f4ebdd';
  g.font = '600 22px system-ui, sans-serif';
  const laws = (l.realities ?? []).map((r) => LAWS[r.law].name).join(' + ');
  g.fillText(`FRACTURE${laws ? ` · Parallel Realities · ${laws}` : ''}`, 40, c.height - 128);
  g.font = '700 46px Georgia, serif';
  g.fillText(l.title, 40, c.height - 76);
  g.font = '500 24px system-ui, sans-serif';
  g.fillStyle = '#ffc24a';
  g.fillText(`${'★'.repeat(s)}${'☆'.repeat(3 - s)}  ·  ${ctl.moves} moves (par ${l.par})${secrets.length ? `  ·  ◆ ${secrets.join(', ')}` : ''}`, 40, c.height - 34);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  if (!blob) return toast('Could not make the postcard.');
  const file = new File([blob], `fracture-${l.id}.jpg`, { type: 'image/jpeg' });
  try {
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) return void (await navigator.share({ files: [file], title: `FRACTURE · ${l.title}` }));
  } catch {
    /* cancelled share falls through to a download */
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Postcard saved.');
}

/** The powers a level grants, with their charges and rules (empty when none). */
function powerList(p: GeneratedPuzzle): string {
  const list = (Object.entries(p.powers ?? {}) as [Power, number][]).filter(([, n]) => n > 0);
  return list.length ? ` Powers: ${list.map(([pw, n]) => `<b>${POWERS[pw].name}</b> ×${n} (${POWERS[pw].key})`).join(', ')}.` : '';
}

function cycleVision() {
  vision = VISIONS[(VISIONS.indexOf(vision) + 1) % VISIONS.length]!;
  applyVision();
  toast(
    vision === 'normal'
      ? 'Vision: Normal.'
      : vision === 'resource'
        ? 'Resource Vision: living islands bright, every terminal shown.'
        : vision === 'hazard'
          ? 'Hazard Vision: scorched, flooded and doomed islands in red.'
          : 'Quantum Vision: rifts, crystals and entangled twins glow.'
  );
  renderRealm();
}

function applyVision() {
  const doomed = new Set((ctl.puzzle.events ?? []).filter((e) => e.move > timeOf(ctl.state, ctl.moves)).map((e) => e.slot));
  world.setVision(vision, ctl.sim, doomed);
}

void boot();
