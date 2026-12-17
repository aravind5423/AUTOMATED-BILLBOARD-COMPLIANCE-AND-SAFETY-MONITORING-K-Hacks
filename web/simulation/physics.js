// When a board falls, how it falls and where it lands. The failure speed must match
// backend/hoarding/physics.py.
import { inside } from './flow.js';

/** Area times the height of its centre. Tipping load is this times wind speed squared. */
export const tipping = (w, h, gap) => w * h * (gap + h / 2);

/** Wind speed in km/h that loads the base to the most it was certified for. */
export const failureWind = (size, cert, strength = 1) =>
  cert.wind * Math.sqrt(strength * tipping(cert.width, cert.height, cert.gap) / tipping(size.width, size.height, size.gap));

/** Compass bearing as [east, north]. */
export const heading = (degrees) => [Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180)];

/**
 * How much of the wind's push the board feels when the wind is not square to it.
 * Full up to 45 degrees off, then falling to almost nothing when it blows along the board.
 */
export function push(facing, from) {
  const [a, b] = heading(facing), [c, d] = heading(from);
  const off = Math.acos(Math.min(1, Math.abs(a * c + b * d))) * 180 / Math.PI;
  return off <= 45 ? 1 : 1 - 0.9 * (off - 45) / 45;
}

/** Load on the base as a share of what it was certified for. 1 or more means it is expected to fall. */
export const load = (wind, fails, facing, from) => (wind / fails) ** 2 * push(facing, from);

/** Bearing the board falls towards: away from the wind, square to its face. */
export function fallsTowards(facing, from) {
  const [a, b] = heading(facing), [c, d] = heading(from);
  return a * c + b * d > 0 ? (facing + 180) % 360 : facing;
}

const RISE = 9, HOLD = 5, AFTER = 4; // seconds shown, not real storm time
const FRAMES = 60;

/** Gusty wind speed at a moment of the run, in km/h. The peak is always reached. */
function gusty(t, peak) {
  const start = Math.min(25, peak * 0.4);
  const ramp = Math.min(1, t / RISE);
  const calm = start + (peak - start) * ramp * ramp * (3 - 2 * ramp);
  const wobble = 0.06 * Math.sin(t * 2.3) + 0.04 * Math.sin(t * 5.1 + 1);
  return t >= RISE ? peak * (1 + Math.min(0, wobble)) : Math.min(peak, calm * (1 + wobble));
}

/**
 * Work out a whole run before showing it, so it can be paused, slowed and wound back.
 * The board turns about its base like a falling pole, pushed by the wind and pulled by gravity.
 * stopAt is the tilt at which it meets a building or the ground.
 */
export function plan({ peak, fails, facing, from, length, stopAt = Math.PI / 2 }) {
  const wind = [], angle = [];
  let tilt = 0, spin = 0, brokeAt = null, landedAt = null;
  const total = (t) => landedAt !== null ? t < landedAt + AFTER : t < RISE + HOLD + (brokeAt === null ? 0 : 10);
  for (let i = 0; total(i / FRAMES) && i < 60 * FRAMES; i++) {
    const t = i / FRAMES, now = gusty(t, peak), share = load(now, fails, facing, from);
    if (brokeAt === null && share >= 1) brokeAt = t;
    if (brokeAt === null) {
      tilt = Math.min(1, share) * 0.02 + 0.004 * Math.min(1, share) * Math.sin(t * 7); // it only sways
    } else if (landedAt === null) {
      // The wind loses its grip as the board leans over, gravity takes over.
      const pull = 1.5 * 9.81 / length * Math.sin(tilt) + 0.5 * share * Math.cos(tilt) ** 2;
      spin += pull / FRAMES;
      tilt += spin / FRAMES;
      if (tilt >= stopAt) { tilt = stopAt; landedAt = t; }
    }
    wind.push(now); angle.push(tilt);
  }
  return {
    wind, angle, brokeAt, landedAt, seconds: wind.length / FRAMES,
    at(t) {
      const i = Math.max(0, Math.min(wind.length - 1, Math.round(t * FRAMES)));
      return { wind: wind[i], angle: angle[i], load: load(wind[i], fails, facing, from) };
    },
  };
}

/** The ground a falling board can cover: a rectangle as wide as the board, as long as it is tall. */
export function fallZone(size, facing) {
  return (towards) => {
    const [x, y] = heading(towards), reach = size.gap + size.height, half = size.width / 2;
    return [[-y * half, x * half], [y * half, -x * half], [y * half + x * reach, -x * half + y * reach], [-y * half + x * reach, x * half + y * reach]];
  };
}

const gapTo = (x, y, line) => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1], ex = line[i][0] - ax, ey = line[i][1] - ay;
    const s = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(ax + s * ex - x, ay + s * ey - y));
  }
  return best;
};

/** What lies under the fall: roads with how many metres of them, buildings and bus stops. */
export function underneath(size, towards, street) {
  const [x, y] = heading(towards), reach = size.gap + size.height;
  const roads = new Map(), buildings = new Map();
  let stopAt = Math.PI / 2;
  for (let d = 0.5; d <= reach; d += 0.5) {
    const across = new Set();
    for (let s = -size.width / 2; s <= size.width / 2; s += size.width / 8) {
      const px = x * d - y * s, py = y * d + x * s;
      for (const r of street.roads) if (!r.tunnel && !r.bridge && gapTo(px, py, r.p) < r.width / 2) across.add(r);
      for (const b of street.buildings) if (!buildings.has(b) && inside(px, py, b.p)) {
        buildings.set(b, d);
        // The board comes to rest on a wall if the wall is within its reach.
        if (Math.hypot(d, Math.min(b.h, reach)) <= reach || b.h >= Math.sqrt(reach * reach - d * d)) stopAt = Math.min(stopAt, Math.atan2(d, Math.min(b.h, Math.sqrt(reach * reach - d * d))));
      }
    }
    for (const r of across) roads.set(r, (roads.get(r) ?? 0) + 0.5);
  }
  const stops = street.stops.filter(([sx, sy]) => {
    const along = sx * x + sy * y, side = -sx * y + sy * x;
    return along > -2 && along < reach + 2 && Math.abs(side) < size.width / 2 + 2;
  });
  return { roads: [...roads].map(([road, depth]) => ({ road, depth })), buildings: [...buildings.keys()], stops, stopAt };
}
