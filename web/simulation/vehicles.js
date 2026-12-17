import * as T from './vendor/three.min.js';
import { position } from './traffic.js';

const tones = ['#efeee6', '#8aadb8', '#435566', '#ae392e', '#e7b43f', '#346f68'];
const glass = '#274255', tyre = '#272729', chrome = '#ccccc5', light = '#fff5b7';

// Bake the separate parts into one vertex coloured mesh per vehicle style.
function model(bus, paint) {
  const points = [], colours = [];
  function part(geometry, colour, x, y, z) {
    const rgb = new T.Color(colour);
    const v = geometry.attributes.position, indices = geometry.index.array;
    for (const i of indices) {
      points.push(x + v.getX(i), y + v.getY(i), z + v.getZ(i));
      colours.push(rgb.r, rgb.g, rgb.b);
    }
    geometry.dispose();
  }
  const box = (l, h, w, c, x, y, z) => part(new T.BoxGeometry(l, h, w), c, x, y, z);
  const [end, side, radius] = bus ? [5.25, 1.25, 0.49] : [2.1, 0.9, 0.33];
  if (bus) {
    box(10.5, 2.6, 2.5, paint, 0, 1.72, 0);
    box(10.46, 0.14, 2.48, '#fff5d5', 0, 3.03, 0);
    box(0.08, 1.24, 2.3, glass, 5.24, 2.04, 0);
    box(0.08, 1, 2, glass, -5.24, 2.08, 0);
    box(0.08, 0.15, 1.4, '#fbb93f', 5.25, 2.81, 0);
    for (const s of [-1, 1]) {
      box(10.44, 0.26, 0.04, '#ffda92', 0, 1.28, s * side);
      for (let i = -4; i <= 4; i++) box(1, 1.1, 0.06, glass, i * 1.14, 2.1, s * side);
    }
    for (const x of [-2.8, 3.9]) {
      box(1, 2.3, 0.08, tyre, x, 1.55, -1.26);
      for (const a of [-0.22, 0.22]) box(0.36, 1.6, 0.1, glass, x + a, 1.78, -1.27);
    }
  } else {
    box(4.2, 0.64, 1.78, paint, 0, 0.69, 0);
    const cabin = new T.BoxGeometry(2.98, 0.54, 1.66), v = cabin.attributes.position;
    for (let i = 0; i < v.count; i++) if (v.getY(i) > 0) {
      v.setX(i, v.getX(i) * 0.63 - 0.1); v.setZ(i, v.getZ(i) * 0.87);
    }
    part(cabin, glass, -0.18, 1.25, 0);
    box(1.96, 0.1, 1.5, paint, -0.28, 1.5, 0);
    for (const s of [-1, 1]) {
      box(0.1, 0.52, 0.13, paint, -0.22, 1.24, s * 0.78);
      box(0.24, 0.13, 0.22, paint, 0.93, 1.08, s * 0.91);
      for (const x of [-1.1, 0.06]) box(0.24, 0.05, 0.04, chrome, x, 0.9, s * side);
    }
  }
  for (const s of [-1, 1]) {
    box(0.09, 0.15, side * 1.94, tyre, s * end, 0.51, 0);
    box(0.1, 0.14, 0.44, '#f5e8ac', s * end, 0.69, 0);
    for (const d of [-1, 1]) {
      box(0.09, 0.18, 0.4, d === 1 ? light : '#cc2316', d * end, 0.84, s * (side - 0.27));
      const axle = d * (bus ? 3.34 : 1.32);
      const wheel = (r, w) => new T.CylinderGeometry(r, r, w, 14).rotateX(Math.PI / 2);
      part(wheel(radius, 0.26), tyre, axle, radius, s * (side - 0.06));
      part(wheel(radius * 0.54, 0.05), chrome, axle, radius, s * (side + 0.08));
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  g.computeVertexNormals();
  return g;
}

export function fleet(scene, vehicles, reach) {
  const material = new T.MeshLambertMaterial({ vertexColors: true });
  const models = new Map();
  const meshes = vehicles.map(v => {
    const bus = v.kind === 'bus', colour = bus ? '#268264' : tones[v.id % tones.length];
    if (!models.has(colour)) models.set(colour, model(bus, colour));
    const mesh = new T.Mesh(models.get(colour), material);
    scene.add(mesh);
    return mesh;
  });
  return (time, hit) => vehicles.forEach((v, i) => {
    const { x, y, dx, dy } = position(v, time), mesh = meshes[i];
    mesh.position.set(x, 0.2, -y);
    mesh.rotation.y = Math.atan2(dy, dx);
    mesh.visible = Math.hypot(x, y) < reach + 4;
    mesh.material = hit === v.id ? damaged : material;
  });
}

const damaged = new T.MeshLambertMaterial({ vertexColors: true, emissive: '#91240f' });
