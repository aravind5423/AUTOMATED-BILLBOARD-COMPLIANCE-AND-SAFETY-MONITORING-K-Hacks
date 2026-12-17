// Tap five points on a photo to measure a board. Used by the citizen and technician apps.
//
// Fingers cover what they touch, so a magnifier shows the exact spot away from the finger, and
// the point lands only on release. Points can be dragged, undone, or nudged with arrow keys.

export const STEPS = [
  { key: 'top_left', label: 'Tap the top left corner' },
  { key: 'top_right', label: 'Tap the top right corner' },
  { key: 'bottom_right', label: 'Tap the bottom right corner' },
  { key: 'bottom_left', label: 'Tap the bottom left corner' },
  { key: 'foot', label: 'Tap where the pole meets the ground' },
];
const NEAR = 30; // how close, in screen pixels, a touch must be to pick up a point
const LENS = 132;
const ZOOM = 3;

/**
 * @param {HTMLElement} host  Empty element to fill.
 * @param {{id: string, width: number, height: number, url: string}} photo
 * @param {{points?: object, cornersOnly?: boolean, onChange?: (points: object, next: object|null) => void}} options
 *   next is the step still to do, or null when all five are placed.
 */
export function createTapper(host, photo, { points: saved = {}, cornersOnly = false, onChange = () => {} } = {}) {
  const steps = cornersOnly ? STEPS.slice(0, 4) : STEPS;
  const points = { ...saved };
  host.classList.add('tapper');
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Photo of the board. Press Enter to place a point, arrow keys to move it.');
  host.replaceChildren(canvas);
  const pen = canvas.getContext('2d');
  const image = new Image();
  let scale = 1, held = null, active = null, finger = null;
  let swiped = null, box = null; // swiped is who to tell about a swipe, while we wait for one

  const next = () => steps.find((s) => !points[s.key]) ?? null;
  const changed = () => { draw(); onChange({ ...points }, next()); };

  function fit() {
    // Leave room for the instruction above and the button below on a small phone.
    const width = host.clientWidth;
    if (!width) return;
    const tallest = Math.max(240, window.innerHeight * 0.56);
    const height = Math.min(tallest, width * photo.height / photo.width);
    scale = height / photo.height;
    const sharp = Math.min(window.devicePixelRatio || 1, 2);
    const drawn = photo.width * scale;
    canvas.style.width = `${drawn}px`;
    canvas.style.margin = '0 auto';
    canvas.width = Math.round(drawn * sharp);
    canvas.height = Math.round(height * sharp);
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    draw();
  }

  function line(path, close) {
    pen.beginPath();
    path.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](x * scale, y * scale));
    if (close) pen.closePath();
    // Dark under light, so the line shows on any photo.
    pen.lineWidth = 5; pen.strokeStyle = '#211a14'; pen.stroke();
    pen.lineWidth = 2.5; pen.strokeStyle = '#fff'; pen.stroke();
  }

  function draw() {
    const w = photo.width * scale, h = photo.height * scale;
    pen.clearRect(0, 0, w, h);
    if (image.complete && image.naturalWidth) pen.drawImage(image, 0, 0, w, h);
    const corners = STEPS.slice(0, 4).map((s) => points[s.key]).filter(Boolean);
    if (corners.length > 1) line(corners, corners.length === 4);
    if (points.foot && corners.length === 4) {
      const [, , br, bl] = corners;
      line([[(br[0] + bl[0]) / 2, (br[1] + bl[1]) / 2], points.foot]);
    }
    for (const { key } of steps) {
      if (!points[key]) continue;
      const [x, y] = points[key].map((v) => v * scale);
      pen.beginPath(); pen.arc(x, y, key === active ? 11 : 9, 0, 7);
      pen.fillStyle = '#f76b2d'; pen.fill();
      pen.lineWidth = 3; pen.strokeStyle = '#fff'; pen.stroke();
      pen.lineWidth = 1; pen.strokeStyle = '#211a14'; pen.stroke();
    }
    if (box) line([[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]], true);
    if (held && finger) lens(...points[held]);
  }

  /** The magnifier, in whichever top corner the finger is not. */
  function lens(x, y) {
    const w = photo.width * scale;
    const cx = finger[0] > w / 2 ? LENS / 2 + 10 : w - LENS / 2 - 10, cy = LENS / 2 + 10;
    const shown = LENS / (scale * ZOOM);
    pen.save();
    pen.beginPath(); pen.arc(cx, cy, LENS / 2, 0, 7); pen.clip();
    pen.fillStyle = '#14110e'; pen.fillRect(cx - LENS, cy - LENS, LENS * 2, LENS * 2);
    const ratio = image.naturalWidth / photo.width || 1;
    pen.drawImage(image, (x - shown / 2) * ratio, (y - shown / 2) * ratio, shown * ratio, shown * ratio,
      cx - LENS / 2, cy - LENS / 2, LENS, LENS);
    pen.beginPath(); pen.moveTo(cx - 18, cy); pen.lineTo(cx + 18, cy); pen.moveTo(cx, cy - 18); pen.lineTo(cx, cy + 18);
    pen.lineWidth = 4; pen.strokeStyle = '#211a14'; pen.stroke();
    pen.lineWidth = 2; pen.strokeStyle = '#fff'; pen.stroke();
    pen.restore();
    pen.beginPath(); pen.arc(cx, cy, LENS / 2, 0, 7);
    pen.lineWidth = 4; pen.strokeStyle = '#fff'; pen.stroke();
  }

  const at = (e) => {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const inside = ([x, y]) => [
    Math.min(photo.width, Math.max(0, x / scale)), Math.min(photo.height, Math.max(0, y / scale))];

  canvas.addEventListener('pointerdown', (e) => {
    if (held || box) return; // ignore a second finger
    finger = at(e);
    if (swiped) {
      box = [...inside(finger), ...inside(finger)];
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    let best = null, gap = NEAR;
    for (const { key } of steps) {
      if (!points[key]) continue;
      const away = Math.hypot(points[key][0] * scale - finger[0], points[key][1] * scale - finger[1]);
      if (away < gap) { gap = away; best = key; }
    }
    held = best ?? next()?.key ?? null;
    if (!held) { finger = null; return; }
    active = held;
    canvas.setPointerCapture(e.pointerId);
    if (!best) points[held] = inside(finger);
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (box) { box.splice(2, 2, ...inside(at(e))); draw(); return; }
    if (!held) return;
    finger = at(e);
    points[held] = inside(finger);
    draw();
  });
  const release = () => { if (held) { held = finger = null; changed(); } };
  canvas.addEventListener('pointerup', () => {
    if (!box) { release(); return; }
    const done = box;
    box = null;
    draw();
    // A tap is not a swipe.
    if (Math.min(Math.abs(done[2] - done[0]), Math.abs(done[3] - done[1])) * scale > 16) { const tell = swiped; swiped = null; tell(done); }
  });
  canvas.addEventListener('pointercancel', () => { box = null; release(); draw(); });

  canvas.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Enter' && next()) {
      active = next().key;
      points[active] = [photo.width / 2, photo.height / 2];
    } else if (move && active && points[active]) {
      const step = e.shiftKey ? 20 : 2;
      points[active] = inside([(points[active][0] + move[0] * step) * scale, (points[active][1] + move[1] * step) * scale]);
    } else return;
    e.preventDefault();
    changed();
  });

  const watch = new ResizeObserver(fit);
  watch.observe(host);
  image.onload = draw;
  image.src = photo.url;
  onChange({ ...points }, next());

  return {
    /** Take back the last point placed. */
    undo() {
    const last = steps.filter((s) => points[s.key]).pop();
      if (last) { delete points[last.key]; active = null; changed(); }
    },
    /** Replace every point at once. */
    set(now) {
      for (const key of Object.keys(points)) delete points[key];
      Object.assign(points, now);
      active = null;
      swiped = null;
      changed();
    },
    /** Take the next drag as a box around the board, in photo pixels. Null goes back to points. */
    swipe(tell) { swiped = tell; box = null; draw(); },
    /** Show that something is being worked out. */
    wait(on) { host.classList.toggle('waiting', on); },
    destroy() { watch.disconnect(); host.replaceChildren(); host.classList.remove('tapper'); },
  };
}

/** What the API needs to turn points into metres. */
export const measureRequest = (photo, points, scale, metres) => ({
  ...points, image_width: photo.width, image_height: photo.height, f35_mm: photo.f35_mm, scale, metres,
});
