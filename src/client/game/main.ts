import { navigateTo, showShareSheet, showToast } from '@devvit/web/client';
import type { ArchiveResponse, CompleteResponse, InitResponse } from '../../shared/api';
import { ISLANDS, SIDE_NAME } from '../../shared/engine/islands';
import { decodeState } from '../../shared/engine/moves';
import { utcDay } from '../../shared/engine/score';
import { SIDE_VEC } from '../../shared/engine/islands';
import type { GeneratedPuzzle, Move, Objective, PortSide } from '../../shared/engine/types';
import { TUTORIAL_PUZZLE, dailyPuzzle, worldNumber } from '../../shared/puzzles/daily';
import { World } from '../rendering/world';
import { RES_LABEL, iconImg } from '../ui/icons';
import { ApiError, api } from './api';
import { Sfx } from './audio';
import { Controller } from './controller';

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

type Mode = 'tutorial' | 'daily' | 'practice' | 'inspect';

const sfx = new Sfx();
let world: World;
let ctl: Controller;
let init: InitResponse;
let mode: Mode = 'daily';
let offline = false;
let submitted = false;
let lastResult: CompleteResponse | null = null;
let hintTarget: Move | null = null;
let tutorialStep = 0;
let saveTimer: number | undefined;
const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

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

async function boot() {
  if (!hasWebGL()) return fatal();
  applySettings();
  try {
    world = new World($('scene') as HTMLCanvasElement);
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
    const day = utcDay();
    init = offlineInit(day);
    console.warn('[fracture] offline mode', e);
  }
  try {
    await modelLoad;
  } catch {
    return fatal('The island models failed to load. Check your connection and reopen the post.');
  }
  bar.style.width = '100%';

  const tutorialDone = store.get('tutorial') === '1' || init.progress.completed || init.progress.saved.length > 0 || init.progress.total > 0;
  if (!tutorialDone) startTutorial();
  else startDaily();

  world.handlers = {
    tap: onTap,
    dragStart: (slot) => {
      if (!interactive() || !ctl.isMovable(slot)) {
        if (ctl.islandAt(slot) !== undefined && interactive()) {
          sfx.invalid();
          toast('That island is anchored in place.');
        }
        return false;
      }
      ctl.select(slot);
      sfx.select();
      return true;
    },
    dragHover: (from, slot) => {
      world.previewLinks(slot === null || slot === from ? null : ctl.preview({ t: 'swap', a: from, b: slot }));
    },
    drop: (from, slot) => {
      world.previewLinks(null);
      if (slot === null || slot === from) return;
      tryMove({ t: 'swap', a: from, b: slot });
    },
  };
  wireUi();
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
  return mode !== 'inspect' && !(ctl.solved && mode !== 'practice' && mode !== 'tutorial');
}

function load(puzzle: GeneratedPuzzle, saved: Move[] = []) {
  ctl = new Controller(puzzle, saved);
  ctl.on((e) => {
    if (e.type === 'state') onState(e.move, e.undo);
    else if (e.type === 'select') onSelect();
    else if (e.type === 'invalid') {
      sfx.invalid();
      toast(e.reason);
    }
  });
  world.setPuzzle(
    puzzle,
    (i) => ctl.state.slot[i]!,
    (i) => ctl.state.rot[i]!
  );
  world.applySim(ctl.sim);
  prevActive = new Set(Object.values(ctl.sim.islands).filter((s) => s.active && !s.scorched).map((s) => s.id));
  submitted = false;
  hintTarget = null;
  renderHud();
}

function startTutorial() {
  mode = 'tutorial';
  tutorialStep = 0;
  load(init.tutorial);
  setBanner(null);
  coach(`Welcome to FRACTURE. Rivers only flow where terminals line up. <b>Tap the Forest</b> to select it.`);
}

function startDaily(practice = false) {
  mode = practice ? 'practice' : init.progress.completed || lastResult ? 'practice' : 'daily';
  load(init.puzzle, mode === 'daily' ? init.progress.saved : []);
  coach(null);
  if (mode === 'practice') setBanner(`Practice run · your score for today is locked in`);
  else if (offline) setBanner('Offline · progress will not be saved');
  else if (init.day !== init.today) setBanner(`Playing an earlier world (${init.day})`);
  else setBanner(null);
  if (mode === 'daily' && ctl.moves === 0) {
    coach(`${init.puzzle.story} <br/><small>Tap an island, then tap where it should go. Tap it again to rotate.</small>`);
    window.setTimeout(() => ctl.moves === 0 && mode === 'daily' && coach(null), 9000);
  }
}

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

function onTap(slot: number | null) {
  sfx.select();
  if (!interactive()) return;
  // Outside the tutorial, the first tap means the story has been read: make room for the island card.
  if (mode !== 'tutorial' && !hintTarget && !$('coach').hidden) coach(null);
  const sel = ctl.selected;
  if (slot === null) {
    ctl.select(null);
    return;
  }
  if (sel === null) {
    if (ctl.islandAt(slot) !== undefined) ctl.select(slot);
    return;
  }
  if (slot === sel) {
    tryMove({ t: 'rot', s: slot });
    return;
  }
  if (!ctl.isMovable(sel)) {
    ctl.select(ctl.islandAt(slot) !== undefined ? slot : null);
    return;
  }
  tryMove({ t: 'swap', a: sel, b: slot });
}

function tryMove(m: Move) {
  if (!interactive()) return;
  if (!ctl.canMove(m)) {
    sfx.invalid();
    const fixedSlot = m.t === 'rot' ? m.s : ctl.isMovable(m.a) ? m.b : m.a;
    toast(ctl.islandAt(fixedSlot) !== undefined && !ctl.isMovable(fixedSlot) ? 'That island is anchored in place.' : 'Not a valid move.');
    return;
  }
  ctl.play(m);
}

function onSelect() {
  world.highlight(
    ctl.selected,
    (slot) => (ctl.selected !== null && ctl.isMovable(ctl.selected) ? (ctl.islandAt(slot) === undefined || ctl.isMovable(slot) ? 'move' : 'blocked') : 'none'),
    (slot) => {
      const i = ctl.islandAt(slot);
      return i === undefined ? undefined : ctl.puzzle.islands[i]!.id;
    }
  );
  renderInfo();
  renderActions();
  if (mode === 'tutorial' && tutorialStep === 0 && ctl.selected !== null) {
    const i = ctl.islandAt(ctl.selected);
    if (i !== undefined && ctl.puzzle.islands[i]!.type === 'forest') {
      tutorialStep = 1;
      coach(`Its water terminal faces the wrong way. <b>Tap the Forest again</b> (or press Rotate) to turn it toward the waterfall.`);
    }
  }
}

let prevActive = new Set<string>();

function onState(move: Move | null, undo: boolean) {
  world.syncState(
    (i) => ctl.state.slot[i]!,
    (i) => ctl.state.rot[i]!
  );
  const added = world.applySim(ctl.sim);
  if (move) {
    if (move.t === 'rot') sfx.rotate();
    else sfx.place();
  }
  if (!undo && added.length) added.forEach((_, i) => window.setTimeout(() => sfx.connect(i + ctl.moves), 140 + i * 110));
  const nowActive = new Set(Object.values(ctl.sim.islands).filter((s) => s.active && !s.scorched).map((s) => s.id));
  const restoredNow = [...nowActive].filter((id) => !prevActive.has(id)).length;
  prevActive = nowActive;
  if (restoredNow && !undo) window.setTimeout(() => sfx.restore(), 260);
  if (hintTarget) {
    hintTarget = null;
    coach(null);
  }
  onSelect();
  renderHud();
  if (mode === 'daily' && !offline) {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void api.progress(ctl.history).catch(() => undefined), 1200);
  }
  if (ctl.solved) void onSolved();
}

async function onSolved() {
  ctl.select(null);
  world.celebrate();
  sfx.complete();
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
    showResult(r, false);
  } catch (e) {
    submitted = false;
    toast(e instanceof ApiError ? e.message : 'Could not save your result.');
    showResult(null, false);
  }
}

// ---------------------------------------------------------------- HUD
function objectiveText(o: Objective): string {
  switch (o.kind) {
    case 'activate':
      return `Restore the ${ISLANDS[o.type].name}`;
    case 'deliver':
      return `${RES_LABEL[o.res]} to the ${ISLANDS[o.to].name}`;
    case 'harmony':
      return 'Every island alive';
    case 'par':
      return `Within ${ctl.puzzle.par} moves`;
    case 'noScorch':
      return 'Nothing scorched';
  }
}

function renderHud() {
  $('top').hidden = false;
  $('actions').hidden = false;
  $('objectives').hidden = false;
  const p = ctl.puzzle;
  $('world-label').textContent = mode === 'tutorial' ? 'Tutorial' : `World #${init.world}${mode === 'inspect' ? ' · Archive' : ''}`;
  $('world-title').textContent = p.title;
  $('moves').textContent = String(ctl.moves);
  $('par-label').textContent = `/ par ${p.par}`;
  $('moves').parentElement!.classList.toggle('over', ctl.moves > p.par);
  const ul = $('objectives');
  const items = [
    ...p.required.map((o, i) => ({ o, met: ctl.sim.objectives.required[i]!, opt: false })),
    ...p.optional.map((o, i) => ({ o, met: ctl.sim.objectives.optional[i]!, opt: true })),
  ];
  ul.innerHTML = items
    .map(
      ({ o, met, opt }) =>
        `<li class="${opt ? 'opt' : ''} ${met ? 'met' : ''} ${o.kind === 'par' && !met ? 'fail' : ''}" title="${opt ? 'Bonus' : 'Required'}"><span class="dot">${met ? '✓' : ''}</span>${opt ? '★ ' : ''}${objectiveText(o)}</li>`
    )
    .join('');
  renderActions();
}

function renderActions() {
  const can = interactive();
  ($('undo-btn') as HTMLButtonElement).disabled = !can || !ctl.history.length;
  ($('redo-btn') as HTMLButtonElement).disabled = !can || !ctl.redoStack.length;
  ($('rotate-btn') as HTMLButtonElement).disabled = !can || ctl.selected === null || !ctl.isMovable(ctl.selected);
  ($('hint-btn') as HTMLButtonElement).disabled = !can || ctl.solved;
  ($('reset-btn') as HTMLButtonElement).disabled = mode === 'inspect' ? false : !can || !ctl.history.length;
  $('reset-btn').querySelector('span')!.textContent = mode === 'inspect' ? 'Back' : 'Reset';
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
      const verb = p.dir === 'in' ? (p.optional ? 'accepts' : 'needs') : p.res === 'crystal' ? 'beams' : 'sends';
      return `<span>${iconImg(res, 16)} ${verb} ${p.res === 'relay' ? 'anything' : RES_LABEL[res].toLowerCase()} ${p.dir === 'in' ? 'from' : 'to'} ${sideLabel(side)}</span>`;
    })
    .join('');
  const tag = st?.scorched
    ? '<span class="tag bad">Scorched</span>'
    : st?.active
      ? '<span class="tag on">Restored</span>'
      : `<span class="tag">Needs ${(st?.missing ?? []).map((r) => RES_LABEL[r].toLowerCase()).join(', ') || 'input'}</span>`;
  el.innerHTML = `<h3>${def.name}${isl.fixed ? ' ⚓' : ''} ${tag}</h3><p>${def.blurb}</p><div class="ports">${ports}</div>`;
  el.hidden = false;
}

// ---------------------------------------------------------------- results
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
    ${sub ? `<p class="small">A new world fractures every day at 00:00 UTC. <button class="link" id="r-sub">Subscribe to r/${sub}</button> to catch tomorrow’s.</p>` : ''}
  </div>`;
  m.hidden = false;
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
      <div class="btn-row">${forbidden ? '<button class="btn" id="a-spoil">Reveal spoilers anyway</button>' : ''}<button class="btn primary" id="a-close">Back to the world</button></div></div>`;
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
    <div class="btn-row"><button class="btn primary" id="a-close">Back to the world</button>${init.subreddit ? '<button class="btn" id="a-discuss">Discuss in comments</button>' : ''}</div>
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
    b.onclick = () => inspect(b.dataset.code!, Number(b.dataset.index));
  });
}

function inspect(code: string, index: number) {
  const st = decodeState(init.puzzle, code);
  if (!st) return toast('That configuration could not be loaded.');
  $('archive').hidden = true;
  $('result').hidden = true;
  if (ctl.puzzle.id !== init.puzzle.id) load(init.puzzle);
  mode = 'inspect';
  ctl.load(st);
  setBanner(`Inspecting discovery #${index}`, { label: 'Back to my world', fn: () => startDaily(true) });
  renderHud();
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

// ---------------------------------------------------------------- hints & controls
async function hint() {
  if (!interactive() || ctl.solved) return;
  let move: Move | null;
  try {
    if (mode === 'tutorial' || mode === 'practice' || offline) {
      const { hintMove } = await import('../../shared/engine/solver');
      move = hintMove(ctl.puzzle, ctl.state);
    } else {
      const r = await api.hint(ctl.history);
      move = r.move;
      init.progress.hints = r.hints;
    }
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No hint available right now.');
    return;
  }
  if (!move) return toast('No shorter path found from here. Try Reset.');
  hintTarget = move;
  const name = (slot: number) => {
    const i = ctl.islandAt(slot);
    return i === undefined ? 'that island' : `the ${ISLANDS[ctl.puzzle.islands[i]!.type].name}`;
  };
  if (move.t === 'rot') {
    ctl.select(move.s);
    coach(`Hint: rotate ${name(move.s)}.`);
  } else {
    ctl.select(move.a);
    const dest = ctl.islandAt(move.b) === undefined ? 'the glowing empty spot' : `swap it with ${name(move.b)}`;
    coach(`Hint: move ${name(move.a)} ${ctl.islandAt(move.b) === undefined ? 'to ' : ''}${dest}.`);
  }
  sfx.select();
}

function moveSelected(side: 0 | 1 | 2 | 3) {
  if (ctl.selected === null) return;
  const s = ctl.puzzle.slots.find((x) => x.id === ctl.selected)!;
  const [dx, dz] = SIDE_VEC[side];
  const target = ctl.puzzle.slots.find((x) => x.x === s.x + dx && x.z === s.z + dz && x.level === s.level);
  if (target) tryMove({ t: 'swap', a: s.id, b: target.id });
}

function cycleSelection(dir: 1 | -1) {
  const slots = ctl.puzzle.islands.map((_, i) => ctl.state.slot[i]!).sort((a, b) => a - b);
  const cur = ctl.selected === null ? -1 : slots.indexOf(ctl.selected);
  ctl.select(slots[(cur + dir + slots.length) % slots.length]!);
}

function applySettings() {
  const motion = store.get('motion') === '1';
  const sound = store.get('sound') !== '0';
  const badges = store.get('badges') !== '0';
  ($('opt-motion') as HTMLInputElement).checked = motion || prefersReduced;
  ($('opt-sound') as HTMLInputElement).checked = sound;
  ($('opt-badges') as HTMLInputElement).checked = badges;
  sfx.enabled = sound;
  document.body.classList.toggle('reduce-motion', motion);
  if (world) {
    world.reducedMotion = motion || prefersReduced;
    world.badgeOpacity = badges ? 1 : 0;
  }
}

function wireUi() {
  $('rotate-btn').onclick = () => ctl.selected !== null && tryMove({ t: 'rot', s: ctl.selected });
  $('undo-btn').onclick = () => ctl.undo();
  $('redo-btn').onclick = () => ctl.redo();
  $('hint-btn').onclick = () => void hint();
  $('reset-btn').onclick = () => {
    if (mode === 'inspect') return startDaily(true);
    ctl.reset();
  };
  $('archive-btn').onclick = () => void openArchive(false);
  $('brand').onclick = () => coach($('coach').hidden ? `${ctl.puzzle.story}` : null);
  $('settings-btn').onclick = () => ($('settings').hidden = !$('settings').hidden);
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
  for (const id of ['result', 'archive']) {
    $(id).addEventListener('click', (e) => {
      if (e.target === $(id)) $(id).hidden = true;
    });
  }
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      $('settings').hidden = true;
      $('archive').hidden = true;
      ctl.select(null);
    } else if (k === 'r' && ctl.selected !== null) tryMove({ t: 'rot', s: ctl.selected });
    else if (k === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey) ctl.redo();
    else if (k === 'z') ctl.undo();
    else if (k === 'y') ctl.redo();
    else if (k === 'h') void hint();
    else if (k === ']' || k === 'n') cycleSelection(1);
    else if (k === '[' || k === 'p') cycleSelection(-1);
    else if (k === 'arrowup') moveSelected(0);
    else if (k === 'arrowright') moveSelected(1);
    else if (k === 'arrowdown') moveSelected(2);
    else if (k === 'arrowleft') moveSelected(3);
    else return;
    e.preventDefault();
  });
  // Debug/QA hook for automated tests; read-only snapshot.
  (window as unknown as { __fracture: unknown }).__fracture = {
    state: () => ({ mode, moves: ctl.moves, solved: ctl.solved, selected: ctl.selected, puzzle: ctl.puzzle.id, fps: world.fps, sim: ctl.sim }),
    project: (slot: number) => world.project(slot),
  };
}

void boot();
