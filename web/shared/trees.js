// Trees around a board: outlines on a photo, marking them, and comparing two photos.
// Used by the technician app and the corporation dashboard.
import { $, $$, api, day, html, photoUrl, raw } from './app.js';

export const TREE = {
  there: 'Still there', unsure: 'Hard to tell', cut: 'Cut back', gone: 'Gone', unseen: 'Not in this photo',
};
const changed = (t) => t.state === 'cut' || t.state === 'gone';
const list = (names) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Outlines with numbers, drawn over a photo of any size. Trees hold fractions of the photo. */
export function outlines(trees, states = {}) {
  const path = (t) => t.rings.map((ring) => `M${ring.map(([x, y]) => `${x} ${y}`).join('L')}Z`).join('');
  return html`<svg class="crowns" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">${trees.map((t) =>
    raw(`<g class="${states[t.id] ?? 'there'}"><path class="halo" d="${path(t)}"/><path d="${path(t)}"/></g>`))}</svg>
    ${trees.map((t, n) => {
      const ring = t.rings[0], xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
      const [x, y] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      return raw(`<b class="crown-no ${states[t.id] ?? 'there'}" aria-hidden="true" style="left:${x * 100}%;top:${y * 100}%">${t.id ?? n + 1}</b>`);
    })}`;
}

/** One photo with its trees. */
export const treePhoto = (id, trees, label) => html`<div class="crowned"><img src="${photoUrl(id)}" alt="${label}">${outlines(trees)}</div>`;

/** The earlier photo on the left and the new one on the right, with a line to slide between them. */
export function slider(boardId, reference, photoId, states) {
  const later = `/api/boards/${encodeURIComponent(boardId)}/trees/${encodeURIComponent(photoId)}`;
  return html`<div class="slide" style="--cut:50%">
    <img src="${photoUrl(reference.photo_id)}" alt="Earlier photo, ${day(reference.at)}">
    <div class="over"><img src="${later}" alt="New photo, lined up with the earlier one"></div>
    ${outlines(reference.trees, states)}
    <span class="moment" aria-hidden="true">Before</span><span class="moment end" aria-hidden="true">After</span>
    <i aria-hidden="true"></i>
    <input type="range" min="0" max="100" value="50" aria-label="Slide between the earlier photo and the new one" data-slide></div>`;
}
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-slide]')) e.target.closest('.slide').style.setProperty('--cut', `${e.target.value}%`);
});

export const statesOf = (result) => Object.fromEntries((result.trees ?? []).map((t) => [t.id, t.state]));

/** A title and one sentence for a comparison. It says what changed, never who did it. */
export function verdict(g) {
  if (g.status === 'unknown') return ['The photos could not be compared', g.reason ? `${g.reason}.` : 'No tree is in both photos.'];
  if (g.status === 'none') return ['No trees near this board', 'The earlier photo has none to compare.'];
  const say = (state, one, more) => {
    const ids = g.trees.filter((t) => t.state === state).map((t) => t.id);
    return ids.length ? `${ids.length > 1 ? 'trees' : 'tree'} ${list(ids)} ${ids.length > 1 ? more : one}` : '';
  };
  const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  const lost = `${upper(list([say('gone', 'is gone', 'are gone'), say('cut', 'is cut back', 'are cut back')].filter(Boolean)))}.`;
  const others = g.trees.filter((t) => !t.near && t.state !== 'unseen');
  if (g.status === 'loss') {
    return ['Trees close to the board changed', `${lost} ${!others.length ? 'There is no other tree in view to compare with.'
      : others.some(changed) ? 'Most trees further away did not change.'
        : others.some((t) => t.state === 'unsure') ? 'Nothing further away clearly changed.' : 'The trees further away did not change.'}`];
  }
  if (g.status === 'spread') return ['Trees were lost along the whole street', `${lost} This looks like a storm or street work, not one board.`];
  if (g.status === 'elsewhere') return ['A tree further away changed', `${lost} The trees close to the board did not change.`];
  if (g.status === 'unsure') return ['Some trees are hard to judge', `${upper(say('unsure', 'needs', 'need'))} a look on site.`];
  const unseen = say('unseen', 'is', 'are');
  return ['The trees are still there', unseen ? `${upper(unseen)} not in this photo.` : 'Nothing is missing around the board.'];
}

/** What the trees covered of the board, when that changed enough to matter. */
export const gained = (g) => g.hidden_before_pct - g.hidden_after_pct >= 5
  ? `The trees hid ${g.hidden_before_pct}% of the board before and hide ${g.hidden_after_pct}% now.` : '';

const inside = ([x, y], ring) => ring.reduce((odd, [ax, ay], n) => {
  const [bx, by] = ring[(n + 1) % ring.length];
  return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !odd : odd;
}, false);

const MOST = 8;

/**
 * Mark trees on a photo. The server finds them, then one tap adds a missed tree or removes a wrong one.
 * @param {{trees: object[]|null, corners: number[][]|null, onChange: (now: {trees, state}) => void}} options
 *   trees is null when nobody has looked yet. state is looking, ready, adding, missed, full or off.
 */
export function createTreeMarker(host, photoId, { trees = null, corners = null, onChange }) {
  let state = trees ? 'ready' : 'looking', gone = false;
  const path = `/photos/${encodeURIComponent(photoId)}`;
  host.innerHTML = html`<div class="crowned marking"><img src="${photoUrl(photoId)}" alt="Photo to mark the trees on"><div data-crowns></div></div><ul class="crown-list" data-list></ul>`;
  const box = $('.crowned', host);

  function tell(now) {
    state = now;
    box.classList.toggle('waiting', state === 'looking' || state === 'adding');
    $('[data-crowns]', host).innerHTML = outlines(trees ?? []);
    $('[data-list]', host).innerHTML = (trees ?? []).map((_, n) => html`<li><span class="strong">Tree ${n + 1}</span><button type="button" class="btn plain" data-remove="${n}">Remove<span class="sr"> tree ${n + 1}</span></button></li>`).join('');
    onChange({ trees, state });
  }
  async function look() {
    tell('looking');
    try {
      const found = await api(`${path}/trees`, { body: { corners } });
      if (gone) return;
      trees = found.ready ? found.trees : null;
      tell(found.ready ? 'ready' : 'off');
    } catch (e) { if (!gone) tell('off'); }
  }
  host.addEventListener('click', (e) => {
    const on = e.target.closest('[data-remove]');
    if (on) { trees = trees.filter((_, n) => n !== Number(on.dataset.remove)); tell('ready'); }
  });
  box.addEventListener('click', async (e) => {
    if (!trees || state === 'adding' || state === 'looking') return;
    const r = box.getBoundingClientRect(), at = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    const hit = trees.findIndex((t) => t.rings.some((ring) => inside(at, ring)));
    if (hit >= 0) { trees = trees.filter((_, n) => n !== hit); tell('ready'); return; }
    if (trees.length >= MOST) { tell('full'); return; }
    tell('adding');
    let tree = null;
    try { ({ tree } = await api(`${path}/tree`, { body: { x: at[0], y: at[1] } })); } catch { /* say it was missed */ }
    if (gone) return;
    if (tree) trees = [...trees, tree];
    tell(tree ? 'ready' : 'missed');
  });
  if (trees) tell('ready'); else look();
  return { destroy() { gone = true; host.replaceChildren(); } };
}

/** What to tell the person marking, the same words in both apps. */
export const treeAdvice = ({ trees, state }) => ({
  looking: ['Finding the trees', 'This takes a few seconds.'],
  adding: ['Outlining that tree', 'One moment.'],
  missed: ['No clear tree there', 'Tap the middle of the leaves, or carry on without it.'],
  full: [`${MOST} trees is the most`, 'Remove one before you add another.'],
  off: ['Trees cannot be found right now', 'You can carry on. They will be looked for on the next visit.'],
  ready: trees?.length ? ['Are the trees outlined?', 'Tap a tree we missed. Tap an outline that is wrong to remove it.']
    : ['No trees found', 'Tap a tree if there is one near the board.'],
})[state];
