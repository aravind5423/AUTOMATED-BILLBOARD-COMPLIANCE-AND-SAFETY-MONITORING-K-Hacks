// A map to choose a place on. The pin stays in the middle and the map moves under it.
import { $, html, icon, raw } from '/shared/app.js';
import { mapStyle } from '/shared/map/style.js';
import { streets } from '/shared/map/tiles.js';

const BOUNDS = [[79.98, 12.75], [80.48, 13.35]];
const MINUS = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>';

/** Throws if this browser cannot draw the map. `moved` is called with the new place. */
export async function makeSpotMap(box, at, boards, moved) {
  const gl = await import('/shared/map/maplibre-gl.mjs');
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('No WebGL');
  const look = '/shared/map/maplibre-gl.css';
  if (!$(`link[href="${look}"]`)) {
    await new Promise((done) => document.head.prepend(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: look, onload: done, onerror: done })));
  }
  gl.addProtocol('streets', streets);
  box.innerHTML = String(html`<div class="ground"></div>
    <svg class="stake" aria-hidden="true" width="44" height="56" viewBox="0 0 44 56"><path d="M22 55C20 45 3 36 3 21a19 19 0 0 1 38 0c0 15-17 24-19 34z" fill="currentColor" stroke="#fff" stroke-width="2.5"/><circle cx="22" cy="21" r="7" fill="#fff"/></svg>
    <div class="keys"><button type="button" data-in aria-label="Zoom in">${raw(icon('plus'))}</button><button type="button" data-out aria-label="Zoom out">${raw(MINUS)}</button></div>
    <p class="credit"><a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></p>`);
  const map = new gl.Map({
    container: $('.ground', box), style: mapStyle('streets://{z}/{x}/{y}', location.origin), center: [at.lon, at.lat], zoom: at.zoom ?? 11,
    minZoom: 9.5, maxZoom: 19, maxBounds: BOUNDS, attributionControl: false, dragRotate: false, pitchWithRotate: false, fadeDuration: 150,
    locale: { 'Map.Title': 'Map of Chennai. Move it until the pin is on the place you want. Arrow keys work too' },
  });
  map.touchZoomRotate.disableRotation();
  map.on('error', ({ error, sourceId }) => { if (sourceId !== 'streets') console.error(error); });
  map.on('load', () => {
    map.addSource('boards', { type: 'geojson', data: { type: 'FeatureCollection', features: boards.map((b) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } })) } });
    map.addLayer({ id: 'boards', type: 'circle', source: 'boards', paint: { 'circle-radius': 6, 'circle-color': '#211a14', 'circle-stroke-color': '#fffaf0', 'circle-stroke-width': 2 } });
  });
  const tell = () => { const { lat, lng } = map.getCenter(); moved({ lat: Number(lat.toFixed(5)), lon: Number(lng.toFixed(5)), zoom: map.getZoom() }); };
  map.on('moveend', tell);
  $('[data-in]', box).onclick = () => map.zoomIn();
  $('[data-out]', box).onclick = () => map.zoomOut();
  return { goTo: ({ lat, lon }, zoom) => map.easeTo({ center: [lon, lat], zoom, duration: 600 }), map };
}
