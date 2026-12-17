// Fetches pieces of the map from our own server, and stops asking when it has none.
// City level is stored on the server. Street level comes from the internet through it, so with
// no connection every request would fail. One failed try is enough to know that.

const STORED = { from: 9, to: 11, west: 80, south: 12.75, east: 80.5, north: 13.4 };
const REST = 120000; // wait this long before trying street level again

const column = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const row = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const stored = ({ z, x, y }) => z >= STORED.from && z <= STORED.to && x >= column(STORED.west, z) && x <= column(STORED.east, z)
  && y >= row(STORED.north, z) && y <= row(STORED.south, z);

let restUntil = 0;
let test = null;          // the one request that finds out whether street level can be had
let online = false;
const missing = new Map(); // pieces we went without

async function read(path, signal) {
  const reply = await fetch(path, { signal });
  if (!reply.ok) throw new Error('No map here');
  return { data: await reply.arrayBuffer() };
}

/** For addProtocol. Addresses look like streets://12/2961/1897. */
export async function streets({ url }, { signal }) {
  const [z, x, y] = url.split('/').slice(-3).map(Number);
  const path = `/api/tiles/${z}/${x}/${y}`;
  if (stored({ z, x, y })) return read(path, signal);
  while (test) await test;
  try {
    if (Date.now() < restUntil) throw new Error('No map here');
    if (online) return await read(path, signal);
    // The test is not cancelled when the map moves on, because others wait for its answer.
    const reply = read(path);
    test = reply.then(() => { online = true; }, () => { restUntil = Date.now() + REST; }).finally(() => { test = null; });
    return await reply;
  } catch (e) {
    if (!signal.aborted) {
      online = false; // so the next one tests again
      missing.set(path, { z, x, y });
    }
    throw e;
  }
}

/** The pieces we went without, once it is time to ask for them again. */
export function worthAnotherTry() {
  if (!missing.size || Date.now() < restUntil) return [];
  const again = [...missing.values()];
  missing.clear();
  return again;
}
