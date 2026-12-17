// Helpers shared by all three interfaces.
import { icon, stateIcon } from './icons.js';
export { icon, stateIcon };

const SAFE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => SAFE[c]);

class Markup extends String {}
/** Mark text as ready made markup, such as an icon. Never use it on anything a person typed. */
export const raw = (markup) => new Markup(markup);
const show = (v) => v instanceof Markup ? String(v) : Array.isArray(v) ? v.map(show).join('')
  : v === false || v === null || v === undefined ? '' : escape(v);
/** html`<p>${name}</p>` makes every value safe unless it came from html`` or raw(). */
export const html = (parts, ...values) =>
  new Markup(parts.reduce((out, part, i) => out + show(values[i - 1]) + part));

export const $ = (selector, from = document) => from.querySelector(selector);
export const $$ = (selector, from = document) => [...from.querySelectorAll(selector)];

/** Call the API. Throws an Error whose message can be shown to a person as it is. */
export async function api(path, { body, method = body ? 'POST' : 'GET' } = {}) {
  const isFile = body instanceof Blob;
  let reply;
  try {
    reply = await fetch(`/api${path}`, {
      method,
      headers: body && !isFile ? { 'Content-Type': 'application/json' } : undefined,
      body: body && !isFile ? JSON.stringify(body) : body,
    });
  } catch {
    const error = new Error('No connection. Check your signal and try again.');
    error.offline = true;
    throw error;
  }
  const data = await reply.json().catch(() => null);
  if (!reply.ok) {
    const plain = typeof data?.detail === 'string' ? `${data.detail.replace(/\.$/, '')}.` : null;
    const error = new Error(plain ?? 'Something went wrong on our side. Try again in a minute.');
    error.status = reply.status;
    throw error;
  }
  return data;
}

/** Run a task from a button: shows it is working, blocks double taps, restores it after. */
export async function busy(button, words, task) {
  if (button.getAttribute('aria-busy') === 'true') return undefined;
  const before = button.innerHTML;
  button.setAttribute('aria-busy', 'true');
  button.innerHTML = `<span class="wait" aria-hidden="true"></span>${escape(words)}`;
  try { return await task(); } finally {
    button.removeAttribute('aria-busy');
    button.innerHTML = before;
  }
}

export const STATES = {
  breaks_rule: 'Breaks a rule', needs_technician: 'Needs a technician', wind_risk: 'At risk in this wind',
  not_registered: 'Not registered', trees: 'Tree reviews', ok: 'No problem found',
  request: 'New request', unknown: 'Not checked', removed: 'Taken down', closed: 'Closed',
};
export const stateTag = (state, words = STATES[state]) =>
  html`<span class="state" style="--c:var(--${state})">${raw(stateIcon(state))}<span>${words}</span></span>`;

/** How a request for a new board stands, as [state shape, words]. */
export const ANSWERS = {
  new: ['request', 'Waiting for an answer'], changes: ['needs_technician', 'Changes asked for'],
  granted: ['ok', 'Permission granted'], refused: ['breaks_rule', 'Permission refused'],
};
export const APPLICANTS = { person: 'Individual', agency: 'Agency', organisation: 'Organisation' };

export const PROBLEMS = [
  ['torn', 'Torn sheet'], ['rusted', 'Rusted frame'], ['leaning', 'Leaning'], ['loose', 'Parts hanging loose'],
  ['blocks_view', 'Blocks a sign or the road view'], ['tree_cut', 'Tree cut or damaged nearby'],
];
export const KINDS = { hoarding: 'Hoarding', banner: 'Banner', shop_sign: 'Shop sign' };

export const metres = (n) => `${Number(n).toFixed(1)} m`;
export const size = (w, h) => `${Number(w).toFixed(1)} × ${Number(h).toFixed(1)} m`;
export const rupees = (n) => `Rs ${Number(n).toLocaleString('en-IN')}`;
export const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const when = (iso) => {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return day(iso);
};

/** A short message that goes away by itself. For news, not for errors that need action. */
export function toast(text) {
  $('.toast')?.remove();
  const box = Object.assign(document.createElement('div'), { className: 'toast', textContent: text });
  box.setAttribute('role', 'status');
  // Sit just above the buttons at the bottom, however many there are.
  box.style.bottom = `${($('.actions')?.offsetHeight ?? 8) + 16}px`;
  document.body.append(box);
  setTimeout(() => box.remove(), 4500);
}

/** Where the phone is. Rejects with a sentence that says what to do. */
export const whereAmI = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation || !window.isSecureContext) {
    reject(new Error('This page cannot read your location. Open it through the secure link.'));
    return;
  }
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy }),
    (e) => reject(new Error(e.code === 1 ? 'Location is turned off for this page. Allow it in your browser settings, then try again.'
      : 'We could not find where you are. Step into the open and try again.')),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
});

export const photoUrl = (id) => `/api/photos/${encodeURIComponent(id)}`;
export const uploadPhoto = (file) => api('/photos', { body: file });
