// Where invented trees go. Pure numbers, no drawing.
//
// None of this is mapped. It makes a street easier to recognise and never touches the wind or the
// fall. It keeps off roads, buildings and bridges, and away from the board so nothing hides it.
import { heading } from './physics.js';

const BARE_M = 22;              // open ground around the board
const FRONT = { far: 58, cos: Math.cos(38 * Math.PI / 180) }; // and in front of its face
const PATHS = new Set(['footway', 'path', 'steps', 'pedestrian']);

/** The same "random" number every time for the same place. */
export const chance = (...n) => {
  const s = Math.sin(n.reduce((sum, v, i) => sum + v * [12.9898, 78.233, 37.719, 94.673][i], 4.1)) * 43758.5453;
  return s - Math.floor(s);
};
export const toLine = (x, y, line) => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1], ex = line[i][0] - ax, ey = line[i][1] - ay;
    const s = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(ax + s * ex - x, ay + s * ey - y));
  }
  return best;
};
export const within = (x, y, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i], [c, d] = ring[j];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
  }
  return inside;
};

/** @returns {object[]} trees with x, y and size from 0 to 1 */
export function life(street, reach = 150) {
  const [fx, fy] = heading(street.facing);
  const boxes = street.buildings.map((b) => {
    const [xs, ys] = [b.p.map((q) => q[0]), b.p.map((q) => q[1])];
    return { ring: [...b.p, b.p[0]], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const roads = street.roads.filter((r) => !r.tunnel);
  const ponds = street.areas.filter((a) => a.k === 'water');
  const taken = street.trees.map(([x, y]) => [x, y, 3]);

  function free(x, y, room) {
    const out = Math.hypot(x, y);
    if (out > reach - 2 || out < BARE_M) return false;
    if (out < FRONT.far && (x * fx + y * fy) / out > FRONT.cos) return false;
    if (boxes.some(({ ring, box }) => x > box[0] - room && x < box[2] + room && y > box[1] - room && y < box[3] + room
      && (within(x, y, ring) || toLine(x, y, ring) < room))) return false;
    if (roads.some((r) => toLine(x, y, r.p) < r.width / 2 + (r.bridge ? 3 : PATHS.has(r.kind) ? 0.3 : 0.9))) return false;
    if (ponds.some((a) => within(x, y, a.p))) return false;
    return !street.stops.some(([a, b]) => Math.hypot(a - x, b - y) < 5);
  }
  const spaced = (x, y, gap) => !taken.some(([a, b, g]) => Math.hypot(a - x, b - y) < Math.max(gap, g));
  const trees = [];
  const tree = (x, y, gap, k) => {
    if (!free(x, y, 2) || !spaced(x, y, gap)) return;
    taken.push([x, y, gap]);
    trees.push({ x, y, size: chance(y, x, k) });
  };

  // Parks fill up in loose groups, so some grass stays open.
  const parks = street.areas.filter((a) => a.k === 'green' && a.p.length > 3);
  for (let gx = -reach; gx < reach; gx += 4.6) for (let gy = -reach; gy < reach; gy += 4.6) {
    const x = gx + chance(gx, gy, 1) * 4, y = gy + chance(gx, gy, 2) * 4, pick = chance(gx, gy, 3);
    const group = 0.5 + 0.5 * Math.sin(x * 0.11 + 1) * Math.cos(y * 0.13 - x * 0.05);
    if (parks.some((a) => within(x, y, a.p))) { if (pick < 0.12 + 0.6 * group) tree(x, y, 3.4, 5); }
    else if (pick < 0.05) tree(x, y, 6, 6); // a few in yards
  }
  // Now and then one beside a wider road.
  for (const [n, r] of roads.entries()) {
    if (r.bridge || r.width < 6 || r.kind === 'rail' || PATHS.has(r.kind)) continue;
    let walked = 0;
    for (let i = 1; i < r.p.length; i++) {
      const [a, b] = [r.p[i - 1], r.p[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), [ux, uy] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      for (let d = (10 - walked % 10) % 10; d < L; d += 10) for (const side of [1, -1]) {
        const off = side * (r.width / 2 + 3);
        if (chance(n, Math.round((walked + d) / 10), side) < 0.4) tree(a[0] + ux * d - uy * off, a[1] + uy * d + ux * off, 6, n);
      }
      walked += L;
    }
  }
  return trees;
}
