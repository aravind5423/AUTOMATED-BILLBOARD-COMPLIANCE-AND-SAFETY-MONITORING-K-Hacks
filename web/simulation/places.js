// Names of mapped places, floating over the street the way a map app shows them.
import { within } from './life.js';

const ICONS = {
  shop: ['#b9770e', 'M4.5 6h7l.6 6.5H3.9zM6 6V5a2 2 0 0 1 4 0v1'],
  health: ['#d6456b', 'M8 4v8M4 8h8'],
  worship: ['#7d58bd', 'M8 3.5 3.8 8h8.4zM5 8v4.5h6V8'],
  stay: ['#b3529f', 'M3.5 4.5v8M3.5 10.5h9v2M12.5 10.5V8.2H6.5v2.3'],
  school: ['#8a6a4a', 'M2.8 6.6 8 4.2l5.2 2.4L8 9zM5 8v2.8c1.6 1.2 4.4 1.2 6 0V8'],
  train: ['#2a72c8', 'M5 3.8h6v6.4H5zM5 7.2h6M6 10.4 4.8 12.6M10 10.4l1.2 2.2'],
  bus: ['#2a72c8', 'M3.8 4h8.4v6.6H3.8zM3.8 7.4h8.4M5.4 10.6v1.6M10.6 10.6v1.6'],
  park: ['#2f8a3c', 'M8 3.4 4.6 9h6.8zM8 9v3.6'],
  water: ['#2383b5', 'M3 7c1.7-1.4 3.3 1.4 5 0s3.3 1.4 5 0M3 10c1.7-1.4 3.3 1.4 5 0s3.3 1.4 5 0'],
  office: ['#66758c', 'M4.6 12.6V4h6.8v8.6M6.8 6.4h2.4M6.8 8.6h2.4'],
};
const CLUES = [
  ['train', /\b(metro|railway|station)\b/i], ['health', /\b(hospital|clinic|health ?care|medical|dental)\b/i],
  ['worship', /\b(temple|church|mosque|masjid|kovil|dargah)\b/i], ['school', /\b(school|college|university|institute|vidyalaya)\b/i],
  ['stay', /\b(hotel|inn|woodlands|residency|lodge|mansion)\b/i], ['shop', /\b(mall|stores?|silks?|textiles?|jewell?e(?:ry|rs?)|showroom|maligai|bazaar|market|interiors|plaza)\b/i],
];
export const kindOfPlace = (name) => CLUES.find(([, clue]) => clue.test(name))?.[0] ?? 'office';

/** A name ready to show, or null for one that would not help: a lone block letter or letters we have no font for. */
export function placeName(name) {
  const clean = (name ?? '').replace(/\s*\(.*?\)/g, '').replace(/\s*-\s*/g, ' ').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
  if (clean.length < 3 || /^\w( block)?$/i.test(clean) || /[^\u0000-\u024f]/.test(clean)) return null;
  return clean === clean.toLowerCase() ? clean.replace(/\b\w/g, (c) => c.toUpperCase()) : clean;
}

/** Everything worth naming near the board, most useful first. x and y in metres, up above the ground. */
export function placesOf(street, reach = 150) {
  const out = [], middle = (p) => p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
  const add = (raw, kind, x, y, up, worth) => {
    const name = placeName(raw), away = Math.hypot(x, y);
    if (!name || away > reach - 4 || out.some((o) => o.name === name && Math.hypot(o.x - x, o.y - y) < 120)) return;
    out.push({ name, kind, x, y, up, worth: worth - away / 60 });
  };
  for (const b of street.buildings) { const [x, y] = middle(b.p); add(b.name, kindOfPlace(b.name ?? ''), x, y, b.h + 1, 4 + Math.min(b.h, 40) / 20); }
  for (const a of street.areas) {
    if (!a.name || a.k === 'stream') continue;
    const spots = []; // the middle of the part that is in view
    for (let x = -reach; x < reach; x += 8) for (let y = -reach; y < reach; y += 8) if (Math.hypot(x, y) < reach - 12 && within(x, y, a.p)) spots.push([x, y]);
    if (spots.length) { const [x, y] = middle(spots); add(a.name, a.k === 'water' ? 'water' : 'park', x, y, 7, 7); }
  }
  for (const [x, y, name] of street.stops) add(name, 'bus', x, y, 4, 4);
  return out.sort((a, b) => b.worth - a.worth).slice(0, 18);
}

/** Labels over the scene. put(place) gives a spot on screen or null, keep is the space to leave free. */
export function labels(host, places) {
  const layer = Object.assign(document.createElement('div'), { className: 'places' });
  layer.setAttribute('aria-hidden', 'true');
  for (const p of places) {
    const [colour, line] = ICONS[p.kind];
    p.el = document.createElement('div');
    p.el.className = 'place';
    p.el.style.setProperty('--c', colour);
    p.el.innerHTML = `<svg width="20" height="20" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.4" fill="${colour}" stroke="#fff" stroke-width="1.2"/><path d="${line}" transform="translate(8 8) scale(.74) translate(-8 -8)" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    p.el.append(Object.assign(document.createElement('span'), { textContent: p.name }));
    layer.append(p.el);
  }
  host.append(layer);
  return {
    layer,
    place(put, keep) {
      const taken = [...keep], [w, h] = [host.clientWidth, host.clientHeight];
      for (const p of places) {
        const spot = put(p);
        p.wide ||= p.el.offsetWidth; p.tall ||= p.el.offsetHeight;
        const box = spot && [spot[0] - p.wide / 2, spot[1] - p.tall, spot[0] + p.wide / 2, spot[1]];
        const fits = box && box[0] > 4 && box[2] < w - 4 && box[1] > 4 && box[3] < h - 4
          && !taken.some((t) => box[0] < t[2] + 6 && box[2] > t[0] - 6 && box[1] < t[3] + 4 && box[3] > t[1] - 4);
        p.el.style.opacity = fits ? 1 : 0;
        if (!fits) continue;
        taken.push(box);
        p.el.style.transform = `translate(${box[0].toFixed(1)}px,${box[1].toFixed(1)}px)`;
      }
    },
  };
}
