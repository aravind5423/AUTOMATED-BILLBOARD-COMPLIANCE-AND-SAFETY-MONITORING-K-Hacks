// Trees, palms, bushes and street lamps. Plants lean and shake with the wind that is blowing.
import * as T from './vendor/three.min.js';
import { chance } from './life.js';

/** Join coloured parts into one shape. Each part is [geometry, colour at its foot, colour at its top]. */
function together(parts) {
  const ready = parts.map(([g, low, high = low]) => {
    const solid = g.index ? g.toNonIndexed() : g, p = solid.attributes.position, tint = new Float32Array(p.count * 3);
    solid.deleteAttribute('uv');
    solid.computeBoundingBox();
    const { min, max } = solid.boundingBox, [a, b, c] = [new T.Color(low), new T.Color(high), new T.Color()];
    for (let i = 0; i < p.count; i++) { c.lerpColors(a, b, (p.getY(i) - min.y) / (max.y - min.y || 1)); tint.set([c.r, c.g, c.b], i * 3); }
    solid.setAttribute('color', new T.BufferAttribute(tint, 3));
    return solid;
  });
  return T.mergeGeometries(ready);
}
/** A lump of leaves: a ball pushed in and out, with soft shading. */
function clump(radius, x, y, z, seed, flat = 0.82) {
  const g = new T.IcosahedronGeometry(radius, radius > 1 ? 3 : 2), p = g.attributes.position, v = new T.Vector3(), n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const leaf = Math.sin(v.x * 23 + seed) * Math.sin(v.y * 21 + seed * 2) * Math.sin(v.z * 22 + seed * 3);
    const bump = 1 + 0.06 * Math.sin(v.x * 5 + seed) * Math.sin(v.y * 4 + seed * 2) + 0.06 * Math.sin(v.z * 6 + seed * 3 + v.x * 3) + 0.10 * leaf;
    // Leaves catch the light unevenly, so the shading is broken up more than the outline is.
    n.setXYZ(i, v.x + leaf * 0.5, v.y + leaf * 0.7, v.z - leaf * 0.5);
    p.setXYZ(i, v.x * radius * bump, v.y * radius * bump * flat, v.z * radius * bump);
  }
  return g.translate(x, y, z);
}
const broad = (seed) => together([
  [new T.CylinderGeometry(0.17, 0.32, 3.4, 8).translate(0, 1.7, 0), '#6d5540', '#80664c'],
  [new T.CylinderGeometry(0.09, 0.14, 1.8, 6).rotateZ(0.7).translate(-0.7, 3.5, 0.1), '#80664c'],
  ...[[2.1, 0, 5.5, 0], [1.55, 1.5, 4.7, 0.5], [1.5, -1.45, 4.8, -0.35], [1.45, 0.2, 4.6, -1.5], [1.4, -0.35, 4.7, 1.5], [1.3, 0.75, 6.3, -0.4]]
    .map(([r, x, y, z], i) => [clump(r, x * (0.9 + 0.2 * Math.sin(seed + i)), y + 0.25 * Math.sin(seed * 3 + i), z, seed + i), '#3f7338', '#85b553']),
]);
function palm() {
  const parts = [], lean = (y) => 0.012 * y * y;
  for (let i = 0; i < 7; i++) parts.push([new T.CylinderGeometry(0.15 - i * 0.006, 0.17 - i * 0.006, 1.12, 7).translate(lean(i + 0.5), i * 1.1 + 0.55, 0), '#8d7a62', '#a39076']);
  const top = 7.75, cx = lean(7.2);
  for (let k = 0; k < 13; k++) {
    const turn = k * 2.399, upper = k % 2, spots = [], index = [], n = 7, long = upper ? 2.7 : 3.1;
    for (let i = 0; i <= n; i++) {
      const s = i / n, out = long * s * (1 - 0.22 * s), up = (upper ? 1.2 : 0.55) * Math.sin(s * 2.2) - (upper ? 1.7 : 2.5) * s * s, half = 0.46 * Math.sin(Math.PI * Math.min(1, 0.12 + s * 0.9));
      // Two halves that hang from the rib, like a roof.
      for (const [side, drop] of [[-1, 0.26], [0, 0], [1, 0.26]]) spots.push(out, up - drop * (half / 0.46), side * half);
      if (i) for (const q of [0, 1]) { const a = (i - 1) * 3 + q; index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
    }
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(spots, 3));
    g.setIndex(index); g.computeVertexNormals();
    parts.push([g.rotateY(turn).translate(cx, top, 0), '#557f34', '#9dbf57']);
  }
  for (const a of [0, 2.1, 4.2]) parts.push([new T.IcosahedronGeometry(0.17, 1).translate(cx + Math.cos(a) * 0.25, top - 0.25, Math.sin(a) * 0.25), '#b58a3c']);
  return together(parts);
}
const bush = () => together([[clump(0.75, 0, 0.5, 0, 2), '#4f8240', '#8cba58'], [clump(0.55, 0.7, 0.35, 0.2, 5), '#4f8240', '#93c05e'], [clump(0.5, -0.5, 0.3, 0.5, 7), '#4a7a3c', '#86b553']]);
const bloom = () => together([0, 1, 2, 3, 4, 5, 6].map((i) => [new T.IcosahedronGeometry(0.1, 0).translate(Math.cos(i * 2.4) * (0.25 + i * 0.07), 1.02 - i * 0.05, Math.sin(i * 2.4) * (0.25 + i * 0.07)), '#ffffff']));
const lamp = () => together([
  [new T.CylinderGeometry(0.06, 0.1, 7, 8).translate(0, 3.5, 0), '#6f747a'], [new T.CylinderGeometry(0.17, 0.2, 0.5, 8).translate(0, 0.25, 0), '#5c6066'],
  [new T.BoxGeometry(1.7, 0.07, 0.07).translate(0.8, 7, 0), '#6f747a'], [new T.BoxGeometry(0.65, 0.1, 0.24).translate(1.7, 6.97, 0), '#e8e6da'],
]);

/** @param plan what life() worked out @param mapped trees from the map, always shown */
export function plant(plan, mapped) {
  const group = new T.Group(), known = new T.Group();
  const blowing = { time: { value: 0 }, push: { value: new T.Vector2() } };
  const leafy = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  leafy.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, blowing);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float time;uniform vec2 push;')
      .replace('#include <project_vertex>', `vec4 mvPosition=instanceMatrix*vec4(transformed,1.);
        float up=max(0.,mvPosition.y)*.12,wave=instanceMatrix[3].x*.31+instanceMatrix[3].z*.23,force=length(push);
        float gust=.62+.38*sin(time*1.7+wave)+.16*sin(time*4.3+wave*2.);
        mvPosition.xz+=push*up*up*gust*1.5;
        mvPosition.y-=dot(push,push)*up*up*gust*.35;
        mvPosition.xyz+=(.015+force*.07)*up*vec3(sin(time*7.+position.y*5.+position.x*3.),sin(time*6.+position.z*4.)*.6,cos(time*8.+position.z*5.+wave));
        mvPosition=modelViewMatrix*mvPosition;gl_Position=projectionMatrix*mvPosition;`);
  };
  const hold = new T.Object3D(), tint = new T.Color();
  function many(shape, items, scale, into, material = leafy, colour = null) {
    if (!items.length) return;
    const m = new T.InstancedMesh(shape, material, items.length);
    items.forEach((t, i) => {
      hold.position.set(t.x, 0, -t.y); hold.rotation.set(0, t.way ?? chance(t.x, t.y) * 6.28, 0); hold.scale.setScalar(scale(t.size ?? 0));
      hold.updateMatrix(); m.setMatrixAt(i, hold.matrix);
      const k = chance(t.y, t.x, 2);
      m.setColorAt(i, colour ? colour(k) : tint.setRGB(0.78 + k * 0.34, 0.86 + k * 0.18, 0.74 + chance(t.x, 4) * 0.34));
    });
    m.castShadow = true; m.receiveShadow = material !== leafy;
    m.frustumCulled = false;
    into.add(m);
  }
  const trees = plan.trees.filter((t) => !t.palm);
  const [one, two] = [broad(1), broad(4.2)];
  many(one, trees.filter((_, i) => i % 2), (s) => 0.72 + s * 0.6, group);
  many(two, trees.filter((_, i) => !(i % 2)), (s) => 0.72 + s * 0.6, group);
  many(palm(), plan.trees.filter((t) => t.palm), (s) => 0.85 + s * 0.45, group);
  many(one, mapped.map(([x, y]) => ({ x, y, size: chance(x, y, 8) })), (s) => 0.85 + s * 0.5, known);
  many(bush(), plan.bushes, (s) => 0.6 + s * 0.6, group);
  const flowers = ['#e4607d', '#f2c341', '#f7f2ea', '#c77dd1'];
  many(bloom(), plan.bushes.filter((_, i) => i % 3 === 0), (s) => 0.6 + s * 0.6, group, leafy, (k) => tint.set(flowers[Math.floor(k * 3.99)]));
  many(lamp(), plan.lamps, () => 1, group, new T.MeshLambertMaterial({ vertexColors: true }), () => tint.set('#fff'));
  return {
    group, known,
    /** kmh of wind and the way it blows towards, as east and north. */
    blow(time, kmh, [east, north]) {
      blowing.time.value = time % 1000;
      const force = Math.min(1.15, (kmh / 110) ** 1.5);
      blowing.push.value.set(east * force, -north * force);
    },
  };
}
