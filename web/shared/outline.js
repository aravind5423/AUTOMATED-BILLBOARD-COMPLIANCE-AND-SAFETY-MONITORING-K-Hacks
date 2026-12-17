// Marks a board on a photo with as few touches as possible. The server finds the corners and the
// person only adds the foot of the pole. If it picked the wrong thing they swipe across the board.
// Without a model on the server, or whenever they prefer it, they tap every point as before.
import { api } from './app.js';
import { createTapper } from './tapper.js';


/**
 * States: looking (the server is working), found (corners are in place), swipe (waiting for a swipe)
 * and hand (every point is tapped).
 * @param {{points?: object, outlined?: boolean, cornersOnly?: boolean, onChange: (now: object) => void}} options
 *   onChange gets {state, points, next, outlined, failed}. next is the step still to do, and failed
 *   means the server could not see the board, so any corners are only the swipe itself.
 */
export function createMarker(host, photo, { points: saved = {}, outlined = false, cornersOnly = false, onChange }) {
  let state = Object.keys(saved).length ? (outlined ? 'found' : 'hand') : 'looking';
  let points = saved, next = null, failed = false, newest = 0, gone = false;
  const tell = () => onChange({ state, points, next, outlined: state === 'found', failed });

  let tapper = null; // it reports once while it is being made
  tapper = createTapper(host, photo, {
    points: saved, cornersOnly,
    onChange(now, step) {
      points = now; next = step;
      // Someone who starts tapping while we look has decided to do it by hand.
      if (state === 'looking' && Object.keys(now).length) { state = 'hand'; newest += 1; tapper.wait(false); }
      if (tapper) tell();
    },
  });

  async function look(box = null) {
    const mine = ++newest;
    state = 'looking';
    tapper.wait(true);
    tell();
    let reply = { ready: false, points: null };
    try { reply = await api(`/photos/${encodeURIComponent(photo.id)}/outline`, { body: { box } }); } catch { /* tap instead */ }
    if (gone || mine !== newest) return;
    tapper.wait(false);
    if (reply.points) {
      state = 'found'; failed = false;
      const foot = box ? undefined : points.foot; // another board has another pole
      tapper.set({ ...reply.points, ...(foot && { foot }) });
      return;
    }
    if (!reply.ready) { byHand(); return; }
    if (!box) { failed = true; swipe(); return; }
    // The swipe itself is a fair start. The corners only need dragging into place.
    const [x0, y0, x1, y1] = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])];
    state = 'found'; failed = true;
    tapper.set({ top_left: [x0, y0], top_right: [x1, y0], bottom_right: [x1, y1], bottom_left: [x0, y1] });
  }
  function swipe() {
    newest += 1;
    state = 'swipe';
    tapper.wait(false);
    tapper.set({});
    tapper.swipe((box) => look(box));
    tell();
  }
  function byHand() {
    newest += 1;
    state = 'hand';
    tapper.wait(false);
    tapper.swipe(null);
    tapper.set({});
  }

  if (state === 'looking') look(); else tell();
  return {
    swipe, byHand,
    /** Take back the last point. Corners we found ourselves go together. */
    undo() {
      if (state === 'found' && !points.foot) swipe(); else tapper.undo();
    },
    destroy() { gone = true; tapper.destroy(); },
  };
}

/** What to tell the person now, the same words in every app. */
export function advice({ state, next, failed }) {
  if (state === 'looking') return ['Finding the board', 'This takes a few seconds.'];
  if (state === 'swipe') {
    return ['Swipe across the board', failed ? 'We could not spot it. Start at one corner and end at the opposite one.' : 'Start at one corner and end at the opposite one.'];
  }
  if (failed && state === 'found') return [next ? 'Drag the corners into place' : 'Check the points', next ? 'Then tap where the pole meets the ground.' : 'Drag any point that is not quite right.'];
  if (!next) return ['Check the points', 'Drag any point that is not quite right.'];
  if (next.key === 'foot') {
    return [next.label, state === 'found' ? 'No pole? Tap the ground straight below the board. If the outline is off, drag its corners.' : 'No pole? Tap the ground straight below the board.'];
  }
  return [next.label, 'Touch and slide. The circle shows the exact spot.'];
}
/** Corners we found are replaced with "Wrong board", so there undo is only for the foot of the pole. */
export const canUndo = ({ state, points }) => state === 'hand' ? Object.keys(points).length > 0 : state === 'found' && Boolean(points.foot);
