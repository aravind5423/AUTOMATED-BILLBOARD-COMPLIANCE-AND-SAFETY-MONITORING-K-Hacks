// Officer review of one original site photo and the view after removal.
import { $, api, busy, day, html, photoUrl, uploadPhoto } from '/shared/app.js';
import { createTapper, STEPS } from '/shared/tapper.js';

const photo = (id, label) => html`<figure><button type="button" class="shot" data-photo="${id}">
  <img src="${photoUrl(id)}" alt="${label}"></button><figcaption>${label}</figcaption></figure>`;
export const pair = (before, after, label) => html`<div class="evidence">${photo(before, 'Reference')}${photo(after, label)}</div>`;

export function evidence(b) {
  return html`${b.removals.map((proof) => html`<h3>Removal verified on ${day(proof.at)}</h3>
    ${pair(proof.before_id, proof.photo_id, 'After removal')}
    <p class="soft small">An officer confirmed removal. The photos share ${proof.matches} street features.</p>`)}
    ${b.state !== 'removed' && html`<h3>Site reference</h3>
      ${b.reference ? html`<div class="evidence">${photo(b.reference.photo_id, `Approved ${day(b.reference.at)}`)}</div>`
        : html`<p>Save a view of the board and nearby trees to compare with later photos.</p>
          <button class="btn small" type="button" data-reference data-key="reference">Approve a reference photo</button>`}`}`;
}

export function reviewPhotos(dialog, b, removing, saved) {
  const path = `/boards/${encodeURIComponent(b.id)}`;
  const checking = removing && b.reference;
  let tapper, original, proof, corners, version = 0;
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
    tapper?.destroy();
    dialog.classList.remove('review');
  }, { once: true });
  dialog.showModal();

  async function choose(chosen) {
    const current = ++version;
    tapper?.destroy();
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
        tapper = createTapper(area, original, { cornersOnly: true, onChange(points, next) {
          undo.hidden = !Object.keys(points).length;
          wrong.textContent = '';
          guide.textContent = next?.label ?? 'Check the outline. Drag a corner to adjust it.';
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
  undo?.addEventListener('click', () => tapper?.undo());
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
