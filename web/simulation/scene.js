// Draws the street around one board and lets people look around it.
//
// One unit is one metre. x is east, y is up and z is south, so north is -z.
// Everything here only draws. What happens to the board is decided in physics.js.
import * as T from './vendor/three.min.js';
import { windAt } from './flow.js';
import { heading, posts, postRadius } from './physics.js';

const REACH = 150; // metres shown around the board
const INK = '#211a14', ORANGE = '#f76b2d', RED = '#cf1020';
const GROUND = '#ebe4d4', PAVEMENT = '#fbf8f0', GREEN = '#b5d690', WATER = '#9fcfe8';
const ROOF = new T.Color('#fffcf5'), WALL = new T.Color('#f3eee5');
// Bigger roads lie over smaller ones. [colour, height above ground]
const ROADS = { motorway: ['#7a7773', 0.2], trunk: ['#7a7773', 0.2], primary: ['#7a7773', 0.2], secondary: ['#86827d', 0.18], tertiary: ['#938e88', 0.16] };
const SMALL_ROAD = ['#a5a099', 0.14], PATH = ['#d9ccb2', 0.11], RAIL = ['#6b6460', 0.12];
const BRIDGE_M = 6.5; // clearance of one level of flyover, a common figure. Not mapped, so it is labelled as an estimate
const PATHS = new Set(['footway', 'path', 'steps', 'pedestrian']);
const still = matchMedia('(prefers-reduced-motion:reduce)');

const at = ([x, y], h = 0) => new T.Vector3(x, h, -y);
const smooth = (t) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

/** Cut a material off at the edge of the area shown. */
function clipped(material, reach = REACH + 8) {
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot=(modelMatrix*vec4(position,1.)).xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSpot;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif(length(vSpot)>${reach.toFixed(1)})discard;`);
  };
  return material;
}

/** A flat strip along a line. height is a number, or a function of the distance along it. */
function strip(line, width, height) {
  const spots = [], index = [];
  let along = 0;
  line.forEach((q, i) => {
    const a = line[i - 1] ?? q, b = line[i + 1] ?? q;
    const before = [q[0] - a[0], q[1] - a[1]], after = [b[0] - q[0], b[1] - q[1]];
    const l1 = Math.hypot(...before) || 1, l2 = Math.hypot(...after) || 1;
    if (i) along += l1;
    const n1 = i ? [-before[1] / l1, before[0] / l1] : [-after[1] / l2, after[0] / l2];
    const n2 = i < line.length - 1 ? [-after[1] / l2, after[0] / l2] : n1;
    let nx = n1[0] + n2[0], ny = n1[1] + n2[1];
    const l = Math.hypot(nx, ny) || 1;
    // Sharpen the corner so the strip keeps its width, but never into a spike.
    const reach = Math.min(1.8, 2 / Math.max(0.2, l)) * width / 2;
    nx = nx / l * reach; ny = ny / l * reach;
    const h = typeof height === 'function' ? height(along) : height;
    spots.push(q[0] + nx, h, -(q[1] + ny), q[0] - nx, h, -(q[1] - ny));
    if (i) { const k = i * 2; index.push(k - 2, k - 1, k, k - 1, k + 1, k); }
  });
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(spots, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** More points along a line, so ramps curve smoothly. */
function finer(line, step = 6) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
/** Street names without the extra parts maps add, such as brackets and hyphens. */
const plain = (name) => name.replace(/\s*\(.*\)/, '').replace(/\s*-\s*/g, ' ');
const lengthOf = (line) => line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0);

function polygon(points) {
  const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  return shape;
}
const flat = (points, h) => new T.ShapeGeometry(polygon(points)).rotateX(-Math.PI / 2).translate(0, h, 0);

function text(words, { size = 96, colour = '#fff', weight = 600, halo = null } = {}) {
  const c = document.createElement('canvas'), pen = c.getContext('2d');
  const font = `${weight} ${size}px "Anek Latin", sans-serif`;
  pen.font = font;
  c.width = Math.ceil(pen.measureText(words).width + size * 0.5); c.height = Math.ceil(size * 1.3);
  pen.font = font; pen.textBaseline = 'middle'; pen.textAlign = 'center';
  if (halo) { pen.lineWidth = size * 0.16; pen.strokeStyle = halo; pen.lineJoin = 'round'; pen.strokeText(words, c.width / 2, c.height / 2); }
  pen.fillStyle = colour; pen.fillText(words, c.width / 2, c.height / 2);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  return { texture: t, ratio: c.width / c.height };
}

export function createScene(host, { street, board, onPick }) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  host.append(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', `3D view of the street around board ${board.id}. Arrow keys turn and tilt, plus and minus zoom.`);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(38, 1, 1, 1600);
  scene.add(new T.HemisphereLight('#f4f8ff', '#efe7da', 2.5));
  const sun = new T.DirectionalLight('#fff3dc', 1.05);
  sun.position.set(-130, 210, 90);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -185, right: 185, top: 185, bottom: -185, near: 20, far: 520 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.35; sun.shadow.radius = 3;
  scene.add(sun);

  const paint = (colour, extra = {}) => new T.MeshLambertMaterial({ color: colour, side: T.DoubleSide, ...extra });

  /* ---------- Ground, parks and water ---------- */
  const slab = new T.Mesh(new T.CylinderGeometry(REACH + 8, REACH + 5, 7, 128).translate(0, -3.5, 0), [paint('#d9c9aa'), paint(GROUND), paint('#cdbb98')]);
  slab.receiveShadow = true;
  scene.add(slab);
  for (const a of street.areas) {
    const ring = a.p[0][0] === a.p.at(-1)[0] && a.p[0][1] === a.p.at(-1)[1];
    if (a.k !== 'stream' && !ring) continue;
    const g = a.k === 'stream' ? strip(a.p, 5, 0.06) : flat(a.p.slice(0, -1), a.k === 'water' ? 0.07 : 0.05);
    const m = new T.Mesh(g, clipped(paint(a.k === 'green' ? GREEN : WATER)));
    m.receiveShadow = true;
    scene.add(m);
  }

  /* ---------- Roads ---------- */
  const look = (r) => r.kind === 'rail' ? RAIL : PATHS.has(r.kind) ? PATH : ROADS[r.kind.replace('_link', '')] ?? SMALL_ROAD;
  const onGround = street.roads.filter((r) => !r.tunnel && !(r.bridge && lengthOf(r.p) > 40));
  const raised = street.roads.filter((r) => !r.tunnel && r.bridge && lengthOf(r.p) > 40);
  const byLook = new Map(), kerbs = [];
  for (const r of onGround) {
    const [colour, h] = look(r);
    if (!byLook.has(colour)) byLook.set(colour, []);
    const line = finer(r.p, 25);
    byLook.get(colour).push(strip(line, r.width, h));
    // Round ends close the corners where roads meet.
    for (const end of [r.p[0], r.p.at(-1)]) byLook.get(colour).push(new T.CircleGeometry(r.width / 2, 20).rotateX(-Math.PI / 2).translate(end[0], h, -end[1]));
    if (r.kind !== 'rail' && !PATHS.has(r.kind) && r.width >= 5) kerbs.push(strip(line, r.width + (r.width > 7 ? 5 : 2.6), 0.09));
  }
  const lay = (parts, material) => {
    if (!parts.length) return;
    const bare = parts.map((g) => { const c = g.index ? g.toNonIndexed() : g; c.deleteAttribute('uv'); return c; });
    const m = new T.Mesh(T.mergeGeometries(bare), material);
    m.receiveShadow = true;
    scene.add(m);
  };
  lay(kerbs, clipped(paint(PAVEMENT)));
  for (const [colour, parts] of byLook) lay(parts, clipped(paint(colour)));

  // Dashed lane lines, left out where another road crosses.
  const near = (x, y, line) => {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], ex = line[i][0] - ax, ey = line[i][1] - ay;
      const s = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
      best = Math.min(best, Math.hypot(ax + s * ex - x, ay + s * ey - y));
    }
    return best;
  };
  const dashes = [];
  const wide = onGround.filter((r) => r.width >= 7 && r.kind !== 'rail' && !PATHS.has(r.kind));
  for (const r of wide) {
    const lanes = Math.max(2, Math.round(r.lanes ?? r.width / 3.4)), h = look(r)[1] + 0.05;
    const others = onGround.filter((o) => o !== r && o.name !== r.name && o.width >= 4 && !PATHS.has(o.kind));
    let walked = 0;
    for (let i = 1; i < r.p.length; i++) {
      const [a, b] = [r.p[i - 1], r.p[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      for (let d = (7 - walked % 7) % 7; d + 3 < L; d += 7) {
        const x = a[0] + u[0] * (d + 1.5), y = a[1] + u[1] * (d + 1.5);
        if (Math.hypot(x, y) > REACH + 6 || others.some((o) => near(x, y, o.p) < o.width / 2 + 1)) continue;
        for (let lane = 1; lane < lanes; lane++) {
          const off = (lane / lanes - 0.5) * r.width, from = [a[0] + u[0] * d - u[1] * off, a[1] + u[1] * d + u[0] * off];
          dashes.push(strip([from, [from[0] + u[0] * 3, from[1] + u[1] * 3]], 0.24, h));
        }
      }
      walked += L;
    }
  }
  lay(dashes, clipped(paint('#f4efe4')));

  /* ---------- Flyovers and raised rail ---------- */
  const touches = (end, me) => street.roads.some((r) => r !== me && !r.bridge && near(end[0], end[1], r.p) < 1.5);
  const decks = [];
  for (const r of raised) {
    const line = finer(r.p), L = lengthOf(line), top = BRIDGE_M * Math.max(1, r.layer ?? 1);
    const [startsLow, endsLow] = [touches(r.p[0], r), touches(r.p.at(-1), r)];
    const ramp = Math.min(70, L / 2.2);
    const rise = (d) => top * Math.min(startsLow ? smooth(d / ramp) : 1, endsLow ? smooth((L - d) / ramp) : 1) + 0.25;
    const tone = r.being_built ? '#c9c5be' : r.kind === 'rail' ? '#b3aea6' : '#8f8c88';
    const deck = new T.Mesh(strip(line, r.width, (d) => rise(d) + 0.02), clipped(paint(tone)));
    deck.castShadow = deck.receiveShadow = true;
    scene.add(deck);
    const sides = [], piers = [];
    let d = 0, sincePier = 12;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      for (const s of [1, -1]) {
        const o = s * r.width / 2, p = [a[0] - u[1] * o, a[1] + u[0] * o], q = [b[0] - u[1] * o, b[1] + u[0] * o];
        const g = new T.BufferGeometry(), [h0, h1] = [rise(d), rise(d + l)];
        g.setAttribute('position', new T.Float32BufferAttribute([p[0], h0 - 1.3, -p[1], q[0], h1 - 1.3, -q[1], q[0], h1 + 0.9, -q[1], p[0], h0 - 1.3, -p[1], q[0], h1 + 0.9, -q[1], p[0], h0 + 0.9, -p[1]], 3));
        g.computeVertexNormals();
        sides.push(g);
      }
      d += l; sincePier += l;
      if (sincePier > 24 && rise(d) > 3 && Math.hypot(...b) < REACH) {
        piers.push(new T.BoxGeometry(Math.min(3, r.width * 0.3), rise(d) - 1.2, 1.4).rotateY(Math.atan2(u[1], u[0]) + Math.PI / 2).translate(b[0], (rise(d) - 1.2) / 2, -b[1]).toNonIndexed());
        sincePier = 0;
      }
    }
    const wall = new T.Mesh(T.mergeGeometries(sides), clipped(paint('#e6e2da')));
    wall.castShadow = true;
    scene.add(wall);
    if (piers.length) { const m = new T.Mesh(T.mergeGeometries(piers), paint('#d8d3ca')); m.castShadow = true; scene.add(m); }
    decks.push({ mesh: deck, road: r, top });
    deck.userData.pick = () => ({ type: 'bridge', name: r.name ? plain(r.name) : (r.kind === 'rail' ? 'Raised rail line' : 'Flyover'), width: r.width, height: top, built: !r.being_built });
  }

  /* ---------- Buildings: plain blocks at their real size ---------- */
  const shown = street.buildings.filter((b) => b.p.some(([x, y]) => Math.hypot(x, y) < REACH));
  const blocks = [], owner = [], edges = [];
  for (const [n, b] of shown.entries()) {
    const g = new T.ExtrudeGeometry(polygon(b.p), { depth: b.h, bevelEnabled: false }).rotateX(-Math.PI / 2);
    const solid = g.index ? g.toNonIndexed() : g;
    solid.deleteAttribute('uv');
    solid.computeVertexNormals();
    const normal = solid.attributes.normal, tint = new Float32Array(normal.count * 3);
    const shade = 0.97 + 0.03 * Math.sin(n * 12.9); // neighbours differ a little, so shapes stay readable
    for (let i = 0; i < normal.count; i++) {
      const c = normal.getY(i) > 0.5 ? ROOF : WALL;
      tint.set([c.r * shade, c.g * shade, c.b * shade], i * 3);
    }
    solid.setAttribute('color', new T.BufferAttribute(tint, 3));
    blocks.push(solid);
    for (let i = 0; i < normal.count / 3; i++) owner.push(n);
    edges.push(new T.EdgesGeometry(solid, 30));
  }
  let city = null;
  if (blocks.length) {
    city = new T.Mesh(T.mergeGeometries(blocks), new T.MeshLambertMaterial({ vertexColors: true }));
    city.castShadow = city.receiveShadow = true;
    scene.add(city);
    const line = new T.LineSegments(T.mergeGeometries(edges), new T.LineBasicMaterial({ color: '#a89e8c', transparent: true, opacity: 0.6 }));
    scene.add(line);
  }
  const chosen = new T.Mesh(new T.BufferGeometry(), new T.MeshLambertMaterial({ color: '#ffd9a8', emissive: '#6b3a12', emissiveIntensity: 0.25, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  chosen.visible = false;
  scene.add(chosen);

  /* ---------- Trees and bus stops, only where they are mapped ---------- */
  if (street.trees.length) {
    const trunk = new T.InstancedMesh(new T.CylinderGeometry(0.22, 0.3, 3, 6).translate(0, 1.5, 0), paint('#8a6f52'), street.trees.length);
    const crown = new T.InstancedMesh(new T.IcosahedronGeometry(2.6, 2).scale(1, 1.15, 1).translate(0, 5.2, 0), paint('#7fa758'), street.trees.length);
    const m = new T.Matrix4();
    street.trees.forEach(([x, y], i) => { const s = 0.85 + (i * 0.37 % 0.4); m.makeScale(s, s, s).setPosition(x, 0, -y); trunk.setMatrixAt(i, m); crown.setMatrixAt(i, m); });
    for (const t of [trunk, crown]) { t.castShadow = true; scene.add(t); }
  }
  for (const [x, y] of street.stops) {
    const stop = new T.Group();
    const roof = new T.Mesh(new T.BoxGeometry(5, 0.2, 1.8), paint('#2f6f8f')); roof.position.y = 2.6;
    const back = new T.Mesh(new T.BoxGeometry(5, 1.6, 0.1), paint('#cfe0e6')); back.position.set(0, 1.5, -0.8);
    stop.add(roof, back);
    for (const px of [-2.3, 2.3]) { const post = new T.Mesh(new T.BoxGeometry(0.14, 2.6, 0.14), paint('#55504a')); post.position.set(px, 1.3, 0.6); stop.add(post); }
    stop.traverse((o) => { o.castShadow = true; });
    stop.position.set(x, 0, -y);
    const road = onGround.filter((r) => r.width >= 6).sort((a, b) => near(x, y, a.p) - near(x, y, b.p))[0];
    if (road) { const i = road.p.findIndex((q, k) => k && near(x, y, [road.p[k - 1], q]) < near(x, y, road.p) + 0.1), [a, b] = [road.p[i - 1], road.p[i]]; stop.rotation.y = Math.atan2(b[1] - a[1], b[0] - a[0]); }
    scene.add(stop);
  }

  /* ---------- Street names, lying on the road ---------- */
  const names = new T.Group();
  scene.add(names);
  const bestRun = new Map();
  for (const r of onGround.filter((o) => o.name && o.width >= 4)) {
    for (let i = 1; i < r.p.length; i++) {
      // Join pieces that keep going nearly straight.
      let j = i;
      const way = Math.atan2(r.p[i][1] - r.p[i - 1][1], r.p[i][0] - r.p[i - 1][0]);
      while (j + 1 < r.p.length && Math.abs(Math.sin((Math.atan2(r.p[j + 1][1] - r.p[j][1], r.p[j + 1][0] - r.p[j][0]) - way))) < 0.1) j++;
      const a = r.p[i - 1], b = r.p[j], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], out = Math.hypot(...mid);
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), score = Math.min(L, 90) - Math.max(0, out - 70);
      if (out < REACH - 25 && score > (bestRun.get(r.name)?.score ?? -40)) bestRun.set(r.name, { score, L, mid, way: Math.atan2(b[1] - a[1], b[0] - a[0]), r });
    }
  }
  for (const [name, run] of bestRun) {
    const { texture, ratio } = text(plain(name), { colour: run.r.width >= 8 ? '#ffffff' : '#4d463f' });
    const tall = Math.min(run.r.width * 0.55, 5.2, run.L * 0.9 / ratio);
    if (tall < 1.7) continue;
    const m = new T.Mesh(new T.PlaneGeometry(tall * ratio, tall).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
    m.position.copy(at(run.mid, 0.34));
    m.rotation.y = run.way;
    m.userData.way = run.way;
    names.add(m);
  }

  /* ---------- A little traffic, for scale. These cars are not data ---------- */
  const lanes = wide.filter((r) => lengthOf(r.p) > 60).slice(0, 8);
  const cars = [];
  if (lanes.length) {
    const tones = ['#f3eee4', '#c9cdd0', '#4f5357', '#b8432f', '#e0b23c', '#39606f'];
    for (let i = 0; i < 16; i++) {
      const r = lanes[i % lanes.length], car = new T.Group(), bus = i % 7 === 3;
      const [l, w, h] = bus ? [10.5, 2.5, 2.7] : [4.2, 1.8, 0.75];
      const body = new T.Mesh(new T.BoxGeometry(l, h, w), paint(bus ? '#2d7a56' : tones[i % 6])); body.position.y = h / 2 + 0.35;
      car.add(body);
      if (!bus) { const cab = new T.Mesh(new T.BoxGeometry(2.1, 0.6, 1.6), paint('#37383a')); cab.position.set(-0.2, 1.35, 0); car.add(cab); }
      scene.add(car);
      const back = !r.oneway && i % 2 === 1, line = back ? [...r.p].reverse() : r.p;
      cars.push({ car, line, L: lengthOf(line), d: (i * 47) % lengthOf(line), pace: 7 + (i * 1.7) % 4, side: r.oneway ? ((i % 2) - 0.5) * r.width / 2 : r.width / 4 });
    }
  }
  function drive(seconds) {
    for (const c of cars) {
      c.d = (c.d + c.pace * seconds) % c.L;
      let left = c.d, i = 1;
      while (i < c.line.length - 1) { const l = Math.hypot(c.line[i][0] - c.line[i - 1][0], c.line[i][1] - c.line[i - 1][1]); if (left <= l) break; left -= l; i++; }
      const [a, b] = [c.line[i - 1], c.line[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const x = a[0] + u[0] * left - u[1] * c.side, y = a[1] + u[1] * left + u[0] * c.side; // keep left
      c.car.position.set(x, 0.2, -y);
      c.car.rotation.y = Math.atan2(u[1], u[0]);
      c.car.visible = Math.hypot(x, y) < REACH + 4;
    }
  }
  drive(0);

  /* ---------- The board ---------- */
  const stand = new T.Group(); // turned to face the right way
  stand.rotation.y = Math.PI - street.facing * Math.PI / 180;
  const pivot = new T.Group(); // tips over at the base
  stand.add(pivot);
  scene.add(stand);
  const measures = new T.Group();
  stand.add(measures);
  const ring = new T.Mesh(new T.RingGeometry(1, 1.07, 96).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.95 }));
  ring.position.y = 0.36;
  scene.add(ring);
  const zone = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.25, depthWrite: false, side: T.DoubleSide }));
  const zoneEdge = new T.LineLoop(new T.BufferGeometry(), new T.LineBasicMaterial({ color: RED }));
  scene.add(zone, zoneEdge);
  let size = null, licensed = null, towards = street.facing, tilt = 0;
  const empty = (g) => {
    const materials = new Set();
    g.traverse(o => {
      o.geometry?.dispose();
      if (o.material) for (const m of [o.material].flat()) materials.add(m);
    });
    for (const m of materials) { m.map?.dispose(); m.dispose(); }
    g.clear();
  };

  function face(w, h) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = Math.min(2048, Math.max(256, Math.round(1024 * h / w)));
    const pen = c.getContext('2d'), H = c.height;
    pen.fillStyle = ORANGE; pen.fillRect(0, 0, 1024, H);
    pen.fillStyle = '#fff3dc'; pen.beginPath(); pen.arc(1024 - H * 0.2, H * 0.6, H * 0.6, 0, 7); pen.fill();
    pen.fillStyle = INK; pen.textBaseline = 'alphabetic';
    const fit = (words, weight, want, room) => { pen.font = `${weight} ${want}px "Anek Latin", sans-serif`; const wide = pen.measureText(words).width; if (wide > room) pen.font = `${weight} ${want * room / wide}px "Anek Latin", sans-serif`; };
    fit(board.id, 750, H * 0.36, 500); pen.fillText(board.id, 60, H * 0.56);
    fit(board.street ?? board.zone_name, 500, H * 0.15, 520); pen.fillText(board.street ?? board.zone_name, 64, H * 0.76);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  const labels = { width: [0, 0, 0], height: [0, 0, 0], gap: [0, 0, 0], top: [0, 0, 0], licence: [0, 0, 0] };
  function setSize(next, allowed, frame) {
    size = next; licensed = allowed;
    stand.rotation.y = Math.PI - street.facing * Math.PI / 180;
    empty(pivot); empty(measures);
    const { width: w, height: h, gap } = size, steel = paint('#5b554e');
    const map = face(w, h);
    const panel = new T.Mesh(new T.BoxGeometry(w, h, 0.4), [steel, steel, steel, steel, new T.MeshLambertMaterial({ map, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.3 }), steel]);
    panel.position.y = gap + h / 2;
    pivot.add(panel);
    const legs = posts(frame, w), radius = postRadius(frame), postHeight = gap + h * 0.96;
    for (const x of legs) {
      const leg = new T.Mesh(new T.CylinderGeometry(radius * 0.86, radius, postHeight, 16), steel);
      leg.position.set(x, postHeight / 2, -0.42);
      const collar = new T.Mesh(new T.CylinderGeometry(radius * 1.4, radius * 1.7, 0.32, 12), steel);
      collar.position.set(x, 0.32, -0.42);
      pivot.add(leg, collar);
    }
    if (frame === 'truss') {
      const span = legs[1] - legs[0];
      for (const x of [-span / 2, span / 2]) for (const sign of [-1, 1]) {
        const brace = new T.Mesh(new T.BoxGeometry(0.12, Math.hypot(span, postHeight - 0.5), 0.12), steel);
        brace.position.set(x, (postHeight + 0.5) / 2, -0.65);
        brace.rotation.z = sign * Math.atan2(span, postHeight - 0.5);
        pivot.add(brace);
      }
    }
    for (let y = gap + h * 0.15; y < gap + h; y += h * 0.23) { const beam = new T.Mesh(new T.BoxGeometry(w * 0.98, 0.18, 0.18), steel); beam.position.set(0, y, -0.32); pivot.add(beam); }
    pivot.traverse((o) => { o.castShadow = true; });

    // Dimension lines, like on a drawing
    const top = gap + h, r = w / 2 + 1.5, lines = [];
    const mark = (a, b, tick) => lines.push(...a, ...b, ...tick(a, -1), ...tick(a, 1), ...tick(b, -1), ...tick(b, 1));
    const up = ([x, y, z], s) => [x, y + 0.5 * s, z], over = ([x, y, z], s) => [x + 0.5 * s, y, z];
    mark([-w / 2, top + 1.2, 0.3], [w / 2, top + 1.2, 0.3], up);
    mark([r, gap, 0.3], [r, top, 0.3], over);
    mark([r, 0.2, 0.3], [r, gap, 0.3], over);
    mark([-r, 0.2, 0.3], [-r, top, 0.3], over);
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(lines, 3));
    measures.add(new T.LineSegments(g, new T.LineBasicMaterial({ color: INK })));
    Object.assign(labels, { width: [0, top + 1.2, 0.3], height: [r, gap + h / 2, 0.3], gap: [r, gap / 2, 0.3], top: [-r, top / 2, 0.3], licence: null });
    if (allowed && (Math.abs(allowed.width - w) > 0.15 || Math.abs(allowed.height - h) > 0.15)) {
      const [a, b, c] = [allowed.width / 2, allowed.gap, allowed.gap + allowed.height];
      const box = new T.BufferGeometry(); box.setAttribute('position', new T.Float32BufferAttribute([-a, b, 0.35, a, b, 0.35, a, c, 0.35, -a, c, 0.35, -a, b, 0.35], 3));
      const line = new T.Line(box, new T.LineDashedMaterial({ color: INK, dashSize: 0.7, gapSize: 0.45 }));
      line.computeLineDistances();
      measures.add(line);
      labels.licence = [a, b, 0.4];
    }
    ring.scale.setScalar(Math.max(w * 0.62, 5.5));
    setFall(towards);
  }

  /** Mark the ground the board would cover. */
  function setFall(bearing, reach = size.gap + size.height) {
    towards = bearing;
    const [x, y] = heading(bearing), half = size.width / 2;
    const p = [[-y * half, x * half], [y * half, -x * half], [y * half + x * reach, -x * half + y * reach], [-y * half + x * reach, x * half + y * reach]];
    zone.geometry.dispose(); zone.geometry = flat(p, 0.42);
    zoneEdge.geometry.dispose(); zoneEdge.geometry = new T.BufferGeometry().setFromPoints(p.map((q) => at(q, 0.44)));
  }

  function setTilt(angle) {
    if (angle === tilt) return;
    tilt = angle;
    const forward = Math.abs(((towards - street.facing) % 360 + 360) % 360) < 1;
    pivot.rotation.x = forward ? angle : -angle;
    // Keep the thickness of the face and rear posts above the rendered road surface.
    pivot.position.y = (forward ? 0.44 : 1.05) * Math.sin(angle);
    renderer.shadowMap.needsUpdate = true;
  }

  /* ---------- Wind: streaks and a map of speeds ---------- */
  const TRAILS = 420, POINTS = 12;
  const trail = [];
  const spots = new Float32Array(TRAILS * POINTS * 6), nexts = new Float32Array(TRAILS * POINTS * 6), shades = new Float32Array(TRAILS * POINTS * 4);
  const sides = new Float32Array(TRAILS * POINTS * 2), links = [];
  for (let i = 0; i < TRAILS; i++) for (let k = 0; k < POINTS; k++) {
    const q = (i * POINTS + k) * 2;
    sides[q] = 1; sides[q + 1] = -1;
    if (k) links.push(q - 2, q - 1, q, q - 1, q + 1, q);
  }
  const streaks = new T.BufferGeometry();
  streaks.setAttribute('position', new T.BufferAttribute(spots, 3).setUsage(T.DynamicDrawUsage));
  streaks.setAttribute('next', new T.BufferAttribute(nexts, 3).setUsage(T.DynamicDrawUsage));
  streaks.setAttribute('shade', new T.BufferAttribute(shades, 2).setUsage(T.DynamicDrawUsage));
  streaks.setAttribute('side', new T.BufferAttribute(sides, 1));
  streaks.setIndex(links);
  const streakPaint = new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide,
    uniforms: { view: { value: new T.Vector2(1, 1) }, thick: { value: 2.4 } },
    vertexShader: `attribute vec3 next;attribute vec2 shade;attribute float side;uniform vec2 view;uniform float thick;varying vec2 vShade;
      void main(){vShade=shade;vec4 a=projectionMatrix*modelViewMatrix*vec4(position,1.),b=projectionMatrix*modelViewMatrix*vec4(next,1.);
      vec2 d=(b.xy/b.w-a.xy/a.w)*view;d=length(d)>1e-4?normalize(d):vec2(1.,0.);a.xy+=vec2(-d.y,d.x)*side*thick*shade.x/view*a.w;gl_Position=a;}`,
    fragmentShader: `varying vec2 vShade;void main(){vec3 slow=vec3(.56,.70,.80),fast=vec3(.07,.27,.50);
      gl_FragColor=vec4(mix(slow,fast,clamp((vShade.y-.5)/.8,0.,1.)),vShade.x*.7);
      #include <colorspace_fragment>
      }`,
  });
  const wind = new T.Mesh(streaks, streakPaint);
  wind.frustumCulled = false;
  wind.renderOrder = 5;
  scene.add(wind);
  const heat = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), clipped(new T.MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false })));
  heat.position.y = 0.5; heat.visible = false;
  scene.add(heat);
  let flow = null, speed = 0;

  function reborn(t, anywhere) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * (REACH + 4);
    t.x = Math.cos(a) * r; t.y = Math.sin(a) * r;
    if (!anywhere && flow) { // most streaks come in with the wind
      const side = (Math.random() * 2 - 1) * REACH;
      t.x = -flow.ex * Math.sqrt(REACH ** 2 - side ** 2) - flow.ey * side; t.y = -flow.ey * Math.sqrt(REACH ** 2 - side ** 2) + flow.ex * side;
    }
    t.z = 2 + Math.random() ** 1.6 * 34;
    t.life = 2 + Math.random() * 5; t.age = 0; t.wait = 0;
    t.line = Array.from({ length: POINTS }, () => [t.x, t.y, t.z, 0]);
  }
  for (let i = 0; i < TRAILS; i++) { const t = {}; reborn(t, true); trail.push(t); }

  function blow(seconds) {
    const metres = speed / 3.6, here = [0, 0, 0], gap = Math.max(0.03, Math.min(0.12, 2.2 / Math.max(metres, 4)));
    let s = 0;
    for (const t of trail) {
      windAt(flow, t.x, t.y, t.z, here);
      const share = Math.hypot(here[0], here[1], here[2]);
      t.x += here[0] * metres * seconds; t.y += here[1] * metres * seconds; t.z = Math.max(0.6, t.z + here[2] * metres * seconds);
      t.age += seconds; t.wait += seconds;
      if (t.wait > gap) { t.wait = 0; t.line.pop(); t.line.unshift([t.x, t.y, t.z, share]); } else t.line[0] = [t.x, t.y, t.z, share];
      if (t.age > t.life || Math.hypot(t.x, t.y) > REACH + 8 || share < 0.02) reborn(t, Math.random() < 0.55);
      const fade = Math.min(1, t.age / 0.5, (t.life - t.age) / 0.5) * Math.min(1, speed / 45);
      for (let k = 0; k < POINTS; k++, s++) {
        const a = t.line[k], b = t.line[k ? k - 1 : 1], tone = Math.max(0, fade * (1 - k / (POINTS - 1)));
        for (const q of [s * 2, s * 2 + 1]) {
          spots[q * 3] = a[0]; spots[q * 3 + 1] = a[2]; spots[q * 3 + 2] = -a[1];
          nexts[q * 3] = b[0]; nexts[q * 3 + 1] = b[2]; nexts[q * 3 + 2] = -b[1];
          shades[q * 2] = tone; shades[q * 2 + 1] = a[3];
        }
      }
    }
    for (const name of ['position', 'next', 'shade']) streaks.attributes[name].needsUpdate = true;
  }

  /** A new wind field. Draws the speed map at the height of the middle of the board. */
  function setFlow(f) {
    flow = f;
    wind.visible = Boolean(f) && layers.wind;
    heat.visible = Boolean(f) && layers.speeds;
    if (!f) return;
    const c = document.createElement('canvas'); c.width = f.nx; c.height = f.ny;
    const pen = c.getContext('2d'), image = pen.createImageData(f.nx, f.ny);
    const k = Math.min(f.nz - 1, Math.round((size.gap + size.height / 2) / f.cell - 0.5)), start = k * f.nx * f.ny;
    for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
      const at_ = start + i + j * f.nx, v = Math.hypot(f.U[at_], f.V[at_]), o = ((f.ny - 1 - j) * f.nx + i) * 4;
      const s = Math.min(1, v / 1.25), tone = [[250, 246, 236], [150, 190, 212], [28, 82, 138]], p = s < 0.6 ? [0, s / 0.6] : [1, (s - 0.6) / 0.4];
      for (let q = 0; q < 3; q++) image.data[o + q] = tone[p[0]][q] + (tone[p[0] + 1][q] - tone[p[0]][q]) * p[1];
      image.data[o + 3] = f.solid[at_] ? 0 : 255;
    }
    pen.putImageData(image, 0, 0);
    heat.material.map?.dispose();
    heat.material.map = new T.CanvasTexture(c); heat.material.map.colorSpace = T.SRGBColorSpace; heat.material.needsUpdate = true;
    heat.scale.setScalar(1); heat.scale.set(f.nx * f.cell, 1, f.ny * f.cell);
    heat.rotation.y = Math.atan2(f.ey, f.ex);
    for (const t of trail) reborn(t, true);
  }

  /* ---------- Looking around ---------- */
  const controls = new T.MapControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 14, maxDistance: 520, maxPolarAngle: 1.52, zoomToCursor: true, rotateSpeed: 0.7, zoomSpeed: 1.1 });
  let flight = null;
  const place = (bearing, away, rise, height) => {
    const [x, y] = heading(bearing), flatAway = away * Math.cos(rise);
    return { target: new T.Vector3(0, height, 0), eye: new T.Vector3(x * flatAway, height + away * Math.sin(rise), -y * flatAway) };
  };
  const ray = new T.Raycaster(), finger = new T.Vector2();
  /** The angle from which buildings hide the least of the board and the ground it would hit. */
  function clear(turns, view) {
    const [x, y] = heading(towards), reach = size.gap + size.height, half = size.width * 0.4;
    const seen = [new T.Vector3(0, size.gap + size.height * 0.5, 0),
      ...[[0.3, half], [0.3, -half], [0.9, half], [0.9, -half]].map(([d, s]) => new T.Vector3(x * reach * d - y * s, 0.6, -(y * reach * d + x * s)))];
    const solid = [city, ...decks.map((d) => d.mesh)].filter(Boolean);
    const hidden = (turn) => {
      const { eye } = view(turn);
      return seen.filter((spot_) => {
        ray.set(eye, spot_.clone().sub(eye).normalize()); ray.far = eye.distanceTo(spot_) - 2;
        const hit = ray.intersectObjects(solid).length > 0;
        ray.far = Infinity;
        return hit;
      }).length;
    };
    const count = turns.map(hidden);
    return view(turns[count.indexOf(Math.min(...count))]);
  }
  const views = {
    overview: () => clear([32, -32, 14, -14, 50, -50, 75, -75], (turn) => place(street.facing + turn, 175, 0.56, 5)),
    top: () => place(180, 400, 1.5697, 0),
    street: () => { const v = place(street.facing + 8, 52, 0, size.gap + size.height * 0.45); v.eye.y = 1.7; return v; },
    close: () => clear([24, -24, 8, -8, 40, -40], (turn) => place(street.facing + turn, Math.max(30, size.width * 2.6), 0.16, (size.gap + size.height) * 0.52)),
    // Beside the fall, looking across it. Used while a storm runs.
    fall: () => {
      const tall = camera.aspect < 1; // on a phone the replay covers the lower part, so look lower
      const turns = [0.34, 0.6, 0.9].flatMap((rise) => [50, -50, 75, -75, 25, -25, 110, -110, 150, -150].map((turn) => [turn, rise]));
      return clear(turns, ([turn, rise]) => place(towards + turn, Math.max(46, size.width * 3.6) * (tall ? 1.15 : 1), rise, tall ? -3 : 3));
    },
    side: () => place(street.facing + 88, 62, 0.14, (size.gap + size.height) * 0.45),
  };
  function fly(to, seconds = 1.1) {
    const from = { target: controls.target.clone(), eye: camera.position.clone() };
    if (seconds === 0 || still.matches) { controls.target.copy(to.target); camera.position.copy(to.eye); flight = null; controls.update(); return; }
    const a = new T.Spherical().setFromVector3(from.eye.clone().sub(from.target)), b = new T.Spherical().setFromVector3(to.eye.clone().sub(to.target));
    let turn = b.theta - a.theta; turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    flight = { from, to, a, b, turn, t: 0, seconds };
  }
  controls.addEventListener('start', () => { flight = null; });
  function moveBy({ zoom = 1, turn = 0, tilt: lean = 0 }) {
    const off = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    off.radius = Math.max(controls.minDistance, Math.min(controls.maxDistance, off.radius * zoom));
    off.theta += turn; off.phi = Math.max(0.02, Math.min(controls.maxPolarAngle, off.phi + lean));
    fly({ target: controls.target.clone(), eye: new T.Vector3().setFromSpherical(off).add(controls.target) }, 0.35);
  }
  canvas.addEventListener('keydown', (e) => {
    const act = { ArrowLeft: { turn: -0.3 }, ArrowRight: { turn: 0.3 }, ArrowUp: { tilt: -0.15 }, ArrowDown: { tilt: 0.15 }, '+': { zoom: 0.75 }, '=': { zoom: 0.75 }, '-': { zoom: 1.33 } }[e.key];
    if (act) { e.preventDefault(); e.stopPropagation(); moveBy(act); }
  });

  /* ---------- Pointing at things ---------- */
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = canvas.getBoundingClientRect();
    finger.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2);
    ray.setFromCamera(finger, camera);
    const hit = ray.intersectObjects([city, ...decks.map((d) => d.mesh), pivot].filter(Boolean), true)[0];
    chosen.visible = false;
    if (hit?.object === city) {
      const b = shown[owner[hit.faceIndex]];
      chosen.geometry.dispose();
      chosen.geometry = new T.ExtrudeGeometry(new T.Shape(b.p.map(([x, y]) => new T.Vector2(x, y))), { depth: b.h + 0.08, bevelEnabled: false }).rotateX(-Math.PI / 2);
      chosen.visible = true;
      // Length and width along the building's own longest wall.
      let way = 0, longest = 0;
      b.p.forEach((q, i) => { const n = b.p[(i + 1) % b.p.length], l = Math.hypot(n[0] - q[0], n[1] - q[1]); if (l > longest) { longest = l; way = Math.atan2(n[1] - q[1], n[0] - q[0]); } });
      const spanOf = (a) => { const v = b.p.map(([x, y]) => x * Math.cos(a) + y * Math.sin(a)); return Math.max(...v) - Math.min(...v); };
      const mid = b.p.reduce((s, q) => [s[0] + q[0] / b.p.length, s[1] + q[1] / b.p.length], [0, 0]);
      onPick({ type: 'building', name: b.name, length: spanOf(way), width: spanOf(way + Math.PI / 2), height: b.h, source: b.from, away: Math.hypot(...mid) }, at(mid, b.h + 1));
    } else if (hit?.object.userData.pick) onPick(hit.object.userData.pick(), hit.point);
    else onPick(hit ? { type: 'board' } : null);
  });

  /* ---------- Drawing ---------- */
  const spot = new T.Vector3();
  /** Where a place in the scene is on screen, or null if it is behind the camera. */
  function onScreen(v) {
    spot.copy(v).project(camera);
    return spot.z > 1 ? null : [(spot.x + 1) / 2 * host.clientWidth, (1 - spot.y) / 2 * host.clientHeight];
  }
  const boardSpot = (name) => labels[name] && onScreen(stand.localToWorld(new T.Vector3(...labels[name])));
  function fit() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = w < h ? 50 : 38; // a tall phone screen needs a wider look
    camera.updateProjectionMatrix();
    streakPaint.uniforms.view.value.set(w, h);
  }
  const sized = new ResizeObserver(fit);
  sized.observe(host);

  let last = 0, running = true, before = () => {};
  const centre = new T.Vector3();
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    draw(dt);
  }
  function draw(dt) {
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / flight.seconds);
      const s = smooth(flight.t), { a, b, from, to } = flight;
      controls.target.lerpVectors(from.target, to.target, s);
      camera.position.setFromSphericalCoords(a.radius + (b.radius - a.radius) * s, a.phi + (b.phi - a.phi) * s, a.theta + flight.turn * s).add(controls.target);
      if (flight.t === 1) flight = null;
    }
    // Stay over the area shown.
    centre.copy(controls.target); const out = Math.hypot(centre.x, centre.z);
    if (out > REACH) { const pull = REACH / out - 1; controls.target.x += centre.x * pull; controls.target.z += centre.z * pull; camera.position.x += centre.x * pull; camera.position.z += centre.z * pull; }
    controls.update();
    camera.position.y = Math.max(1.2, camera.position.y);
    before(dt);
    if (flow && wind.visible && dt) blow(still.matches ? 0 : dt);
    if (dt && !still.matches && tilt < 0.1) drive(dt);
    measures.visible = layers.sizes && tilt < 0.06;
    const bearing = controls.getAzimuthalAngle();
    for (const n of names.children) n.rotation.y = n.userData.way + (Math.cos(n.userData.way - bearing) < 0 ? Math.PI : 0);
    renderer.render(scene, camera);
  }
  const layers = { sizes: true, wind: true, speeds: false };
  fit();

  return {
    setSize, setFlow, setFall, setTilt, views: Object.keys(views), boardSpot, onScreen, moveBy,
    setWind(kmh) { speed = kmh; },
    /** How worrying the fall zone looks: 0 hides the fill, 1 is full red. */
    setDanger(share) { zone.material.opacity = 0.08 + 0.34 * Math.min(1, share); ring.material.color.set(share >= 0.64 ? RED : ORANGE); },
    look(name, seconds) { fly(views[name](), seconds); },
    north() { const off = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target)); off.theta = 0; fly({ target: controls.target.clone(), eye: new T.Vector3().setFromSpherical(off).add(controls.target) }, 0.6); },
    get bearing() { return controls.getAzimuthalAngle() * 180 / Math.PI; },
    show(layer, on) {
      if (layer === 'wind') { layers.wind = on; wind.visible = on && Boolean(flow); }
      if (layer === 'speeds') { layers.speeds = on; heat.visible = on && Boolean(flow); }
      if (layer === 'fall') { zone.visible = on; zoneEdge.visible = on; }
      if (layer === 'names') names.visible = on;
      if (layer === 'sizes') layers.sizes = on;
    },
    get sizesShown() { return measures.visible; },
    /** Width of the board on screen in pixels, to decide how much to write beside it. */
    get boardPixels() { return size.width / (2 * camera.position.length() * Math.tan(camera.fov * Math.PI / 360)) * host.clientHeight; },
    clearPick() { chosen.visible = false; },
    onFrame(f) { before = f; },
    start() { renderer.shadowMap.needsUpdate = true; last = performance.now(); requestAnimationFrame(frame); },
    stop() { running = false; },
    /** Draw one exact moment, for tests. */
    step(dt = 0.016) { draw(dt); },
    refreshShadows() { renderer.shadowMap.needsUpdate = true; },
  };
}
