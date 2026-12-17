import * as T from './vendor/three.min.js';
import { heading } from './physics.js';

// Each particle keeps the same origin and velocity when the user seeks backwards.
const unit = n => (Math.sin(n * 187.21 + 1) * 45212.3 % 1 + 1) % 1;
const wrap = (d, span) => ((d % span) + span) % span;

export function effects(scene) {
  const drops = new Float32Array(2200 * 6), lines = new T.BufferGeometry();
  lines.setAttribute('position', new T.BufferAttribute(drops, 3));
  const rain = new T.LineSegments(lines, new T.LineBasicMaterial({ color: '#5181a1', transparent: true, opacity: 0.54, depthWrite: false }));
  rain.frustumCulled = false;
  const cloud = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1),
    new T.MeshBasicMaterial({ transparent: true, depthWrite: false }), 54);
  const bits = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial(), 90);
  const piece = new T.Object3D();
  for (let i = 0; i < bits.count; i++) {
    bits.setColorAt(i, new T.Color(['#a29079', '#564c42', '#f49d5d', '#39393a'][i % 4]));
  }
  for (const mesh of [cloud, bits]) mesh.frustumCulled = false;
  const pulse = new T.Mesh(new T.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: '#ee6427', transparent: true, depthWrite: false, side: T.DoubleSide }));
  scene.add(cloud, bits, rain, pulse);

  function shower(time, amount, speed, from) {
    const count = Math.round(Math.min(2200, 270 * Math.sqrt(amount)));
    rain.visible = count > 0;
    if (!rain.visible) return;
    const [x, y] = heading(from), drift = Math.min(20, speed / 6);
    lines.setDrawRange(0, count * 2);
    for (let i = 0; i < count; i++) {
      const k = i * 6;
      drops[k] = wrap(unit(k) * 70 - time * drift * x, 70) - 35;
      drops[k + 1] = wrap(unit(k + 1) * 28 - time * 12, 28);
      drops[k + 2] = wrap(unit(k + 2) * 70 + time * drift * y, 70) - 35;
      drops[k + 3] = drops[k] - 0.05 * drift * x;
      drops[k + 4] = drops[k + 1] - 0.6;
      drops[k + 5] = drops[k + 2] + 0.05 * drift * y;
    }
    lines.attributes.position.needsUpdate = true;
  }

  function burst(hit, age, width, towards, wet) {
    pulse.visible = Boolean(hit) && age >= 0 && age < 0.85;
    bits.visible = cloud.visible = Boolean(hit) && age >= 0 && age < 2.3;
    if (!bits.visible) return;
    const [x, y] = heading(towards), scale = Math.min(1.6, 0.55 + Math.sqrt(hit.energy) / 25);
    const spread = hit.type === 'ground' ? width : 1.2;
    pulse.position.set(hit.x, hit.z + 0.55, -hit.y);
    pulse.scale.setScalar(0.5 + age * 6 * scale);
    pulse.material.opacity = Math.max(0, 1 - age / 0.85);
    cloud.material.color.set(wet ? '#d0e8f2' : '#d3b998');
    cloud.material.opacity = (hit.type === 'ground' ? 0.36 : 0.1) * (1 - age / 2.3) ** 2;
    for (const mesh of [cloud, bits]) {
      const dust = mesh === cloud;
      for (let i = 0; i < mesh.count; i++) {
        const k = i * 5, side = (unit(k) - 0.5) * spread;
        const a = unit(k + 1) * 2 * Math.PI;
        const travel = (0.4 + unit(k + 2)) * scale * (dust ? age * 1.8 : Math.min(age, 1.15) * 3.5);
        const up = (0.9 + unit(k + 3)) * (dust ? 0.95 : 3.4);
        const height = hit.z + 0.48 + age * up - (dust ? 0 : 4.905 * age ** 2);
        piece.position.set(hit.x - y * side + Math.cos(a) * travel, Math.max(0.26, height),
          -hit.y - x * side + Math.sin(a) * travel);
        piece.rotation.set(a + 4 * age, a, 8 * age);
        const r = (0.55 + unit(k + 4)) * scale;
        if (dust) piece.scale.setScalar(r * (0.25 + Math.sqrt(age)) * (hit.type === 'vehicle' ? 0.6 : 1));
        else piece.scale.set(0.19, 0.085, 0.14).multiplyScalar(r * Math.min(1, (2.3 - age) * 2));
        piece.updateMatrix();
        mesh.setMatrixAt(i, piece.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { shower, burst };
}
