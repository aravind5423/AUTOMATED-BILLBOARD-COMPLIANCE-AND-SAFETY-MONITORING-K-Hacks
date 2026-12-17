// Officer review of one original site photo and the view after removal.
import { $, api, busy, day, html, photoUrl, stateTag, uploadPhoto } from '/shared/app.js';
import { advice, createMarker } from '/shared/outline.js';
import { STEPS } from '/shared/tapper.js';
import { TREE, createTreeMarker, gained, slider, statesOf, treeAdvice, treePhoto, verdict } from '/shared/trees.js';

const photo = (id, label, box) => html`<figure><button type="button" class="shot" data-photo="${id}">
  <img src="${photoUrl(id)}" alt="${label}">
  ${box && html`<span class="patch" aria-hidden="true" style="left:${box[0]*100}%;top:${box[1]*100}%;width:${box[2]*100}%;height:${box[3]*100}%"></span>`}
  </button><figcaption>${label}</figcaption></figure>`;
const pair = (before, after, label, box) => html`<div class="evidence">${photo(before, 'Reference', box)}${photo(after, label)}</div>`;

export const treeDue = (b) => b.tree_plan?.state === 'due' && !b.tree_review && !b.job && b.state !== 'removed';
export const treeTag = (b) => (b.tree_review || treeDue(b)) && stateTag('trees',
  !b.tree_review ? 'Tree check due' : b.tree_review.status === 'flagged' ? 'Tree change to review' : 'Tree permit to check');
export const greenTag = (b) => b.green_hint && !b.tree_review && stateTag('trees', 'Greenery gone nearby');

const STORM_KMH = 60;

/** One later photo against the first record, tree by tree. */
function treeByTree(b, photoId, g) {
  const [title, words] = verdict(g);
  const lost = g.status === 'loss' || g.status === 'spread';
  return html`<p class="strong">${title}</p><p>${words}${g.trees && gained(g) && ` ${gained(g)}`}</p>
    ${g.trees && g.status !== 'unknown' && html`${slider(b.id, b.reference, photoId, statesOf(g))}
      <ul class="crown-list">${g.trees.map((t) => html`<li><span><span class="strong">Tree ${t.id}</span><span class="soft small" style="display:block">${t.near ? 'Close to the board' : 'Further away'}${t.said && ', seen on site'}</span></span>
        <span class="crown-state ${t.state}">${TREE[t.state]}</span></li>`)}</ul>`}
    ${lost && html`<p class="small">${g.gust ? `Strongest gust between the photos: ${g.gust.kmh} km/h on ${day(g.gust.on)}. ${g.gust.kmh >= STORM_KMH ? 'That can bring down branches.' : 'That is not a storm.'}`
      : 'The wind between the two photos is not known.'}</p>
      <p class="soft small">The photos show what changed, not who did it.</p>`}`;
}

/** The first record of the trees, and when to look at them next. */
function treeRecord(b, compared) {
  const r = b.reference, plan = b.tree_plan;
  if (!r) return '';
  const why = {
    review: 'every 30 days for six months after a review', close: 'every 60 days while trees stand close to the board',
    some: 'every 180 days', none: 'once a year', new_advert: 'within 14 days, because the advert changed',
  }[plan.why];
  const first = html`${r.trees ? treePhoto(r.photo_id, r.trees, 'First photo of the trees') : ''}
    <p class="soft small">First record from ${day(r.at)}${r.by && ` by ${r.by}`}. ${!r.trees ? 'Trees are outlined when the next photo arrives.' : r.trees.length ? `${r.trees.length} ${r.trees.length === 1 ? 'tree' : 'trees'}, ${plan.near} close to the board.` : 'No trees near the board.'}</p>
    <button class="btn small" type="button" data-trees data-key="edit trees">${r.trees?.length ? 'Correct the trees' : 'Mark the trees'}</button>`;
  return html`${compared ? html`<details data-name="tree-record"><summary data-key="fold tree-record">First record</summary><div class="stack">${first}</div></details>` : first}
    <p class="small"><span class="strong">${plan.state === 'due' ? `Check due since ${day(plan.due_on)}.` : `Next check by ${day(plan.due_on)}.`}</span> <span class="soft">Looked at ${why}. Any photo from the same spot counts.</span></p>
    ${treeDue(b) && html`<button class="btn small" type="button" data-act="send_technician" data-note="Take a new photo of the trees from the same spot" data-key="tree visit">Send a technician</button>`}`;
}

function comparison(b, visit) {
  const data = visit.data, g = data.greenery;
  const permit = { yes: 'Permit reported', no: 'No permit reported', unknown: 'Permit not checked' };
  return html`<div class="stack" style="--gap:8px">
    <p class="soft small">${day(visit.at)} · ${visit.who === 'citizen' ? 'Public photo' : html`${permit[data.green_permit]}${data.storm_damage && ' · Storm damage reported'}`}</p>
    ${data.problems.includes('tree_cut') && html`<p>Technician marked tree damage.</p>`}
    ${g.trees || g.status === 'none' ? treeByTree(b, data.photo_id, g) : g.status === 'unknown' ? html`<p>Photos could not be compared. ${g.reason}.</p>` : html`
      <p class="strong">${g.status === 'loss' ? 'A green patch is missing' : 'No large green patch is missing'}</p>
      ${pair(b.reference.photo_id, data.photo_id, 'Visit', g.box)}
      <p class="small">Green cover in the shared view went from ${g.before_pct}% to ${g.after_pct}%.</p>
      ${g.box && html`<p class="soft small">The outline marks the largest change in the original view. Check for blocked views, pruning and changes in light before drawing a conclusion.</p>`}`}</div>`;
}

export function trees(b) {
  // Public photos that showed the same view count too. Visits without anything to compare do not.
  const visits = [...b.visits.filter((v) => v.data.greenery && (b.reference || v.data.problems.includes('tree_cut')) && !/^No (earlier|visit) photo/.test(v.data.greenery.reason ?? '')
    || v.data.problems.includes('tree_cut')),
  ...b.tree_checks.filter((c) => c.who === 'citizen').map((c) => ({ ...c, id: `public ${c.id}`, data: { greenery: c.data, photo_id: c.data.photo_id, problems: [] } }))]
    .sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  if (!visits.length) return b.reference ? html`<h3>Trees</h3>${treeTag(b)}${treeRecord(b, false)}` : '';
  const first = visits.find((v) => v.id === b.tree_review?.visit_id) ?? visits[0];
  const others = visits.filter((v) => v !== first);
  return html`<h3>Trees</h3>${treeTag(b)}${comparison(b, first)}
    ${others.length > 0 && html`<details data-name="tree-history"><summary>Other tree checks (${others.length})</summary>
      <div class="stack">${others.map((v) => comparison(b, v))}</div></details>`}
    ${b.tree_review && html`<button class="btn small" type="button" data-act="resolve_trees" data-key="trees">Complete tree review</button>`}
    ${treeRecord(b, true)}`;
}

/** An officer corrects which trees are in the first record. */
export function editTrees(dialog, b, saved) {
  let now = { trees: b.reference.trees ?? null, state: 'looking' };
  dialog.classList.add('review');
  dialog.innerHTML = html`<form>
    <h2 id="ask-title">Trees at ${b.id}</h2>
    <p role="status"><span class="strong" data-say></span> <span data-tip></span></p>
    <div data-area></div>
    <p class="soft small">Later photos are compared with these outlines. Comparisons already made stay as they are.</p>
    <p class="error" role="alert"></p>
    <div class="row"><button class="btn main" type="submit">Save the trees</button><button class="btn plain" type="button" data-close>Cancel</button></div></form>`;
  dialog.showModal();
  const marker = createTreeMarker($('[data-area]', dialog), b.reference.photo_id, {
    trees: now.trees, corners: b.reference.corners,
    onChange(next) {
      now = next;
      [$('[data-say]', dialog).textContent, $('[data-tip]', dialog).textContent] = treeAdvice(now);
    },
  });
  dialog.addEventListener('close', () => { marker.destroy(); dialog.classList.remove('review'); }, { once: true });
  $('form', dialog).onsubmit = async (event) => {
    event.preventDefault();
    const wrong = $('.error', dialog);
    if (!now.trees || now.state === 'looking' || now.state === 'adding') { wrong.textContent = 'Wait for the outlines first.'; return; }
    await busy($('[type=submit]', dialog), 'Saving', async () => {
      try {
        await api(`/boards/${encodeURIComponent(b.id)}/reference/trees`, { method: 'PUT', body: { trees: now.trees.map(({ rings }) => ({ rings })) } });
        dialog.close();
        await saved();
      } catch (e) { wrong.textContent = e.message; }
    });
  };
}

export function evidence(b) {
  return html`${b.removals.map((proof) => html`<h3>Removal verified on ${day(proof.at)}</h3>
    ${pair(proof.before_id, proof.photo_id, 'After removal')}
    <p class="soft small">An officer confirmed removal. The photos share ${proof.matches} street features.</p>`)}
    ${b.state !== 'removed' && !b.reference?.trees?.length && html`<h3>Site reference</h3>
      ${b.reference ? html`<div class="evidence">${photo(b.reference.photo_id, `${b.reference.by ? `Taken by ${b.reference.by}` : 'Approved'}, ${day(b.reference.at)}`)}</div>`
        : html`<p>Save a view of the board and nearby trees to compare with later photos.</p>
          <button class="btn small" type="button" data-reference data-key="reference">Approve a reference photo</button>`}`}`;
}

export function reviewPhotos(dialog, b, removing, saved) {
  const path = `/boards/${encodeURIComponent(b.id)}`;
  const checking = removing && b.reference;
  let marker, original, proof, corners, version = 0;
  dialog.classList.add('review');
  dialog.innerHTML = html`<form>
    <h2 id="ask-title">${checking ? 'Verify removal' : 'Approve a reference photo'}</h2>
    <p>${b.id} · ${checking ? 'Choose a new photo from the same spot. Include the buildings around the board.'
      : 'Use an original view with the whole board and the street around it. This photo stays on the record.'}</p>
    ${!checking && b.photo && html`<button class="btn small" type="button" data-latest>Use the latest photo on record</button>`}
    <div class="field"><label for="site-file">${checking ? 'Photo after removal' : 'Photo with the board in place'}</label>
      <input type="file" id="site-file" accept="image/*"></div>
    <p role="status" class="strong" data-guide></p>
    <div data-area>${checking && photo(b.reference.photo_id, 'Reference')}</div>
    ${!checking && html`<button type="button" class="btn plain" data-undo hidden>Undo last point</button>`}
    <div data-confirm hidden></div>
    <p class="error" role="alert"></p>
    <div class="row"><button class="btn main" type="submit">${checking ? 'Confirm removal' : 'Save reference'}</button>
    <button class="btn plain" type="button" data-close>Cancel</button></div>
  </form>`;
  const find = (s) => $(s, dialog);
  const area = find('[data-area]'), guide = find('[data-guide]'), wrong = find('.error');
  const confirm = find('[data-confirm]'), undo = find('[data-undo]'), file = find('#site-file');
  dialog.addEventListener('close', () => {
    version++;
    marker?.destroy();
    dialog.classList.remove('review');
  }, { once: true });
  dialog.showModal();

  async function choose(chosen) {
    const current = ++version;
    marker?.destroy();
    proof = original = corners = null;
    confirm.hidden = true;
    confirm.replaceChildren();
    wrong.textContent = '';
    guide.textContent = checking ? 'Comparing street views…' : 'Loading photo…';
    if (undo) undo.hidden = true;
    area.innerHTML = checking ? photo(b.reference.photo_id, 'Reference') : '';
    try {
      if (checking) {
        const result = await api(path + '/removal-check', { body: chosen });
        if (version !== current) return;
        area.innerHTML = pair(result.before_id, result.photo_id, 'After removal');
        await Promise.all([...area.querySelectorAll('img')].map((img) => img.decode()));
        if (version !== current) return;
        proof = result;
        guide.textContent = `Street matched at ${proof.matches} points. ${proof.changed_pct}% of the board area changed.`;
        confirm.innerHTML = html`<label class="choice"><input required type="checkbox" id="checked">
          <span>I checked both views. The board is gone and the view is clear.</span></label>
          <p class="soft small">This closes the notice${b.job ? ' and the open job' : ''}. A changed advert or a blocked view does not count.</p>
          <div class="field"><label for="note">Staff note (optional)</label><textarea id="note" maxlength="1000"></textarea></div>`;
        confirm.hidden = false;
      } else {
        const id = chosen ? (await uploadPhoto(chosen)).id : b.photo;
        const img = new Image();
        img.src = photoUrl(id);
        await img.decode();
        if (version !== current) return;
        original = { id, width: img.naturalWidth, height: img.naturalHeight, url: img.src };
        marker = createMarker(area, original, { cornersOnly: true, onChange(now) {
          const { points, next, state } = now;
          undo.hidden = state === 'looking' || !Object.keys(points).length;
          undo.textContent = state === 'found' ? 'Wrong board' : 'Undo last point';
          wrong.textContent = '';
          guide.textContent = state === 'found' ? 'Check the outline. Drag a corner to adjust it.' : advice(now)[0];
          corners = next ? null : STEPS.slice(0, 4).map(({ key }) => [points[key][0] / original.width, points[key][1] / original.height]);
        } });
      }
    } catch (e) {
      if (version !== current) return;
      guide.textContent = '';
      wrong.textContent = e.name === 'EncodingError' ? 'Could not open the photo. Choose it again.' : e.message;
    }
  }
  file.onchange = () => { if (file.files.length) choose(file.files[0]); };
  file.onclick = () => { file.value = ''; };
  find('[data-latest]')?.addEventListener('click', () => { file.value = ''; choose(null); });
  undo?.addEventListener('click', () => marker?.undo());
  find('form').onsubmit = async (event) => {
    event.preventDefault();
    if (checking ? !proof : !corners) {
      wrong.textContent = checking ? 'Choose a matching photo after removal first.' : 'Choose a photo and mark all four corners.';
      return;
    }
    const body = checking ? { action: 'removed', proof_id: proof.proof_id, confirmed: find('#checked').checked, note: find('#note').value.trim() }
      : { photo_id: original.id, corners };
    await busy(find('[type=submit]'), 'Saving', async () => {
      const form = event.target;
      form.inert = true;
      try {
        await api(path + (checking ? '/decisions' : '/reference'), { body });
        if (form.isConnected) dialog.close();
        await saved(checking ? 'Removal confirmed' : 'Reference photo saved');
      } catch (e) { wrong.textContent = e.message; }
      finally { form.inert = false; }
    });
  };
}
