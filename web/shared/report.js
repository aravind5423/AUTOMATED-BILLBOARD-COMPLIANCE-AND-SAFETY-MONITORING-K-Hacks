// Shows a simulation report: in a dialog, on paper, and as a file that opens without our server.
// A report is plain words and numbers (see SimulationReport in backend/hoarding/permits.py), and every
// value goes through html``, so nothing in it can act as markup.
import { $, html, raw } from './app.js';

const rows = (data) => html`<dl>${data.map(({ name, value }) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`)}</dl>`;

export const sheet = (r) => html`<article class="sheet">
    <header><b>Chennai · Simulation only</b><span>${r.when}</span></header>
    <h1>${r.planned ? 'Test report for a planned board' : 'Potential accident report'}</h1>
    <p>${r.intro}</p>
    <p class="caution">${r.planned ? 'Nothing stands at this place yet. This test helps the corporation decide. It does not replace a structural engineer.'
    : `${r.sample ? 'Sample board and records. Presence on site is unverified.' : 'Site details require verification.'} This is a hypothetical scenario for inspection planning.`}</p>
    <h2>${r.headline}</h2>
    <div class="stats">${r.stats.map(({ name, value }) => html`<div>${name}<strong>${value}</strong></div>`)}</div>
    ${r.story.map((line) => html`<p>${line}</p>`)}
    ${r.hazards.length > 0 && html`<h2>Potential damage and exposure</h2><ul>${r.hazards.map((h) => html`<li>${h}</li>`)}</ul>`}
    <div class="inputs">
      <section><h2>Weather and load</h2>${rows(r.weather)}</section>
      <section><h2>Board and supports</h2>${rows(r.board)}</section>
    </div>
    <footer>${r.notes.map((line) => html`<p>${line}</p>`)}</footer>
  </article>`;

// One layout for the dialog, its print view and the download, which has no scripts.
export const printStyle = `
.sheet{font:15px/1.4 system-ui,sans-serif;color:#262019;background:#fffdf7;padding:24px;overflow-wrap:anywhere}
.sheet header{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;border-bottom:3px solid #ee682c;padding-bottom:10px}
.sheet h1{font:bold 28px/1.2 system-ui,sans-serif;margin:14px 0 4px}
.sheet h2{font:bold 19px/1.3 system-ui,sans-serif;margin:18px 0 8px}
.sheet p,.sheet ul,.sheet dl{margin:6px 0}
.sheet .caution,.sheet .stats{padding:12px;background:#f6ead7;border-radius:10px}
.sheet .stats,.sheet .inputs{display:grid;gap:14px;grid-template-columns:repeat(3,1fr)}
.sheet .stats strong{display:block;font-size:20px}
.sheet .inputs{grid-template-columns:1fr 1fr;gap:24px}
.sheet dl div{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid #ded5c5}
.sheet dt{min-width:35%;color:#635545}
.sheet dd{margin:0;text-align:right;font-weight:600}
.sheet ul{padding-left:18px}
.sheet footer{margin-top:18px;padding-top:6px;border-top:1px solid #a58b6c;color:#514538;font-size:13px}
@media screen and (max-width:650px){.sheet{padding:14px;font-size:14px}.sheet .inputs,.sheet .stats{grid-template-columns:1fr;gap:4px}.sheet .stats strong{font-size:16px;float:right}}
@page{size:A4;margin:13mm}
@media print{
body,html{margin:0!important;overflow:visible!important;height:auto!important;background:white!important}
body:has(#report[open])>:not(#report),#report nav{display:none!important}
#report[open]{position:static;display:block;margin:0;padding:0;max-height:none;max-width:none;width:100%;overflow:visible;border:0;box-shadow:none}
#report::backdrop{background:none}
.sheet{background:white;padding:0;font-size:10pt;line-height:1.25}
.sheet h1{font-size:19pt}.sheet h2{font-size:13pt;margin-top:10px}
.sheet footer{font-size:8pt;break-inside:avoid}.sheet .stats{border:1px solid #b2ada6}
.sheet dl div{padding:4px 0;break-inside:avoid}.sheet li{break-inside:avoid}
}`;

export function offlineReport(content) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Simulation report</title><style>body{max-width:860px;margin:auto}${printStyle}</style></head><body>${content}</body></html>`;
}

const dialogStyle = `
#report{padding:0;width:min(850px,96vw);max-height:92dvh;border:0;border-radius:var(--round);background:var(--page);color:var(--ink);box-shadow:var(--shadow);overflow:auto}
#report::backdrop{background:#28190780}
#report nav{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px;position:sticky;top:0;background:var(--page);padding:12px;border-bottom:1px solid var(--line)}
#report [data-dismiss]{margin-left:auto}
@media(max-width:460px){#report nav{gap:2px;padding:6px}#report nav .btn{padding:8px;font-size:14px}}`;

/** Open a report over the page. `name` becomes the name of the downloaded file. */
export function showReport(report, name) {
  let dialog = $('#report');
  if (!dialog) {
    document.head.append(Object.assign(document.createElement('style'), { textContent: dialogStyle + printStyle }));
    dialog = Object.assign(document.createElement('dialog'), { id: 'report' });
    dialog.setAttribute('aria-label', 'Simulation report');
    document.body.append(dialog);
  }
  const content = sheet(report);
  dialog.innerHTML = String(html`<nav><button type="button" class="btn small main" data-download>Download report</button>
    <button type="button" class="btn small" data-print>Print or save PDF</button>
    <button type="button" class="btn small plain" data-dismiss>Close</button></nav><div data-sheet>${raw(content)}</div>`);
  $('[data-dismiss]', dialog).onclick = () => dialog.close();
  $('[data-print]', dialog).onclick = () => window.print();
  $('[data-download]', dialog).onclick = () => {
    const file = new Blob([offlineReport(content)], { type: 'text/html;charset=utf-8' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: `${name}-simulation.html`.replace(/[^a-z0-9.-]/gi, '_') });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  };
  dialog.showModal();
  dialog.scrollTop = 0;
}
