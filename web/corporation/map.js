// The map of Chennai with a small 3D billboard for every board. app.js decides what to show,
// this file draws it. Nothing here is loaded until the map page is first opened.
import { $, html, icon, raw, stateIcon, stateTag } from '/shared/app.js';
import { mapStyle } from '/shared/map/style.js';
import { streets, worthAnotherTry } from '/shared/map/tiles.js';

const AREA = { west: 79.98, south: 12.75, east: 80.48, north: 13.35 }; // how far people can move
const TILT = 40;
const ROUND_M = 150;     // the ground marked red around a board at risk
const ROUND_PX = 30;     // never smaller than this on screen
const USUAL = { width_m: 10, height_m: 4.5, clear_m: 3.5 }; // for boards nobody has a size for
const EARTH = 40075016.686;
const RAD = Math.PI / 180;

const ICONS = { plus: 'M5 12h14M12 5v14', minus: 'M5 12h14', all: 'M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3' };
const own = (name) => raw(`<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></svg>`);

const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const smooth = (from, to, v) => { const t = clamp((v - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/* Where things land on the screen. MapLibre can do this for points on the ground only, and the
   panels stand above it. Metres and pixels are counted at the middle of the map. */

const worldX = (lon) => (lon + 180) / 360;
const worldY = (lat) => (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2;
const metresPerPixel = (zoom, lat) => EARTH * Math.cos(lat * RAD) / (512 * 2 ** zoom);

/** The camera as plain numbers. `away` is how far it is from the middle of the map, in pixels. */
const cameraOf = (map) => {
  const { lng, lat } = map.getCenter();
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  return { lon: lng, lat, zoom: map.getZoom(), turn: map.getBearing() * RAD, tilt: map.getPitch() * RAD, w, h,
    away: h / 2 / Math.tan(map.getVerticalFieldOfView() * RAD / 2) };
};

/** Screen position of a spot, `back` pixels further up the map and `up` pixels above the ground. */
function screen(cam, lon, lat, back = 0, up = 0) {
  const world = 512 * 2 ** cam.zoom;
  const east = (worldX(lon) - worldX(cam.lon)) * world;
  const south = (worldY(lat) - worldY(cam.lat)) * world;
  const x = east * Math.cos(cam.turn) + south * Math.sin(cam.turn);
  const y = south * Math.cos(cam.turn) - east * Math.sin(cam.turn) - back;
  const near = cam.away / (cam.away - y * Math.sin(cam.tilt) - up * Math.cos(cam.tilt));
  return { x: cam.w / 2 + x * near, y: cam.h / 2 + (y * Math.cos(cam.tilt) - up * Math.sin(cam.tilt)) * near, near };
}

/* The small billboards */

/** Sizes in metres for this zoom: about the same on screen, until the true size is larger. */
function sizesAt(b, pixel, open) {
  const real = b.certificate ?? USUAL;
  const px = pixel * (open ? 1.45 : 1) * (innerWidth < 900 ? 0.85 : 1);
  const w = Math.max(real.width_m, (26 + real.width_m) * px);
  return { w, h: Math.max(real.height_m, (w * (w > real.width_m ? 0.7 : real.height_m / real.width_m))), gap: Math.max(real.clear_m, 15 * px),
    deep: Math.max(0.7, 4 * px), pole: Math.max(0.5, 2.6 * px), rim: Math.max(0.25, (open ? 2.6 : 2) * px), lift: Math.max(0.3, 1.5 * px) };
}

/** Two poles, a frame and its coloured face. Seen from straight above a standing board is only a
    line, so as the map goes flat the board lies down on it: `stand` goes from 1 to 0. */
function shapes(b, s, cam, stand, color) {
  const across = 1 / (EARTH * Math.cos(b.lat * RAD) / 360);
  const upward = across * Math.cos(b.lat * RAD);
  // Boards face the person looking, whichever way the map is turned.
  const [cos, sin] = [Math.cos(cam.turn), Math.sin(cam.turn)];
  const at = (side, back) => [b.lon + (side * cos + back * sin) * across, b.lat + (back * cos - side * sin) * upward];
  const block = (a0, a1, d0, d1, low, high, c) => ({ type: 'Feature', properties: { low, high, c },
    geometry: { type: 'Polygon', coordinates: [[at(a0, d0), at(a1, d0), at(a1, d1), at(a0, d1), at(a0, d0)]] } });
  const lie = 1 - stand;
  const half = s.w / 2;
  const [d0, d1] = [lie * s.gap, lie * (s.gap + s.h) + stand * s.deep];
  const pole = (a) => block(a - s.pole / 2, a + s.pole / 2, stand * s.deep * 0.3, lie * s.gap + stand * s.deep * 0.7, 0, stand * (s.gap + s.rim) + lie * s.lift * 0.6, token('ink'));
  return [
    pole(-half * 0.56), pole(half * 0.56),
    block(-half, half, d0, d1, stand * s.gap, stand * (s.gap + s.h) + lie * s.lift, token('ink')),
    block(-half + s.rim, half - s.rim, d0 + lie * s.rim - stand * s.deep * 0.25, d1 - lie * s.rim - stand * s.deep * 0.5,
      stand * (s.gap + s.rim), stand * (s.gap + s.h - s.rim) + lie * s.lift * 1.8, color),
  ];
}

const points = (list) => ({ type: 'FeatureCollection', features: list });

/** Load MapLibre and draw the map. Throws if this browser cannot.
    `open(id)` is called when someone picks a board, `room()` says how much of the edges is covered. */
export async function makeMap(box, { boards, risks, openId, open, room, showAll }) {
  const [gl] = await Promise.all([import('/shared/map/maplibre-gl.mjs'), styleSheet('/shared/map/maplibre-gl.css')]);
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('No WebGL');
  gl.addProtocol('streets', streets);

  box.innerHTML = html`<div class="ground"></div><div class="pins" aria-hidden="true"></div>
    <div class="map-tools" role="group" aria-label="Map view">
      <div class="keys"><button type="button" data-map="in" aria-label="Zoom in" title="Zoom in">${own('plus')}</button>
        <button type="button" data-map="out" aria-label="Zoom out" title="Zoom out">${own('minus')}</button></div>
      <div class="keys"><button type="button" data-map="tilt"></button>
        <button type="button" data-map="north"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 30 30"><path d="M15 2l5.5 13h-11z" fill="var(--breaks_rule)"/><path d="M15 28l5.5-13h-11z" fill="var(--line)"/></svg></button></div>
    </div>
    <button class="btn small map-all" type="button" data-map="all">${own('all')}Show all boards</button>
    <p class="credit"><a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a>, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></p>
    <div class="tip" hidden></div>
    <div class="pick card" role="dialog" aria-label="Boards at this spot" hidden></div>`;
  const pins = $('.pins', box);
  const tip = $('.tip', box);
  const pick = $('.pick', box);
  const north = $('[data-map=north]', box);
  const tilt = $('[data-map=tilt]', box);

  /** Zoom towards the open board if it is in view, or else the middle of the part nothing covers. */
  function middle() {
    const s = spots.find((p) => p.b.id === now.openId);
    if (s && s.foot.x > 0 && s.foot.x < cam.w && s.foot.y > 0 && s.foot.y < cam.h) return [s.b.lon, s.b.lat];
    const edge = room();
    return map.unproject([(edge.left + cam.w - edge.right) / 2, (edge.top + cam.h - edge.bottom) / 2]);
  }

  const size = () => ({ w: box.clientWidth || 800, h: box.clientHeight || 600 });
  const away = (h) => h / 2 / Math.tan(36.87 * RAD / 2);

  /** The closest view that shows these boards in the part of the map that nothing covers. */
  function viewOf(list, { pitch = TILT, bearing = 0, closest = 14.5 } = {}) {
    const { w, h } = size();
    const edge = room();
    const free = { x: (edge.left + w - edge.right) / 2, y: (edge.top + h - edge.bottom) / 2, w: w - edge.left - edge.right, h: h - edge.top - edge.bottom };
    const cam = { lon: 80.23, lat: 13.04, zoom: 10.5, turn: bearing * RAD, tilt: pitch * RAD, w, h, away: away(h) };
    for (let i = 0; i < 24; i++) {
      const spots = list.map((b) => screen(cam, b.lon, b.lat));
      const [xs, ys] = [spots.map((p) => p.x), spots.map((p) => p.y)];
      // Room for the board itself, which stands above its spot.
      const [x0, x1, y0, y1] = [Math.min(...xs) - 28, Math.max(...xs) + 28, Math.min(...ys) - 64, Math.max(...ys) + 24];
      const fits = Math.min((free.w - 56) / Math.max(x1 - x0 - 56, 1), (free.h - 88) / Math.max(y1 - y0 - 88, 1));
      cam.zoom = clamp(cam.zoom + clamp(Math.log2(Math.max(fits, 0.01)), -1, 1) * 0.7, 9.5, closest);
      const world = 512 * 2 ** cam.zoom;
      const [right, down] = [(x0 + x1) / 2 - free.x, ((y0 + y1) / 2 - free.y) / Math.cos(cam.tilt)];
      const x = worldX(cam.lon) + (right * Math.cos(cam.turn) - down * Math.sin(cam.turn)) * 0.8 / world;
      const y = worldY(cam.lat) + (down * Math.cos(cam.turn) + right * Math.sin(cam.turn)) * 0.8 / world;
      cam.lon = x * 360 - 180;
      cam.lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
    }
    return { center: [cam.lon, cam.lat], zoom: cam.zoom, pitch, bearing };
  }

  const first = boards.find((b) => b.id === openId);
  const map = new gl.Map({
    container: $('.ground', box), style: mapStyle('streets://{z}/{x}/{y}', location.origin),
    ...(boards.length ? viewOf(first ? [first] : boards, { closest: first ? 14 : 14.5 }) : { center: [80.23, 13.04], zoom: 10.6, pitch: TILT }),
    minZoom: 9.5, maxZoom: 19, maxPitch: 60, attributionControl: false, fadeDuration: 150, renderWorldCopies: false,
    // Keep the middle of the map near Chennai.
    transformConstrain: (at, zoom) => ({ center: new gl.LngLat(clamp(at.lng, AREA.west, AREA.east), clamp(at.lat, AREA.south, AREA.north)), zoom: clamp(zoom, 9.5, 19) }),
    canvasContextAttributes: { antialias: true },
    locale: { 'Map.Title': 'Map of Chennai. Drag to move. The list of boards is on the All boards page' },
  });
  // Missing street pieces are normal with no internet. The city level stays on screen.
  map.on('error', ({ error, sourceId }) => { if (sourceId !== 'streets') console.error(error); });

  let now = { boards, risks, openId };
  let cam = cameraOf(map);
  let built = {};          // the camera that the billboards were last shaped for
  let spots = [];          // where each board is on screen
  const marks = new Map(); // board id to its round mark above the panel

  const level = (b) => now.risks?.[b.id]?.level;
  const stateOf = (b) => (level(b) === 'at_risk' ? 'wind_risk' : b.state);

  function drawBoards(always) {
    cam = cameraOf(map);
    if (!always && Math.abs(built.zoom - cam.zoom) < 0.01 && Math.abs(built.turn - cam.turn) < 0.01 && Math.abs(built.tilt - cam.tilt) < 0.01) return;
    if (!map.getSource('boards')) return;
    const stand = smooth(10, 30, cam.tilt / RAD);
    const pixel = metresPerPixel(cam.zoom, cam.lat);
    built = { ...cam, stand, pixel, sizes: new Map(now.boards.map((b) => [b.id, sizesAt(b, pixel, b.id === now.openId)])) };
    map.getSource('boards').setData(points(now.boards.flatMap((b) =>
      shapes(b, built.sizes.get(b.id), cam, stand, token(stateOf(b)) || token('unknown')))));
  }

  function drawSpots() {
    map.getSource('spots')?.setData(points(now.boards.map((b) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [b.lon, b.lat] },
      properties: { id: b.id, open: b.id === now.openId, level: level(b) ?? 'unknown', rank: b.id === now.openId ? 0 : level(b) === 'at_risk' ? 1 : 2 } }))));
    for (const [id, mark] of marks) if (!now.boards.some((b) => b.id === id)) { mark.remove(); marks.delete(id); }
    for (const b of now.boards) {
      if (!marks.has(b.id)) marks.set(b.id, pins.appendChild(document.createElement('div')));
      const mark = marks.get(b.id);
      const look = `pin${b.planned ? ' asked' : ''}${b.id === now.openId ? ' open' : ''}${level(b) === 'at_risk' ? ' risk' : ''}`;
      if (mark.className !== look) mark.className = look;
      const inside = String(html`${(level(b) === 'at_risk' || b.planned) && html`<i class="pulse"></i>`}<b>${raw(stateIcon(stateOf(b), 18))}
        ${b.tree_review && html`<span class="tree-mark">${raw(stateIcon('trees', 16))}</span>`}</b>`);
      if (mark.dataset.inside !== inside) { mark.dataset.inside = inside; mark.innerHTML = inside; }
    }
  }

  /** Move the marks with the map. Runs in the same frame as the map itself, so nothing lags. */
  function placeMarks() {
    cam = cameraOf(map);
    if (!built.sizes) return;
    const pixel = metresPerPixel(cam.zoom, cam.lat);
    const round = Math.max(ROUND_PX, ROUND_M / pixel);
    spots = now.boards.map((b) => {
      const s = built.sizes.get(b.id);
      if (!s) return null;
      const tall = (s.gap + s.h) / pixel;
      const foot = screen(cam, b.lon, b.lat);
      const top = screen(cam, b.lon, b.lat, (1 - built.stand) * tall + built.stand * s.deep / pixel, built.stand * tall);
      const mark = marks.get(b.id);
      const big = b.id === now.openId ? 22 : 16;
      const head = { x: top.x, y: top.y - big };
      const seen = foot.x > -80 && foot.x < cam.w + 80 && foot.y > -80 && head.y < cam.h + 40;
      mark.hidden = !seen;
      if (seen) {
        mark.style.transform = `translate(${foot.x.toFixed(1)}px,${foot.y.toFixed(1)}px)`;
        mark.style.setProperty('--up', `${(head.y - foot.y).toFixed(1)}px`);
        mark.style.setProperty('--aside', `${(head.x - foot.x).toFixed(1)}px`);
        mark.style.zIndex = Math.round(foot.y) + (b.id === now.openId ? 9000 : 0);
        if (b.planned) {
          mark.style.setProperty('--round', '22px');
          mark.style.setProperty('--flat', Math.cos(cam.tilt).toFixed(3));
        }
        if (level(b) === 'at_risk') {
          mark.style.setProperty('--round', `${(round * foot.near).toFixed(1)}px`);
          mark.firstElementChild.hidden = round > 320; // up close the pulse would fill the screen
          mark.style.setProperty('--flat', Math.cos(cam.tilt).toFixed(3));
        }
      }
      return { b, foot, head, half: Math.max(16, s.w / pixel * foot.near / 2) };
    }).filter(Boolean);
  }

  /** Boards under a point. Where several overlap, all of them. Otherwise the nearest one in reach. */
  function under({ x, y }, reach) {
    const inside = (s, extra) => Math.abs(x - s.foot.x) <= s.half + extra && y >= s.head.y - 14 - extra && y <= s.foot.y + extra;
    const exact = spots.filter((s) => inside(s, 0));
    const far = (s) => Math.hypot(x - s.foot.x, y - (s.foot.y + s.head.y) / 2);
    const near = exact.length ? exact : spots.filter((s) => inside(s, reach)).sort((a, b) => far(a) - far(b)).slice(0, 1);
    return near.sort((a, b) => b.foot.y - a.foot.y).map((s) => s.b);
  }

  function closePick() {
    const had = pick.contains(document.activeElement);
    pick.hidden = true;
    if (had) map.getCanvas().focus({ preventScroll: true });
  }
  function keepInside(part, { x, y }) {
    part.hidden = false;
    part.style.left = `${clamp(x - part.offsetWidth / 2, 12, box.clientWidth - part.offsetWidth - 12)}px`;
    part.style.top = `${clamp(y, 12, box.clientHeight - part.offsetHeight - 12)}px`;
  }

  map.on('click', ({ point }) => {
    closePick();
    const found = under(point, 12);
    if (!found.length) return;
    tip.hidden = true;
    if (found.length === 1) { open(found[0].id); return; }
    pick.innerHTML = html`<p class="strong">${found.length} boards here</p>${found.map((b) => html`
      <button type="button" data-pick="${b.id}">${raw(stateIcon(stateOf(b), 22))}<span><b>${b.id}</b><span class="soft">${b.street ?? b.zone_name}</span></span>${raw(icon('next', 18))}</button>`)}`;
    keepInside(pick, { x: point.x, y: point.y + 12 });
    $('button', pick).focus({ preventScroll: true });
  });
  if (matchMedia('(hover:hover)').matches) {
    let shown = '';
    map.on('mousemove', ({ point, originalEvent }) => {
      const found = originalEvent.buttons ? [] : under(point, 2);
      map.getCanvas().style.cursor = found.length ? 'pointer' : '';
      tip.hidden = !found.length || !pick.hidden;
      if (tip.hidden) return;
      const next = String(found.length > 1 ? html`<strong>${found.length} boards here</strong><span class="soft">Click to choose one</span>`
        : html`<strong>${found[0].id}</strong><span class="soft">${found[0].street ?? found[0].zone_name}</span>${stateTag(stateOf(found[0]))}`);
      if (next !== shown) { shown = next; tip.innerHTML = next; }
      const s = spots.find((p) => p.b === found[0]);
      tip.hidden = false;
      const above = s.head.y - tip.offsetHeight - 24;
      keepInside(tip, { x: s.foot.x, y: above > 12 ? above : s.foot.y + 26 });
    });
    map.getCanvas().addEventListener('mouseleave', () => { tip.hidden = true; });
  }
  map.on('movestart', () => { closePick(); tip.hidden = true; });

  function drawTools() {
    const flat = map.getPitch() < 12;
    tilt.textContent = flat ? '3D' : '2D';
    tilt.title = flat ? 'Tilt the map' : 'See the map from above';
    tilt.setAttribute('aria-label', tilt.title);
    const turn = Math.round((map.getBearing() + 360) % 360);
    north.firstElementChild.style.transform = `rotate(${-turn}deg)`;
    north.title = turn ? `Turned ${turn} degrees. Put north at the top` : 'North is at the top';
    north.setAttribute('aria-label', north.title);
    $('[data-map=in]', box).disabled = map.getZoom() >= 18.99;
    $('[data-map=out]', box).disabled = map.getZoom() <= 9.51;
  }
  box.addEventListener('click', (event) => {
    const picked = event.target.closest('[data-pick]');
    if (picked) { closePick(); open(picked.dataset.pick, event.detail === 0); return; }
    const what = event.target.closest('[data-map]')?.dataset.map;
    if (what === 'in' || what === 'out') map.easeTo({ zoom: map.getZoom() + (what === 'in' ? 1 : -1), around: middle(), duration: 250 });
    else if (what === 'tilt') map.easeTo({ pitch: map.getPitch() < 12 ? TILT : 0, duration: 400 });
    else if (what === 'north') map.easeTo({ bearing: 0, duration: 300 });
    else if (what === 'all') showAll();
  });
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !pick.hidden) { event.stopPropagation(); closePick(); }
  });

  const show = (list) => {
    if (list.length) map.easeTo({ ...viewOf(list, { pitch: map.getPitch() < 12 ? 0 : TILT }), duration: 700 });
  };
  /** Put a board in the middle of the free part of the map, and come closer if we are far. */
  function goTo(id) {
    const b = now.boards.find((x) => x.id === id);
    if (!b) return;
    const view = viewOf([b], { pitch: map.getPitch(), bearing: map.getBearing(), closest: Math.max(map.getZoom(), 14) });
    map.easeTo({ ...view, duration: 600 });
  }

  map.on('load', () => {
    const spotsLayer = (id, kind, paint) => map.addLayer({ id, type: 'circle', source: 'spots', filter: ['==', ['get', 'level'], kind],
      paint: { 'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map', 'circle-radius': roundRadius, ...paint } });
    const at = Math.log2(EARTH * Math.cos(13.04 * RAD) * ROUND_PX / (512 * ROUND_M)); // where 150 m is 30 px
    const roundRadius = ['interpolate', ['exponential', 2], ['zoom'], at, ROUND_PX, 20, ROUND_PX * 2 ** (20 - at)];
    // Greenery that satellites saw disappear near the open board.
    map.addSource('patch', { type: 'geojson', data: points(now.patch ?? []) });
    map.addLayer({ id: 'patch', type: 'fill', source: 'patch', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': token('trees'), 'fill-opacity': 0.3, 'fill-antialias': false } });
    map.addLayer({ id: 'patch edge', type: 'line', source: 'patch', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': token('trees'), 'line-width': 2.5 } });
    map.addSource('spots', { type: 'geojson', data: points([]) });
    map.addSource('boards', { type: 'geojson', data: points([]), tolerance: 0, maxzoom: 20, buffer: 64 });
    spotsLayer('round watch', 'watch', { 'circle-opacity': 0, 'circle-stroke-color': token('wind_risk'), 'circle-stroke-opacity': 0.55, 'circle-stroke-width': 1.5 });
    spotsLayer('round risk', 'at_risk', { 'circle-color': token('wind_risk'), 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.2, 17, 0.12], 'circle-stroke-color': token('wind_risk'), 'circle-stroke-width': 3 });
    map.addLayer({ id: 'shadows', type: 'circle', source: 'spots', paint: { 'circle-pitch-alignment': 'map', 'circle-color': token('ink'), 'circle-opacity': 0.24, 'circle-blur': 0.9,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 15, 17, 17] } });
    map.addLayer({ id: 'boards', type: 'fill-extrusion', source: 'boards', paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-base': ['get', 'low'], 'fill-extrusion-height': ['get', 'high'], 'fill-extrusion-vertical-gradient': false } });
    map.addImage('space', { width: 40, height: 64, data: new Uint8Array(40 * 64 * 4) });
    map.addLayer({ id: 'board names', type: 'symbol', source: 'spots', layout: {
      'symbol-sort-key': ['get', 'rank'],
      'text-field': ['step', ['zoom'], ['case', ['get', 'open'], ['get', 'id'], ''], 11.9, ['get', 'id']], 'text-font': ['bold'], 'text-size': 15,
      'text-anchor': 'top', 'text-offset': [0, 0.35], 'text-padding': 0 },
    paint: { 'text-color': token('ink'), 'text-halo-color': '#fffaf0', 'text-halo-width': 2 } });
    // An empty picture as large as a board, so that no name is written across one.
    map.addLayer({ id: 'board space', type: 'symbol', source: 'spots', layout: { 'icon-image': 'space', 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-padding': 0 } });
    drawSpots();
    drawBoards(true);
    placeMarks();
    drawTools();
    map.on('render', placeMarks);
    map.on('move', () => drawBoards());
    map.on('moveend', () => { drawBoards(); drawTools(); });
    map.on('zoom', drawTools);
    map.on('pitch', drawTools);
    map.on('rotate', drawTools);
  });

  return {
    /** New data. The view stays where it is. */
    set(next) {
      const opened = next.openId && next.openId !== now.openId;
      now = next;
      const patch = JSON.stringify(next.patch ?? []);
      if (map.getSource('patch') && patch !== this.patch) { this.patch = patch; map.getSource('patch').setData(points(next.patch ?? [])); }
      if (map.getSource('spots')) {
        const same = JSON.stringify([now.openId, now.boards.map((b) => [b.id, b.lat, b.lon, stateOf(b), level(b), b.certificate, b.tree_review?.status])]);
        if (same !== this.same) { this.same = same; drawSpots(); drawBoards(true); placeMarks(); }
      }
      if (opened) requestAnimationFrame(() => { map.resize(); goTo(now.openId); }); // after the panel has taken its room
    },
    /** Ask again for street pieces that were missing, for when the internet comes back. */
    retry() {
      const again = worthAnotherTry();
      if (again.length && map.getSource('streets')) map.refreshTiles('streets', again);
    },
    show: (ids) => show(now.boards.filter((b) => ids.includes(b.id))),
    resize: () => map.resize(),
    focus: () => map.getCanvas().focus({ preventScroll: true }),
    map,
  };
}

const styleSheet = (href) => new Promise((resolve, reject) => {
  const sheet = Object.assign(document.createElement('link'), { rel: 'stylesheet', href, onload: resolve, onerror: () => reject(new Error('The map could not load')) });
  document.head.prepend(sheet); // before ours, so ours wins
});
