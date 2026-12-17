// Simple rounded trees that lean and shake with the wind that is blowing.
import * as T from './vendor/three.min.js';
import { chance } from './life.js';

/** Join coloured parts into one shape. Each part is [geometry, colour at its foot, colour at its top]. */
function together(parts) {
  return T.mergeGeometries(parts.map(([g, low, high = low]) => {
    const solid = g.index ? g.toNonIndexed() : g, p = solid.attributes.position, tint = new Float32Array(p.count * 3);
    solid.deleteAttribute('uv');
    solid.computeBoundingBox();
    const { min, max } = solid.boundingBox, [a, b, c] = [new T.Color(low), new T.Color(high), new T.Color()];
    for (let i = 0; i < p.count; i++) { c.lerpColors(a, b, (p.getY(i) - min.y) / (max.y - min.y || 1)); tint.set([c.r, c.g, c.b], i * 3); }
    solid.setAttribute('color', new T.BufferAttribute(tint, 3));
    return solid;
  }));
}
/** A smooth, slightly uneven ball of leaves. */
function clump(radius, x, y, z, tall, seed) {
  const g = new T.IcosahedronGeometry(radius, 3), p = g.attributes.position, n = g.attributes.normal, v = new T.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const bump = 1 + 0.07 * Math.sin(v.x * 4 + seed) * Math.sin(v.y * 4 + seed * 2) + 0.05 * Math.sin(v.z * 5 + seed * 3);
    n.setXYZ(i, v.x, v.y, v.z);
    p.setXYZ(i, v.x * radius * bump, v.y * radius * bump * tall, v.z * radius * bump);
  }
  return g.translate(x, y, z);
}
const TRUNK = '#a58f7c', LOW = '#68ad47', HIGH = '#b3e374';
const round = () => together([[new T.CylinderGeometry(0.16, 0.24, 2.2, 7).translate(0, 1.1, 0), TRUNK],
  [clump(1.75, 0, 3.6, 0, 0.98, 1), LOW, HIGH], [clump(1.15, 0.95, 2.95, 0.45, 0.9, 4), LOW, HIGH], [clump(1.05, -0.95, 3.05, -0.35, 0.9, 7), LOW, HIGH]]);
const oval = () => together([[new T.CylinderGeometry(0.15, 0.22, 2, 7).translate(0, 1, 0), TRUNK],
  [clump(1.5, 0, 4.1, 0, 1.55, 2), LOW, HIGH], [clump(0.95, 0.7, 3.1, -0.4, 1.1, 5), LOW, HIGH]]);

/** @param plan invented trees from life() @param mapped trees from the map, always shown */
export function plant(plan, mapped) {
  const group = new T.Group(), known = new T.Group();
  const blowing = { time: { value: 0 }, push: { value: new T.Vector2() } };
  const leafy = new T.MeshLambertMaterial({ vertexColors: true });
  leafy.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, blowing);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float time;uniform vec2 push;')
      .replace('#include <project_vertex>', `vec4 mvPosition=instanceMatrix*vec4(transformed,1.);
        float up=max(0.,mvPosition.y)*.16,wave=instanceMatrix[3].x*.31+instanceMatrix[3].z*.23,force=length(push);
        float gust=.62+.38*sin(time*1.7+wave)+.16*sin(time*4.3+wave*2.);
        mvPosition.xz+=push*up*up*gust*1.2;
        mvPosition.y-=dot(push,push)*up*up*gust*.3;
        mvPosition.xyz+=(.012+force*.05)*up*vec3(sin(time*7.+position.y*3.+position.x*2.),sin(time*6.+position.z*3.)*.6,cos(time*8.+position.z*3.+wave));
        mvPosition=modelViewMatrix*mvPosition;gl_Position=projectionMatrix*mvPosition;`);
  };
  const hold = new T.Object3D(), tint = new T.Color(), shapes = [round(), oval()];
  function many(items, into) {
    shapes.forEach((shape, kind) => {
      const mine = items.filter(({ x, y }) => (chance(x, y, 3) < 0.4 ? 1 : 0) === kind);
      if (!mine.length) return;
      const m = new T.InstancedMesh(shape, leafy, mine.length);
      mine.forEach(({ x, y, size }, i) => {
        const s = 0.75 + size * 0.6, deep = chance(y, x, 2) < 0.3 ? 0.74 : 0.94 + chance(x, y, 5) * 0.1; // some are a darker green
        hold.position.set(x, 0, -y); hold.rotation.set(0, chance(x, y) * 6.28, 0); hold.scale.setScalar(s);
        hold.updateMatrix(); m.setMatrixAt(i, hold.matrix);
        m.setColorAt(i, tint.setRGB(deep * (deep < 0.8 ? 0.82 : 1), deep, deep * (deep < 0.8 ? 1.15 : 1)));
      });
      m.castShadow = true;
      m.frustumCulled = false;
      into.add(m);
    });
  }
  many(plan, group);
  many(mapped.map(([x, y]) => ({ x, y, size: chance(x, y, 8) })), known);
  return {
    group, known,
    /** kmh of wind and the way it blows towards, as east and north. */
    blow(time, kmh, [east, north]) {
      blowing.time.value = time % 1000;
      const force = Math.min(1.1, (kmh / 115) ** 1.5);
      blowing.push.value.set(east * force, -north * force);
    },
  };
}
