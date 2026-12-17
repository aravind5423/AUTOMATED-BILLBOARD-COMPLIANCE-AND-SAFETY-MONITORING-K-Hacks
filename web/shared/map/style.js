// How the map of Chennai looks: pale land, calm water, quiet roads, so the boards stand out.
// Pieces come from our own server in the OpenMapTiles layout, https://openmaptiles.org/schema/

const LAND = '#f6f0e2';
const SEA = '#b4d6e4';
const GREEN = '#d3e2b8';
const ROAD = '#fffdf8';
const INK = '#211a14';
const SOFT = '#6b5d4e';
const WATER_WORDS = '#3f7286';

/** A value that changes with zoom: grow(10, 1, 14, 4) is 1 at zoom 10 and 4 at zoom 14. */
const grow = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const among = (...kinds) => ['match', ['get', 'class'], kinds, true, false];
const all = (...tests) => ['all', ...tests];

// English names, or the local name in our letters. "Padi, Chennai" becomes "Padi".
const NAME = ['let', 'n', ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ''],
  ['case', ['in', ', ', ['var', 'n']], ['slice', ['var', 'n'], 0, ['index-of', ', ', ['var', 'n']]], ['var', 'n']]];

const fill = (id, layer, color, extra = {}) =>
  ({ id, type: 'fill', source: 'streets', 'source-layer': layer, paint: { 'fill-color': color }, ...extra });

/** A road is a pale line on a slightly wider, darker one. */
function road(id, kinds, minzoom, width, edge, color = ROAD) {
  const base = { type: 'line', source: 'streets', 'source-layer': 'transportation', minzoom, filter: among(...kinds),
    layout: { 'line-cap': 'round', 'line-join': 'round' } };
  const wider = width.map((v, i) => (i % 2 ? v + 1.6 : v));
  return [
    { ...base, id: `${id} edge`, paint: { 'line-color': edge, 'line-width': grow(...wider) } },
    { ...base, id, paint: { 'line-color': color, 'line-width': grow(...width) } },
  ];
}

function words(id, layer, minzoom, filter, size, paint = {}, layout = {}) {
  return { id, type: 'symbol', source: 'streets', 'source-layer': layer, minzoom, filter,
    layout: { 'text-field': NAME, 'text-font': ['medium'], 'text-size': size, 'text-max-width': 7, 'text-padding': 10, ...layout },
    paint: { 'text-color': SOFT, 'text-halo-color': LAND, 'text-halo-width': 1.6, ...paint } };
}

// Edges first and then fills, so roads join up where they cross.
const ROADS = [
  road('small roads', ['minor', 'service', 'busway'], 13, [13, 0.8, 15, 4, 17, 11], '#e8dfcc'),
  road('side roads', ['tertiary'], 11, [11, 0.5, 14, 4, 17, 15], '#e4d9c3'),
  road('second roads', ['secondary'], 9, [9, 0.5, 11, 1.2, 14, 5.5, 17, 19], '#decfb3'),
  road('main roads', ['primary', 'trunk', 'motorway'], 8, [9, 0.9, 11, 2.2, 14, 7.5, 17, 24], '#d3bf9a', '#fff6e2'),
];

/** The whole style. `tiles` is where the pieces come from and `here` is this site's address. */
export const mapStyle = (tiles, here) => ({
  version: 8,
  glyphs: `${here}/shared/map/glyphs/{fontstack}/{range}.pbf`,
  light: { anchor: 'viewport', position: [1.4, 205, 45], color: '#ffffff', intensity: 0.28 },
  sources: {
    streets: { type: 'vector', tiles: [tiles], minzoom: 9, maxzoom: 14, bounds: [79.8, 12.6, 80.6, 13.5] },
    // Open water beyond the last piece of map, and its name.
    sea: { type: 'geojson', data: { type: 'Polygon', coordinates: [[[80.5, 10], [90, 10], [90, 16], [80.5, 16], [80.5, 10]]] } },
    bay: { type: 'geojson', data: { type: 'Point', coordinates: [80.365, 13.03] } },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': LAND } },
    fill('fields', 'landcover', '#efeacb', { filter: among('farmland') }),
    fill('grass', 'landcover', '#e2e8c6', { filter: among('grass') }),
    fill('wetland', 'landcover', '#d9e5d2', { filter: among('wetland') }),
    fill('woods', 'landcover', GREEN, { filter: among('wood') }),
    fill('parks', 'park', GREEN, { paint: { 'fill-color': GREEN, 'fill-opacity': 0.8 } }),
    fill('sand', 'landcover', '#f5e6bf', { filter: among('sand') }),
    { id: 'open sea', type: 'fill', source: 'sea', paint: { 'fill-color': SEA } },
    fill('water', 'water', SEA),
    { id: 'rivers', type: 'line', source: 'streets', 'source-layer': 'waterway', paint: { 'line-color': SEA, 'line-width': grow(9, 0.8, 14, 4) } },
    { id: 'rail', type: 'line', source: 'streets', 'source-layer': 'transportation', minzoom: 11, filter: among('rail', 'transit'),
      paint: { 'line-color': '#cfc3ac', 'line-width': grow(11, 0.8, 16, 2.4) } },
    ...ROADS.map(([edge]) => edge), ...ROADS.map(([, top]) => top),
    { id: 'buildings', type: 'fill-extrusion', source: 'streets', 'source-layer': 'building', minzoom: 13,
      paint: { 'fill-extrusion-color': '#efe6d4',
        // Low, plain blocks that rise as you come closer.
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.2, 0, 14.5, ['min', ['coalesce', ['get', 'render_height'], 6], 45]],
        'fill-extrusion-vertical-gradient': true } },

    words('road names', 'transportation_name', 13, among('motorway', 'trunk', 'primary', 'secondary', 'tertiary'), grow(13, 14, 17, 16), {},
      { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-max-angle': 30 }),
    words('small places', 'place', 12.5, all(among('suburb', 'quarter', 'neighbourhood', 'village'), ['has', 'name:en'], ['>', ['get', 'rank'], 14]), 15, {},
      { 'symbol-sort-key': ['get', 'rank'] }),
    words('places', 'place', 11.2, all(among('suburb'), ['has', 'name:en'], ['<=', ['get', 'rank'], 14]), 15, {}, { 'symbol-sort-key': ['get', 'rank'] }),
    words('towns', 'place', 10, all(among('city', 'town'), ['>', ['get', 'rank'], 4]), grow(10, 15, 14, 18), { 'text-color': '#5a4d40' }, { 'symbol-sort-key': ['get', 'rank'] }),
    words('water names', 'water_name', 10, true, 15, { 'text-color': WATER_WORDS, 'text-halo-color': SEA }),
    { id: 'bay name', type: 'symbol', source: 'bay', layout: { 'text-field': 'Bay of Bengal', 'text-font': ['medium'], 'text-size': 17, 'text-letter-spacing': 0.08, 'text-max-width': 5 },
      paint: { 'text-color': WATER_WORDS, 'text-halo-color': SEA, 'text-halo-width': 1 } },
    words('city', 'place', 9, all(among('city'), ['<=', ['get', 'rank'], 4]), grow(9, 20, 12, 26), { 'text-color': INK, 'text-halo-width': 2 }, { 'text-font': ['bold'], visibility: 'visible' }),
  ],
});
