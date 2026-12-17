// Solves the wind away from the page, so moving the camera stays smooth.
import { solve } from './flow.js';

onmessage = ({ data: { buildings, from } }) => {
  const f = solve(buildings, from);
  postMessage(f, [f.U.buffer, f.V.buffer, f.W.buffer, f.solid.buffer]);
};
