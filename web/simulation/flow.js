// How wind moves around the buildings near a board.
//
// The method is Röckle's, used by the research tools QUIC-URB, QES-Winds and URock
// (https://gmd.copernicus.org/articles/16/5703/2023/). It has two steps:
//   1. Start from open ground wind. Slow it in front of each building and reverse it in the
//      pocket behind, with rules measured in wind tunnels.
//   2. Correct it so that no air appears or vanishes anywhere. This makes wind speed up
//      through gaps, over roofs and around corners.
// It gives the average wind, not single gusts. Speeds simply scale with the wind outside, so one
// solution per direction is enough and the speed slider answers at once.
//
// The grid is turned so the wind always blows along its first axis.

export const CELL = 3; // metres
const HALF = 168; // metres from the board to the edge of the grid
const ABOVE = 18; // clear air kept above the tallest building
const TALLEST = 84; // taller buildings are cut here, far above any board
const SWEEPS = 220;

/** Open ground wind at height z, as a share of the wind at 10 m, where forecasts are given. */
export const openWind = (z) => (Math.max(z, 1) / 10) ** 0.14;

/** Is a point inside a polygon of [x, y] corners? */
export function inside(x, y, shape) {
  let yes = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [ax, ay] = shape[i], [bx, by] = shape[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) yes = !yes;
  }
  return yes;
}

/**
 * @param {{p: number[][], h: number}[]} buildings  outlines in metres from the board, x east, y north
 * @param {number} from  compass bearing the wind comes from
 */
export function solve(buildings, from) {
  const towards = (from + 180) * Math.PI / 180;
  const ex = Math.sin(towards), ey = Math.cos(towards); // unit vector along the wind
  const turned = buildings.map((b) => ({
    h: Math.min(b.h, TALLEST),
    p: b.p.map(([x, y]) => [x * ex + y * ey, -x * ey + y * ex]),
  }));
  const top = Math.max(24, ...turned.map((b) => b.h)) + ABOVE;
  const nx = Math.ceil(2 * HALF / CELL), ny = nx, nz = Math.ceil(top / CELL);
  const sy = nx, sz = nx * ny, n = nx * ny * nz;
  const solid = new Uint8Array(n);
  const centre = (i) => (i + 0.5) * CELL - HALF;

  // Wind along the grid through the near face of each cell, plus across and up.
  const u = new Float32Array(n), v = new Float32Array(n), w = new Float32Array(n);
  const calm = new Float32Array(n).fill(1); // share of open wind each cell starts with
  const open = Float32Array.from({ length: nz }, (_, k) => openWind((k + 0.5) * CELL));

  for (const b of turned) {
    const xs = b.p.map((q) => q[0]), ys = b.p.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const H = b.h, W = Math.max(y1 - y0, CELL), L = Math.max(x1 - x0, CELL), mid = (y0 + y1) / 2;
    const ratio = Math.min(3, Math.max(0.3, L / H));
    const behind = H * 1.8 * (W / H) / (ratio ** 0.3 * (1 + 0.24 * W / H));
    const ahead = H * 2 * (W / H) / (1 + 0.8 * W / H);
    const levels = Math.min(nz, Math.max(1, Math.round(H / CELL)));
    for (let j = Math.max(0, Math.floor((y0 + HALF) / CELL)); j <= Math.min(ny - 1, (y1 + HALF) / CELL); j++) {
      const y = centre(j);
      let first = -1, last = -1;
      for (let i = Math.max(0, Math.floor((x0 + HALF) / CELL)); i <= Math.min(nx - 1, (x1 + HALF) / CELL); i++) {
        if (!inside(centre(i), y, b.p)) continue;
        if (first < 0) first = i;
        last = i;
        for (let k = 0; k < levels; k++) solid[i + j * sy + k * sz] = 1;
      }
      if (first < 0) continue;
      const side = Math.sqrt(Math.max(0, 1 - ((y - mid) / (W / 2)) ** 2));
      for (let k = 0; k < levels; k++) {
        const z = (k + 0.5) * CELL, row = j * sy + k * sz;
        const pocket = behind * side * Math.sqrt(Math.max(0, 1 - (z / H) ** 2));
        for (let i = last + 1; i < nx; i++) {
          const d = (i - last) * CELL;
          if (d > 3 * pocket) break;
          // Reversed close behind the wall, then slowly back to normal.
          const share = d < pocket ? -((1 - d / pocket) ** 2) * openWind(H) / open[k] : 1 - (pocket / d) ** 1.5;
          calm[i + row] = Math.min(calm[i + row], share);
        }
        const cushion = ahead * side * Math.sqrt(Math.max(0, 1 - (z / (0.6 * H)) ** 2));
        for (let i = first - 1; i >= 0 && (first - i) * CELL < cushion; i--) calm[i + row] = Math.min(calm[i + row], 0);
      }
    }
  }
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (solid[c] || (i && solid[c - 1])) continue;
    u[c] = open[k] * (i ? (calm[c] + calm[c - 1]) / 2 : calm[c]);
  }

  // Step 2. Find the pressure that removes every gain or loss of air, then apply it.
  const p = new Float32Array(n), gain = new Float32Array(n);
  const outflow = (k) => open[k]; // the far edge starts with open wind
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (solid[c]) continue;
    gain[c] = (i < nx - 1 ? u[c + 1] : outflow(k) * calm[c]) - u[c];
  }
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const push = sweep < 4 ? 1 : 1.86;
    for (let colour = 0; colour < 2; colour++) {
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
        for (let i = (j + k + colour) & 1, c = i + j * sy + k * sz; i < nx; i += 2, c += 2) {
          if (solid[c]) continue;
          let sum = 0, count = 0;
          // Edges of the grid are open (pressure 0). Walls and the ground let nothing through.
          if (i === 0) count++; else if (!solid[c - 1]) { sum += p[c - 1]; count++; }
          if (i === nx - 1) count++; else if (!solid[c + 1]) { sum += p[c + 1]; count++; }
          if (j === 0) count++; else if (!solid[c - sy]) { sum += p[c - sy]; count++; }
          if (j === ny - 1) count++; else if (!solid[c + sy]) { sum += p[c + sy]; count++; }
          if (k > 0 && !solid[c - sz]) { sum += p[c - sz]; count++; }
          if (k === nz - 1) count++; else if (!solid[c + sz]) { sum += p[c + sz]; count++; }
          if (count) p[c] += push * ((sum - gain[c]) / count - p[c]);
        }
      }
    }
  }
  // Speeds at cell centres, which is what drawing and the board need.
  const U = new Float32Array(n), V = new Float32Array(n), Wup = new Float32Array(n);
  const face = (c, back, first) => solid[c] || (!first && solid[c - back]) ? 0 : p[c] - (first ? 0 : p[c - back]);
  let worst = 0;
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (solid[c]) continue;
    const a = u[c] - face(c, 1, i === 0);
    const b = i === nx - 1 ? outflow(k) * calm[c] + p[c] : solid[c + 1] ? 0 : u[c + 1] - face(c + 1, 1, false);
    const l = -face(c, sy, j === 0), r = j === ny - 1 ? p[c] : solid[c + sy] ? 0 : -face(c + sy, sy, false);
    const d = k === 0 ? 0 : -face(c, sz, false), t = k === nz - 1 ? p[c] : solid[c + sz] ? 0 : -face(c + sz, sz, false);
    U[c] = (a + b) / 2; V[c] = (l + r) / 2; Wup[c] = (d + t) / 2;
    worst = Math.max(worst, Math.abs(b - a + r - l + t - d));
  }
  return { from, nx, ny, nz, cell: CELL, half: HALF, ex, ey, U, V, W: Wup, solid, leak: worst };
}

/** Wind at a place, as a share of the forecast wind: [east, north, up]. Zero inside buildings. */
export function windAt(f, x, y, z, out = [0, 0, 0]) {
  const a = (x * f.ex + y * f.ey + f.half) / f.cell - 0.5, b = (-x * f.ey + y * f.ex + f.half) / f.cell - 0.5;
  const c = Math.max(0, z / f.cell - 0.5);
  const i = Math.floor(a), j = Math.floor(b), k = Math.floor(c);
  if (i < 0 || j < 0 || i >= f.nx - 1 || j >= f.ny - 1 || k >= f.nz - 1) {
    const s = openWind(z);
    out[0] = f.ex * s; out[1] = f.ey * s; out[2] = 0;
    return out;
  }
  let u = 0, v = 0, w = 0;
  for (let q = 0; q < 8; q++) {
    const di = q & 1, dj = (q >> 1) & 1, dk = q >> 2;
    const m = (di ? a - i : 1 - a + i) * (dj ? b - j : 1 - b + j) * (dk ? c - k : 1 - c + k);
    const at = i + di + (j + dj) * f.nx + (k + dk) * f.nx * f.ny;
    u += m * f.U[at]; v += m * f.V[at]; w += m * f.W[at];
  }
  out[0] = u * f.ex - v * f.ey; out[1] = u * f.ey + v * f.ex; out[2] = w;
  return out;
}

/** Average wind on a board, against open ground at the same height. Above 1 means the street speeds it up. */
export function atBoard(f, { facing, width, height, gap }) {
  const a = facing * Math.PI / 180, fx = Math.cos(a), fy = -Math.sin(a); // along the board
  let sum = 0, count = 0;
  for (let s = -2; s <= 2; s++) for (let t = 0; t < 3; t++) {
    const z = gap + height * (t + 0.5) / 3;
    const [u, v] = windAt(f, fx * width * s / 5, fy * width * s / 5, z);
    sum += Math.hypot(u, v) / openWind(z); count++;
  }
  return sum / count;
}
