import { html, size } from './app.js';

const POSTS = { pole: [0.5], twin: [0.25, 0.75], truss: [0.14, 0.5, 0.86] }; // where each stands across the board

/** Both outlines at the same scale, standing on the same ground. */
export function drawing(real, allowed, over, [realWord, allowedWord] = ['Measured', 'Licensed'], frame = 'twin') {
  const W = 440;
  const shapes = [real, allowed].filter(Boolean);
  const top = Math.max(...shapes.map((s) => s.gap + s.h), 4);
  const wide = Math.max(...shapes.map((s) => s.w), 4);
  const k = Math.min((W - 100) / wide, 210 / top);
  const H = top * k + 42;
  const ground = H - 8;
  const mid = 46 + (W - 46) / 2;
  const rect = (s) => ({ x: mid - s.w * k / 2, y: ground - (s.gap + s.h) * k, w: s.w * k, h: s.h * k });
  const box = (r, style) => html`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" rx="2" style="${style}"/>`;
  const a = real && rect(real);
  const c = allowed && rect(allowed);
  const main = a ?? c;
  const labelY = Math.min(...[a, c].filter(Boolean).map((r) => r.y)) - 10;
  const poles = POSTS[frame].map((f) => html`<path d="M${(main.x + main.w * f).toFixed(1)} ${(main.y + main.h).toFixed(1)}V${ground.toFixed(1)}" stroke="var(--soft)" stroke-width="4"/>`);
  const words = [real && `${realWord.toLowerCase()} ${size(real.w, real.h)}`, allowed && `${allowedWord.toLowerCase()} ${size(allowed.w, allowed.h)}`].filter(Boolean).join(', ');
  const p = 1.7 * k; // a person, to give a sense of scale
  return html`<svg class="draw" viewBox="0 0 ${W} ${H.toFixed(0)}" role="img" aria-label="Drawn to scale: ${words}">
    ${poles}<path d="M0 ${ground.toFixed(1)}H${W}" stroke="var(--soft)" stroke-width="2"/>
    <g fill="var(--soft)"><circle cx="22" cy="${(ground - p * .88).toFixed(1)}" r="${(p * .12).toFixed(1)}"/><rect x="${(22 - p * .13).toFixed(1)}" y="${(ground - p * .72).toFixed(1)}" width="${(p * .26).toFixed(1)}" height="${(p * .72).toFixed(1)}" rx="${(p * .12).toFixed(1)}"/></g>
    ${a && box(a, over ? 'fill:color-mix(in srgb,var(--breaks_rule) 20%,var(--card));stroke:var(--breaks_rule);stroke-width:2.5' : 'fill:var(--shade);stroke:var(--ink);stroke-width:2.5')}
    ${c && box(c, `fill:${over || !a ? 'var(--card)' : 'none'};stroke:var(--ink);stroke-width:2;stroke-dasharray:7 5`)}
    ${a && html`<text x="${mid}" y="${labelY.toFixed(1)}" text-anchor="middle" class="${over ? 'big' : ''}">${realWord} ${size(real.w, real.h)}</text>`}
    ${c && html`<text x="${mid}" y="${(c.y + c.h / 2 - 4).toFixed(1)}" text-anchor="middle">${allowedWord}<tspan x="${mid}" dy="20">${size(allowed.w, allowed.h)}</tspan></text>`}
  </svg>`;
}
