// Buildings at their mapped shape and height, dressed with invented fronts and roofs.
//
// Windows, doors, balconies and shop signs are painted by the graphics card from a few numbers per
// wall, so a hundred buildings cost no more to draw than plain blocks and stay sharp up close.
import * as T from './vendor/three.min.js';
import { chance, toLine, within } from './life.js';

// Plaster colours seen around Chennai, kept pale so the board and the red fall zone stand out.
const PLASTER = ['#f8f4ea', '#f5ead0', '#f3e0cd', '#efd9d4', '#dfead6', '#d3e4ec', '#e6e0ee', '#f7f1e2', '#eeece6', '#f4e4b4', '#f4f3ef', '#dcebe6', '#f9f3e3'];
const OFFICE = ['#e8e4da', '#dcdcd6', '#e6d9c8', '#d3d9dc', '#efe9df'];
const TERRACE = ['#e2ddd2', '#d3b6a2', '#dad6cb', '#cdccc6', '#e0d3c2', '#d9d9d4'];
const HOME = 0, SHOP = 1, BANDS = 2, GLASS = 3, HALL = 4;
const PARAPET_M = 0.9;

const areaOf = (p) => p.reduce((sum, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return sum + x * b - a * y; }, 0) / 2;

/** What a building most likely is, judged by its size and the road it stands on. Only for its looks. */
function kindOf(b, size, n, wide) {
  if (b.h >= 24) return chance(n, 7) < 0.5 ? GLASS : BANDS;
  if (size > 900 && b.h < 12) return HALL;
  if (b.h >= 14 && size > 350) return BANDS;
  return wide.some((r) => b.p.some(([x, y]) => toLine(x, y, r.p) < r.width / 2 + 14)) ? SHOP : HOME;
}

const VERTEX = `#include <common>
attribute vec4 wall;attribute float kind;varying vec4 vWall;varying float vKind;varying float vUp;`;
const FRAGMENT = `#include <common>
uniform float detail;uniform vec3 bare;varying vec4 vWall;varying float vKind;varying float vUp;
float rnd(vec3 p){p=fract(p*vec3(.1031,.1130,.0973));p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
// 1 inside a rectangle and 0 outside, with edges as soft as one pixel
float rect(vec2 p,vec2 h,vec2 w){vec2 d=1.-smoothstep(h-w,h+w,abs(p));return d.x*d.y;}
vec3 C(float r,float g,float b){return pow(vec3(r,g,b),vec3(2.2));} // colours as they look on screen
vec3 hue(float t){return t<.2?C(.72,.16,.15):t<.4?C(.10,.36,.52):t<.55?C(.86,.62,.14):t<.7?C(.16,.44,.30):t<.85?C(.93,.90,.82):C(.42,.24,.46);}
vec3 glassy(float up,float r){return mix(C(.20,.31,.39),C(.52,.69,.78),clamp(.25+up*.55+(r-.5)*.5,0.,1.));}
vec3 front(vec3 paint){
  float u=vWall.x,L=vWall.y,H=vWall.z,seed=floor(vWall.w*512.+.5)/512.,y=vUp; // rounded, or tiny drawing errors turn into speckles
  if(vKind<-.5||L<1.7)return paint;
  vec2 w=vec2(fwidth(u),fwidth(y))*.75+.004;
  float far=smoothstep(.35,1.5,max(w.x,w.y));
  float floors=max(1.,floor(H/3.25+.35)),fh=H/floors,row=floor(y/fh),v=y-(row+.5)*fh;
  bool ground=row<.5;
  float want=vKind<.5?3.1:vKind<1.5?2.9:vKind<2.5?3.6:vKind<3.5?1.9:6.;
  float cols=max(1.,floor(L/want+.2)),cw=L/cols,col=clamp(floor(u/cw),0.,cols-1.),x=u-(col+.5)*cw;
  float r=rnd(vec3(col+1.,row+3.,seed*91.)),r2=rnd(vec3(col+9.,row+1.,seed*57.));
  vec3 c=paint,mean=paint;
  c*=1.-.10*(1.-smoothstep(0.,2.5,y)); // a little dirt at the foot of the wall
  if(vKind>1.5&&vKind<2.5){ // offices: ribbons of glass between bands of wall
    float g=rect(vec2(x,v+.05),vec2(cw*.5+1.,fh*.27),w)*(1.-rect(vec2(mod(u,1.45)-.725,0.),vec2(.04,9.),w)*.8);
    g*=smoothstep(.5,.5+w.x+.1,min(u,L-u));
    c=mix(c,glassy(v/fh+.4,rnd(vec3(floor(u/1.45),row,seed*13.))),g);
    c=mix(c,c*.82,rect(vec2(0.,v-fh*.27-.06),vec2(99.,.06),w)*(1.-g));
    mean=mix(paint,C(.42,.55,.63),.42);
  }else if(vKind>2.5&&vKind<3.5){ // glass towers
    vec3 pane=glassy(y/H*.9-.1,r)*mix(.92,1.08,r2);
    float bar=1.-rect(vec2(x,v),vec2(cw*.5-.05,fh*.5-.07),w);
    c=mix(pane,paint*.86,bar);
    float edge=1.-smoothstep(.7,.7+w.x+.02,min(u,L-u));
    c=mix(c,paint,edge);
    mean=mix(glassy(y/H*.9-.1,.5),paint*.86,.12);
  }else if(vKind>3.5){ // halls and sheds: high windows over big doors
    float lines=.5+.5*cos(u*6.2832/.6);c*=1.-.05*lines*(1.-far);
    float hi=rect(vec2(x,y-H*.74),vec2(cw*.3,min(.7,H*.1)),w);
    c=mix(c,glassy(.5,r),hi);
    float door=step(.55,r)*rect(vec2(x,y-1.7),vec2(cw*.32,1.7),w);
    c=mix(c,C(.48,.54,.57)*(1.-.12*step(.5,fract(y*3.))*(1.-far)),door);
    mean=paint*.95;
  }else if(ground&&vKind>.5){ // shops: a sign over a shutter or a lit window
    float s=rnd(vec3(col,7.,seed*31.));
    float open=rect(vec2(x,y-fh*.36),vec2(cw*.5-.16,fh*.34),w);
    vec3 shut=C(.55,.60,.63)*(1.-.16*step(.5,fract(y*5.))*(1.-smoothstep(.04,.2,w.y)));
    vec3 lit=mix(C(.30,.27,.24),C(.93,.80,.55),smoothstep(0.,fh*.7,y)*.65+r*.15);
    c=mix(c,r<.38?shut:lit,open);
    float board=rect(vec2(x,y-fh*.85),vec2(cw*.5-.06,fh*.11),w);
    c=mix(c,hue(s),board);
    c=mix(c,C(.97,.95,.9),board*rect(vec2(x,y-fh*.85),vec2(cw*.28,fh*.028),w)*step(s,.7)*(1.-far));
    c=mix(c,c*.72,rect(vec2(0.,y-fh*.71),vec2(99.,.07),w)); // shadow under the sign
    mean=mix(paint,C(.55,.45,.38),.45);
  }else{ // homes, and the floors above shops
    bool balcony=!ground&&cw>2.5&&rnd(vec3(col,2.,seed*77.))<.3;
    if(ground&&abs(col-floor(cols*.5))<.5&&cols>1.){ // the front door
      float d=rect(vec2(x,y-1.1),vec2(.55,1.1),w);
      c=mix(c,C(.95,.93,.88),rect(vec2(x,y-1.12),vec2(.68,1.2),w));
      c=mix(c,hue(seed)*.55+C(.18,.11,.06),d);
    }else if(balcony){
      float hole=rect(vec2(x,v+.15),vec2(cw*.5-.22,fh*.5-.34),w);
      c=mix(c,mix(C(.40,.37,.35),C(.58,.54,.50),smoothstep(-.8,1.,-v)),hole);
      c=mix(c,C(.24,.30,.33),rect(vec2(x-.2,v+.05),vec2(.5,.95),w)*hole);
      float rail=rect(vec2(x,v+fh*.5-.62),vec2(cw*.5-.1,.46),w);
      c=mix(c,paint*.90,rail*(.35+.65*step(.5,fract(u*4.))));
      c=mix(c,vec3(.97),rect(vec2(x,v+fh*.5-1.1),vec2(cw*.5-.06,.05),w));
    }else if(r>.09){
      float half_=.5+.22*step(.5,seed),q=v+.12;
      float frame=rect(vec2(x,q),vec2(half_+.12,.74),w),pane=rect(vec2(x,q),vec2(half_,.62),w);
      c=mix(c,mix(C(.97,.96,.93),paint,.2),frame);
      vec3 g=glassy(q*.5+.45,r);
      g=mix(g,C(.86,.80,.70),step(.72,r2)*step(0.,x)*.8); // a curtain
      c=mix(c,g,pane);
      c=mix(c,vec3(.95),pane*rect(vec2(x,q),vec2(.035,.62),w)*.9);
      c=mix(c,paint*1.04,rect(vec2(x,q+.86),vec2(half_+.3,.07),w)); // sunshade
      c=mix(c,c*.74,rect(vec2(x,q+.70),vec2(half_+.22,.10),w));
      c=mix(c,C(.88,.89,.88),step(.84,r)*rect(vec2(x,q-1.0),vec2(.4,.26),w)); // air conditioner
    }
    mean=mix(paint,C(.45,.50,.52),.20);
  }
  if(!ground&&vKind<1.5)c=mix(c,c*.87,rect(vec2(0.,v+fh*.5),vec2(99.,.07),w)); // floor line
  if(y>H-${PARAPET_M.toFixed(1)}&&H>4.5)c=mean=paint*.985;
  return mix(c,mean,far);
}`;

/** @returns the mesh to point at, the building each of its faces belongs to, and what to add to the scene */
export function buildCity(list, roads) {
  const wide = roads.filter((r) => !r.tunnel && !r.bridge && r.width >= 7);
  const data = { position: [], normal: [], color: [], wall: [], kind: [] }, owner = [], lines = [];
  const tanks = [], rooms = [], panels = [], boxes = [];
  const tone = new T.Color();

  function corner(p, n, colour, wall, kind) {
    data.position.push(...p); data.normal.push(...n); data.color.push(colour.r, colour.g, colour.b); data.wall.push(...wall); data.kind.push(kind);
  }
  const four = (a, b, c, d, n, colour, kind = -1, walls = null) => {
    const w = walls ?? [0, 0, 0, 0].map(() => [0, 0, 0, 0]);
    [[a, 0], [b, 1], [c, 2], [a, 0], [c, 2], [d, 3]].forEach(([p, i]) => corner(p, n, colour, w[i], kind));
  };

  for (const [n, b] of list.entries()) {
    const size = areaOf(b.p), ring = size > 0 ? b.p : [...b.p].reverse(), H = b.h, kind = kindOf(b, Math.abs(size), n, wide);
    const pick = (from, k) => from[Math.floor(chance(n, k, 3) * from.length)];
    const paint = new T.Color(pick(kind === HOME || kind === SHOP ? PLASTER : OFFICE, 1)), roof = new T.Color(pick(TERRACE, 2));
    const seed = chance(n, 5, 1), before = data.kind.length, count = ring.length;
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
      let along = 0;
      for (const { a, q, l, u } of run) {
        const w = (d) => [along + d, L, H, seed];
        four([a[0], 0, -a[1]], [q[0], 0, -q[1]], [q[0], H, -q[1]], [a[0], H, -a[1]], [u[1], 0, u[0]], paint, kind, [w(0), w(l), w(l), w(0)]);
        along += l;
        lines.push(a[0], H, -a[1], q[0], H, -q[1]);
      }
      lines.push(run[0].a[0], 0, -run[0].a[1], run[0].a[0], H, -run[0].a[1]);
      k += run.length;
    }
    // A terrace sits a little below the top of its walls, so the true height stays the true height.
    const rim = H > 4.5 && Math.abs(size) > 25 ? PARAPET_M : 0;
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

    /* What stands on the roof */
    const loop = [...ring, ring[0]], [xs, ys] = [ring.map((q) => q[0]), ring.map((q) => q[1])];
    const way = -Math.atan2(...[...sides].sort((s, t) => t.l - s.l)[0].u.slice().reverse());
    const used = [];
    const spot = (k, room) => {
      for (let i = 0; i < 14; i++) {
        const x = Math.min(...xs) + chance(n, k, i) * (Math.max(...xs) - Math.min(...xs)), y = Math.min(...ys) + chance(n, i, k + 40) * (Math.max(...ys) - Math.min(...ys));
        if (within(x, y, ring) && toLine(x, y, loop) > room && used.every(([a, c, r]) => Math.hypot(a - x, c - y) > r + room)) { used.push([x, y, room]); return [x, H - rim, -y]; }
      }
      return null;
    };
    const area = Math.abs(size);
    if (rim && kind !== HALL) {
      let s = area > 90 && chance(n, 11) < 0.8 && spot(1, 2.6);
      if (s) rooms.push({ at: s, way, colour: paint.clone().multiplyScalar(0.99) });
      for (let i = 0; i < (area > 400 ? 3 : 1 + (chance(n, 12) < 0.4)); i++) if ((s = spot(2 + i, 1.1))) tanks.push({ at: s, size: 0.8 + chance(n, i, 9) * 0.45, colour: new T.Color(chance(n, i, 4) < 0.72 ? '#2f3236' : chance(n, i, 6) < 0.5 ? '#3f78a6' : '#e9e7e0') });
      if (area > 110 && chance(n, 13) < 0.3 && (s = spot(7, 2.2))) for (let i = -1; i < 2; i++) panels.push({ at: [s[0] + Math.cos(way) * i * 1.15, s[1], s[2] - Math.sin(way) * i * 1.15], way });
    }
    if (kind >= BANDS && area > 300) for (let i = 0; i < 4; i++) { const s = spot(20 + i, 1.4); if (s) boxes.push({ at: s, way }); }
  }

  const g = new T.BufferGeometry();
  for (const [name, n] of [['position', 3], ['normal', 3], ['color', 3], ['wall', 4], ['kind', 1]]) g.setAttribute(name, new T.Float32BufferAttribute(data[name], n));
  const uniforms = { detail: { value: 1 }, bare: { value: new T.Color('#f3eee5') } };
  const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', VERTEX).replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall=wall;vKind=kind;vUp=position.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', FRAGMENT)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb=detail>.5?front(diffuseColor.rgb):bare;');
  };
  const mesh = new T.Mesh(g, material);
  mesh.castShadow = mesh.receiveShadow = true;
  const outline = new T.LineSegments(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(lines, 3)),
    new T.LineBasicMaterial({ color: '#8f8473', transparent: true, opacity: 0.4 }));

  const extras = new T.Group(), hold = new T.Object3D();
  function many(geometry, items, place, colour) {
    if (!items.length) return;
    const m = new T.InstancedMesh(geometry, new T.MeshLambertMaterial({ color: colour ?? '#fff' }), items.length);
    items.forEach((item, i) => {
      hold.position.set(...item.at); hold.rotation.set(0, item.way ?? 0, 0); hold.scale.setScalar(1);
      place?.(hold, item);
      hold.updateMatrix(); m.setMatrixAt(i, hold.matrix);
      if (item.colour) m.setColorAt(i, item.colour);
    });
    m.castShadow = m.receiveShadow = true;
    extras.add(m);
  }
  // Round water tanks on short stands, a common sight on Chennai terraces.
  const tank = T.mergeGeometries([new T.CylinderGeometry(1, 1, 1.5, 18).translate(0, 1.25, 0), new T.CylinderGeometry(0.42, 1, 0.34, 18).translate(0, 2.17, 0),
    new T.CylinderGeometry(0.42, 0.42, 0.12, 12).translate(0, 2.4, 0), new T.BoxGeometry(1.7, 0.5, 1.7).translate(0, 0.25, 0)]);
  many(tank, tanks, (h, t) => h.scale.setScalar(t.size));
  many(T.mergeGeometries([new T.BoxGeometry(3.4, 2.4, 2.8).translate(0, 1.2, 0), new T.BoxGeometry(3.9, 0.18, 3.3).translate(0, 2.45, 0)]), rooms);
  many(new T.BoxGeometry(0.95, 2, 0.06), rooms.map((r) => ({ ...r, colour: new T.Color('#7a5d46') })), (h) => h.translateY(1).translateZ(1.42));
  many(new T.BoxGeometry(1.08, 0.06, 2).rotateX(0.32).translate(0, 0.75, 0), panels, null, '#27415f');
  many(T.mergeGeometries([new T.BoxGeometry(1.6, 1.1, 1).translate(0, 0.65, 0), new T.CylinderGeometry(0.4, 0.4, 0.1, 14).translate(0, 1.24, 0)]), boxes, null, '#c9ccc9');
  return { mesh, owner, outline, extras, uniforms };
}
