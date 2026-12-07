import { requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../shared/api';

const $ = (id: string) => document.getElementById(id)!;

$('play').addEventListener('click', (e) => {
  try {
    requestExpandedMode(e, 'game');
  } catch {
    window.location.href = './game.html';
  }
});

async function load() {
  try {
    const res = await fetch('/api/init');
    if (!res.ok) return;
    const d = (await res.json()) as InitResponse;
    $('eyebrow').textContent = `World #${d.world} · ${new Date(`${d.day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
    $('today').textContent = `${d.puzzle.title}: ${d.puzzle.story}`;
    const c = d.community;
    const bits = [`${c.players} restorer${c.players === 1 ? '' : 's'} today`];
    if (d.progress.completed) {
      $('play').textContent = 'View your restored world';
      bits.unshift(`Restored · ${d.progress.score} pts`);
    } else if (d.progress.saved.length) $('play').textContent = 'Continue restoring';
    if (d.progress.streak > 1) bits.push(`${d.progress.streak}-day streak`);
    $('meta').textContent = bits.join(' · ');
  } catch {
    /* the launch screen stays useful without data */
  }
}
void load();
