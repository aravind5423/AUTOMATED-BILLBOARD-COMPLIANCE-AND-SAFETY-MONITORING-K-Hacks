// Synthetic traffic. Positions are a function of replay time, shared by rendering and contact checks.
import { heading, posts, postRadius } from './physics.js';

const car = { kind: 'car', length: 4.2, width: 1.8, height: 1.55 };
const bus = { kind: 'bus', length: 10.5, width: 2.5, height: 3.1 };
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function traffic(roads) {
  const vehicles = [];
  for (const road of roads) {
    const L = road.p.slice(1).reduce((sum, b, i) => sum + distance(road.p[i], b), 0);
    if (L < 60 || road.bridge || road.tunnel) continue;
    const count = Math.min(10, Math.max(2, Math.floor(L / 30)));
    const reverse = [...road.p].reverse();
    for (let i = 0; i < count; i++) {
      const id = vehicles.length, opposite = i % 2 === 1;
      vehicles.push({ ...(id % 7 === 3 ? bus : car), id, road, L,
        line: opposite && !road.oneway ? reverse : road.p,
        side: (opposite && road.oneway ? -1 : 1) * road.width / 4,
        start: (i + 0.35) * L / count, pace: 8 + id % 4 });
      if (vehicles.length === 36) return vehicles;
    }
  }
  return vehicles;
}

export function position(v, t) {
  let left = (v.start + t * v.pace) % v.L;
  const line = v.line;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], length = distance(a, b);
    if (left >= length) { left -= length; continue; }
    const dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
    return { x: a[0] + dx * left - dy * v.side, y: a[1] + dy * left + dx * v.side, dx, dy };
  }
  return { x: line[0][0], y: line[0][1], dx: 1, dy: 0 };
}

// Clip the vehicle footprint against one edge of the board strip in local coordinates.
function clip(points, axis, limit, sign) {
  const out = [];
  let a = points.at(-1);
  for (const b of points) {
    const da = sign * (a[axis] - limit), db = sign * (b[axis] - limit);
    if ((da >= 0) !== (db >= 0)) {
      const k = da / (da - db);
      out.push([a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])]);
    }
    if (db >= 0) out.push(b);
    a = b;
  }
  return out;
}

/** First overlap of the moving vehicle box with a post or the face at its current height.
 * The replay ends at first contact. There is no assumption that a roof withstands the load. */
export function vehicleCheck(vehicles, size, frame, towards) {
  const [east, north] = heading(towards), radius = postRadius(frame);
  const strips = [[0, size.width / 2, size.gap, size.gap + size.height],
    ...posts(frame, size.width).map(offset => [offset, radius, 0, size.gap])];
  const reach = Math.hypot(size.gap + size.height, size.width / 2);
  return (time, tilt) => {
    if (tilt <= 0) return null;
    const sin = Math.sin(tilt), slope = Math.cos(tilt) / sin;
    for (const v of vehicles) {
      const { x, y, dx, dy } = position(v, time);
      if (Math.hypot(x, y) > reach + v.length) continue;
      const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([u, w]) => {
        const px = x + (u * dx * v.length - w * dy * v.width) / 2;
        const py = y + (u * dy * v.length + w * dx * v.width) / 2;
        return [px * east + py * north, -px * north + py * east];
      });
      for (const [centre, half, base, top] of strips) {
        const far = Math.min(top * sin, v.height / slope);
        if (far < base * sin) continue;
        const lane = clip(clip(corners, 1, centre - half, 1), 1, centre + half, -1);
        const overlap = clip(clip(lane, 0, base * sin, 1), 0, far, -1);
        if (!overlap.length) continue;
        const [d, s] = overlap[0];
        return { type: 'vehicle', kind: v.kind, vehicle: v.id, road: v.road.name,
          x: east * d - north * s, y: north * d + east * s, z: d * slope };
      }
    }
    return null;
  };
}
