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

// Scenario inputs for a solid face after base failure. These are assumptions, not material ratings.
export const AIR_DENSITY = 1.2, DRAG = 1.2;
export const posts = (frame, width) => (frame === 'pole' ? [0] : frame === 'twin' ? [-0.3, 0.3] : [-0.36, 0, 0.36]).map(x => x * width);
export const postRadius = (frame) => frame === 'pole' ? 0.38 : 0.2;

export function body(size, frame, mass) {
  const { width, height, gap } = size, centre = gap + height / 2, top = gap + height;
  // Uniform rectangular panel and uniform full height supports, pivoting about a horizontal axis.
  const fraction = { pole: 0.75, twin: 0.7, truss: 0.6 }[frame];
  const balance = fraction * centre + (1 - fraction) * top / 2;
  const inertia = mass * (fraction * (centre ** 2 + height ** 2 / 12) + (1 - fraction) * top ** 2 / 3);
  return { mass, fraction, balance, centre, inertia, top, area: width * height };
}

/** Precompute the replay. The certified load check ends when the base releases.
 * Then integrate gravity and aerodynamic torque about the hinge until first contact.
 * Relative air speed at the panel centre allows drag to oppose a fast moving panel.
 */
export function plan({ peak, fails, facing, from, length, size = { width: length, height: length, gap: 0 },
  frame = 'twin', mass = 2000, boost = 1, stopAt = Math.PI / 2, contact = null, intercept }) {
  const wind = [], angle = [], rigid = body(size, frame, mass);
  const { inertia, balance, centre, area, top } = rigid;
  const normal = Math.sqrt(push(facing, from)) * boost / 3.6;
  const dragRate = 0.5 * AIR_DENSITY * DRAG * area * centre / inertia;
  let tilt = 0, spin = 0, brokeAt = null, landedAt = null, impact = null;
  const total = (t) => landedAt !== null ? t < landedAt + AFTER : t < RISE + HOLD + (brokeAt === null ? 0 : 15);
  for (let i = 0; total(i / FRAMES); i++) {
    const t = i / FRAMES, now = gusty(t, peak), share = load(now * boost, fails, facing, from);
    if (brokeAt === null && share >= 1) brokeAt = t;
    if (brokeAt === null) {
      tilt = Math.min(stopAt, share * (0.02 + 0.004 * Math.sin(t * 7)));
    } else if (landedAt === null && t > brokeAt) {
      const dt = 1 / (4 * FRAMES);
      for (let step = 0; step < 4 && tilt < stopAt; step++) {
        spin += mass * 9.81 * balance * Math.sin(tilt) / inertia * dt;
        // Integrate quadratic drag at fixed tilt over this substep. Relative speed
        // decays as v / (1 + k |v| dt), so drag alone cannot overshoot the wind.
        const speed = now * normal * Math.cos(tilt) - spin * centre;
        const change = dragRate * centre * Math.abs(speed) * dt;
        spin += speed / centre * change / (1 + change);
        tilt = Math.min(stopAt, tilt + spin * dt);
      }
      const obstacle = intercept?.(t, tilt);
      if (obstacle || tilt >= stopAt) {
        landedAt = t;
        impact = { ...(obstacle ?? contact ?? { type: 'ground' }), tilt, spin,
          reach: top * Math.sin(tilt), tipSpeed: top * spin, energy: inertia * spin ** 2 / 2000 };
      }
    }
    wind.push(now); angle.push(tilt);
  }
  return {
    wind, angle, rigid, impact, brokeAt, landedAt, seconds: wind.length / FRAMES,
    at(t) {
      const i = Math.max(0, Math.min(wind.length - 1, Math.floor(t * FRAMES + 1e-8)));
      return { wind: wind[i], angle: angle[i], load: load(wind[i] * boost, fails, facing, from) };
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

/** Sample the swept panel and the narrower posts below it. A low wall can pass
 * under the panel. Stop at the earliest angle, even when a taller wall is further away. */
export function underneath(size, towards, street, frame = 'twin') {
  const [x, y] = heading(towards), top = size.gap + size.height;
  const offsets = posts(frame, size.width);
  let stopAt = Math.PI / 2, contact = { type: 'ground', x: x * top, y: y * top, z: 0 };
  const steps = Math.ceil(size.width / 0.5);
  const samples = Array.from({ length: steps + 1 }, (_, i) => size.width * (i / steps - 0.5));
  samples.push(...offsets);
  const radius = Math.hypot(top, size.width / 2);
  const ground = street.roads.filter(r => !r.tunnel && !r.bridge && gapTo(0, 0, r.p) <= radius + r.width / 2);
  const nearby = street.buildings.filter(b => inside(0, 0, b.p) || gapTo(0, 0, [...b.p, b.p[0]]) <= radius);
  const rows = [];
  for (let d = 0.25; d <= top; d += 0.25) {
    const across = new Set();
    for (const s of samples) {
      const px = x * d - y * s, py = y * d + x * s;
      const post = offsets.some(a => Math.abs(a - s) <= postRadius(frame));
      if (post || d >= size.gap) {
        for (const r of ground) if (gapTo(px, py, r.p) < r.width / 2) across.add(r);
      }
      const z = Math.sqrt(top ** 2 - d ** 2);
      if (Math.atan2(d, z) >= stopAt) continue;
      for (const b of nearby) {
        const height = Math.min(b.h, z);
        if (!post && Math.hypot(d, height) < size.gap) continue;
        const angle = Math.atan2(d, height);
        if (angle < stopAt && inside(px, py, b.p)) {
          stopAt = angle;
          contact = { type: 'building', building: b, x: px, y: py, z: height };
        }
      }
    }
    rows.push({ d, across });
  }
  function exposure(reach) {
    const roads = new Map();
    for (const { d, across } of rows) if (d <= reach) {
      for (const r of across) roads.set(r, (roads.get(r) ?? 0) + 0.25);
    }
    const stops = street.stops.filter(([sx, sy]) => {
      const along = sx * x + sy * y, side = -sx * y + sy * x;
      return along > -2 && along < reach + 2 && Math.abs(side) < size.width / 2 + 2;
    });
    return { roads: [...roads].map(([road, depth]) => ({ road, depth })), stops };
  }
  const reach = top * Math.sin(stopAt);
  return { ...exposure(reach), exposure, buildings: contact.building ? [contact.building] : [], stopAt, reach, contact };
}
