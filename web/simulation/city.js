// Buildings at their mapped shape and height, in the soft, pale look of a modern 3D map.
//
// The faint windows are painted by the graphics card from a few numbers per wall, so a hundred
// buildings cost no more to draw than plain blocks and stay clean at any distance.
import * as T from './vendor/three.min.js';
import { chance } from './life.js';

// Close to white, with a hint of rose, sand or blue, so the board and the red fall zone stand out.
const WALLS = ['#f1ebe8', '#eee2dd', '#e6e8ef', '#f3ebe0', '#e2e5ed', '#f0e5dc', '#ece9ec', '#f4efe9'];
const TALL = ['#eceaea', '#e3e7ee', '#f0e8e1', '#e8e6ea'];
const PLAIN = 0, ROWS = 1, BANDS = 2;
const PARAPET_M = 0.7;

const areaOf = (p) => p.reduce((sum, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return sum + x * b - a * y; }, 0) / 2;

/** How much a front shows: nothing on small houses and sheds, rows of windows, or ribbons of glass. */
function kindOf(b, size, n) {
  if (b.h >= 22 || (b.h >= 13 && size > 400)) return chance(n, 7) < 0.65 ? BANDS : ROWS;
  return b.h >= 8 && !(size > 900 && b.h < 12) ? ROWS : PLAIN;
}

const VERTEX = `#include <common>
attribute vec4 wall;attribute float kind;varying vec4 vWall;varying float vKind;varying float vUp;`;
const FRAGMENT = `#include <common>
uniform float detail;varying vec4 vWall;varying float vKind;varying float vUp;
vec3 C(float r,float g,float b){return pow(vec3(r,g,b),vec3(2.2));} // a colour as it looks on screen
// 1 inside a rectangle and 0 outside, with edges as soft as one pixel
float rect(vec2 p,vec2 h,vec2 w){vec2 d=1.-smoothstep(h-w,h+w,abs(p));return d.x*d.y;}
vec3 front(vec3 paint){
  float u=vWall.x,cw=vWall.y,fh=vWall.z,L=vWall.w,y=vUp;
  if(vKind<-.5)return paint;
  vec3 c=paint*mix(C(.86,.86,.91),vec3(1.),smoothstep(0.,9.,y)); // walls darken softly towards the ground
  if(vKind<.5||L<4.||detail<.5)return c;
  vec2 w=vec2(fwidth(u),fwidth(y))*.75+.004;
  float far=smoothstep(.5,1.7,max(w.x,w.y));
  float x=(fract(u/cw)-.5)*cw,v=(fract(y/fh)-.5)*fh;
  bool bands=vKind>1.5;
  float glass=bands?rect(vec2(0.,v),vec2(99.,fh*.24),w)*smoothstep(1.,1.+w.x+.05,min(u,L-u)):rect(vec2(x,v),vec2(cw*.24,fh*.23),w);
  vec3 pane=bands?C(.70,.79,.89):c*C(.88,.89,.93);
  return mix(mix(c,pane,glass*(bands?.85:.9)),mix(c,pane,bands?.38:.18),far);
}`;

/** @returns the mesh to point at, the building each of its faces belongs to, and what to add to the scene */
export function buildCity(list) {
  const data = { position: [], normal: [], color: [], wall: [], kind: [] }, owner = [];
  const tone = new T.Color();

  function corner(p, n, colour, wall, kind) {
    data.position.push(...p); data.normal.push(...n); data.color.push(colour.r, colour.g, colour.b); data.wall.push(...wall); data.kind.push(kind);
  }
  const four = (a, b, c, d, n, colour, kind = -1, walls = null) => {
    const w = walls ?? [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    [[a, 0], [b, 1], [c, 2], [a, 0], [c, 2], [d, 3]].forEach(([p, i]) => corner(p, n, colour, w[i], kind));
  };

  for (const [n, b] of list.entries()) {
    const size = areaOf(b.p), ring = size > 0 ? b.p : [...b.p].reverse(), H = b.h, kind = kindOf(b, Math.abs(size), n);
    const from = b.h >= 18 ? TALL : WALLS, paint = new T.Color(from[Math.floor(chance(n, 1, 3) * from.length)]);
    const roof = paint.clone().lerp(new T.Color('#fffdfb'), 0.55);
    const before = data.kind.length, count = ring.length;
    const sides = ring.map((a, i) => {
      const q = ring[(i + 1) % count], l = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1e-6;
      return { a, q, l, u: [(q[0] - a[0]) / l, (q[1] - a[1]) / l] };
    });
    // Walls that carry on nearly straight share one row of windows.
    const turns = (i) => { const [s, t] = [sides[(i + count - 1) % count].u, sides[i].u]; return Math.abs(s[0] * t[1] - s[1] * t[0]) > 0.17 || s[0] * t[0] + s[1] * t[1] < 0; };
    const first = Math.max(0, sides.findIndex((_, i) => turns(i)));
    for (let k = 0; k < count;) {
      const run = [sides[(first + k) % count]];
      while (k + run.length < count && !turns((first + k + run.length) % count)) run.push(sides[(first + k + run.length) % count]);
      const L = run.reduce((sum, s) => sum + s.l, 0);
      // How wide and tall the space for one window is, so that whole windows fit.
      const across = L / Math.max(1, Math.floor(L / 3.3)), up = H / Math.max(1, Math.floor(H / 3.4));
      let along = 0;
      for (const { a, q, l, u } of run) {
        const w = (d) => [along + d, across, up, L];
        four([a[0], 0, -a[1]], [q[0], 0, -q[1]], [q[0], H, -q[1]], [a[0], H, -a[1]], [u[1], 0, u[0]], paint, kind, [w(0), w(l), w(l), w(0)]);
        along += l;
      }
      k += run.length;
    }
    // A terrace sits a little below the top of its walls, so the true height stays the true height.
    const rim = H > 7 && Math.abs(size) > 90 ? PARAPET_M : 0;
    const top = new T.ShapeGeometry(new T.Shape(ring.map(([x, y]) => new T.Vector2(x, y)))).toNonIndexed().attributes.position;
    for (let i = 0; i < top.count; i++) corner([top.getX(i), H - rim, -top.getY(i)], [0, 1, 0], roof, [0, 0, 0, 0], -1);
    if (rim) {
      const inner = ring.map((p, i) => {
        const [s, t] = [sides[(i + count - 1) % count].u, sides[i].u], nx = -s[1] - t[1], ny = s[0] + t[0], m = nx * nx + ny * ny;
        const k = Math.min(0.3 * 2 / Math.max(m, 0.4), 0.6);
        return [p[0] + nx * k, p[1] + ny * k];
      });
      tone.copy(paint).multiplyScalar(1.03);
      sides.forEach(({ a, q, u }, i) => {
        const [c, d] = [inner[i], inner[(i + 1) % count]];
        four([a[0], H, -a[1]], [q[0], H, -q[1]], [d[0], H, -d[1]], [c[0], H, -c[1]], [0, 1, 0], tone);
        four([d[0], H - rim, -d[1]], [c[0], H - rim, -c[1]], [c[0], H, -c[1]], [d[0], H, -d[1]], [-u[1], 0, -u[0]], paint);
      });
    }
    for (let i = before; i < data.kind.length; i += 3) owner.push(n);
  }

  const g = new T.BufferGeometry();
  for (const [name, n] of [['position', 3], ['normal', 3], ['color', 3], ['wall', 4], ['kind', 1]]) g.setAttribute(name, new T.Float32BufferAttribute(data[name], n));
  const uniforms = { detail: { value: 1 } };
  const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', VERTEX).replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall=wall;vKind=kind;vUp=position.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', FRAGMENT)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb=front(diffuseColor.rgb);');
  };
  const mesh = new T.Mesh(g, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return { mesh, owner, uniforms };
}
