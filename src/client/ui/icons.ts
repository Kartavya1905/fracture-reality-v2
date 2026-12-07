import type { Resource } from '../../shared/engine/types';

export type IconKind = Resource | 'relay';

export const RES_HEX: Record<IconKind, string> = {
  water: '#3fd0f0',
  heat: '#ff7a2a',
  electricity: '#ffd23f',
  food: '#8fd651',
  timber: '#c98b52',
  minerals: '#f0c86a',
  crystal: '#c08bff',
  relay: '#c08bff',
  prosperity: '#ffe6a6',
};

export const RES_LABEL: Record<IconKind, string> = {
  water: 'Water',
  heat: 'Heat',
  electricity: 'Power',
  food: 'Food',
  timber: 'Timber',
  minerals: 'Minerals',
  crystal: 'Crystal energy',
  relay: 'Any resource (relay)',
  prosperity: 'Prosperity',
};

/** Distinct silhouettes so resources never depend on colour alone. */
export function drawGlyph(ctx: CanvasRenderingContext2D, kind: IconKind, cx: number, cy: number, s: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 24, s / 24);
  ctx.beginPath();
  switch (kind) {
    case 'water':
      ctx.moveTo(0, -10);
      ctx.bezierCurveTo(6, -2, 8, 2, 8, 5);
      ctx.arc(0, 5, 8, 0, Math.PI, false);
      ctx.bezierCurveTo(-8, 2, -6, -2, 0, -10);
      break;
    case 'heat':
      ctx.moveTo(0, -11);
      ctx.bezierCurveTo(7, -4, 9, 3, 6, 8);
      ctx.bezierCurveTo(3, 12, -3, 12, -6, 8);
      ctx.bezierCurveTo(-9, 3, -5, -1, -3, -3);
      ctx.bezierCurveTo(-2, 1, 0, 2, 1, 0);
      ctx.bezierCurveTo(2, -4, 0, -7, 0, -11);
      break;
    case 'electricity':
      ctx.moveTo(3, -11);
      ctx.lineTo(-7, 2);
      ctx.lineTo(-1, 2);
      ctx.lineTo(-3, 11);
      ctx.lineTo(7, -2);
      ctx.lineTo(1, -2);
      ctx.closePath();
      break;
    case 'food':
      for (const dy of [-6, -1, 4]) {
        ctx.ellipse(-3, dy, 2.6, 4, -0.5, 0, Math.PI * 2);
        ctx.ellipse(3, dy, 2.6, 4, 0.5, 0, Math.PI * 2);
      }
      ctx.rect(-0.9, -10, 1.8, 21);
      break;
    case 'timber':
      ctx.ellipse(-4, 0, 4, 9, 0, 0, Math.PI * 2);
      ctx.rect(-4, -9, 12, 18);
      break;
    case 'minerals':
      ctx.moveTo(0, -10);
      ctx.lineTo(9, -2);
      ctx.lineTo(0, 10);
      ctx.lineTo(-9, -2);
      ctx.closePath();
      break;
    case 'crystal':
    case 'relay':
      ctx.moveTo(0, -11);
      ctx.lineTo(5, -4);
      ctx.lineTo(4, 9);
      ctx.lineTo(0, 11);
      ctx.lineTo(-4, 9);
      ctx.lineTo(-5, -4);
      ctx.closePath();
      break;
    case 'prosperity':
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 4.5 : 10;
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      break;
  }
  ctx.fill();
  if (kind === 'timber') {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(-4, 0, 2.2, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (kind === 'relay') {
    ctx.strokeStyle = 'rgba(11,20,38,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(6, 0);
    ctx.stroke();
  }
  ctx.restore();
}

const cache = new Map<string, string>();

/** Data-URL icon for DOM use. */
export function iconUrl(kind: IconKind, size = 48, color = RES_HEX[kind]): string {
  const key = `${kind}:${size}:${color}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = color;
  drawGlyph(ctx, kind, size / 2, size / 2, size * 0.8);
  const url = c.toDataURL();
  cache.set(key, url);
  return url;
}

export function iconImg(kind: IconKind, size = 18): string {
  return `<img class="ico" src="${iconUrl(kind, size * 2)}" width="${size}" height="${size}" alt="${RES_LABEL[kind]}" />`;
}
