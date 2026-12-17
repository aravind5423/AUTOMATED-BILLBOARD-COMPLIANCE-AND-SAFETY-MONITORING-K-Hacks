# Build plan

## What we are building

A billboard safety system for Chennai, with three interfaces on one shared record.

| Interface | Device | Job |
|---|---|---|
| Citizen | Phone | Check a billboard, then report it |
| Technician | Phone | Settle unclear cases by measuring from the ground |
| Corporation | Desktop | See every board, its risk and its history, and act |

Every check, visit and decision goes into that board's log.

## Chennai only

| Need | Chennai source |
|---|---|
| Size and site rules | Tamil Nadu Urban Local Bodies Rules, 2023, at Chennai's fee rates |
| Highway stretches inside the city | Ministry of Road Transport and Highways circular |
| Tree rules | Greater Chennai Corporation penalties and Green Committee permits |
| City and zone boundaries | OpenCity, 15 zones |
| Roads and bus shelters | OpenCity, with OpenStreetMap filling gaps |
| Building footprints and heights | OpenStreetMap and Google Open Buildings, cut to the city |
| Live wind | Open Meteo at each board's position |
| Storm replay | Cyclone Vardah, 12 December 2016 |
| Design wind speed | 50 m/s (180 km/h), the Indian Standard figure for Chennai |

* A location outside the city boundary gets "outside our area", not a result.
* Village rules are out of scope, so the empty rural rulebook will be removed.
* We have found no public list of registered boards. Ours are sample boards, labelled so.

## Order of work

Each step needs the ones in its "Needs" column. A gate is a point where we stop, run the
whole thing and fix it before going on.

### Stage 1. Shared base

| Step | Commit | Needs | Done when |
|---|---|---|---|
| 1 | `docs`: scope and order of work | | The team agrees |
| 2 | `feat(chennai)`: boundary, zones, roads, shelters | 1 | A point returns its zone and road |
| 3 | `feat(registry)`: boards, reports, visits, logs | 2 | A board shows its history |
| 4 | `feat(measure)`: five taps to size, gap and lean | 1 | Correct on simulated photos |
| 5 | `feat(match)`: board type, nearest board, temporary IDs | 3, 4 | Unregistered boards are caught |

### Stage 2. Three interfaces

| Step | Commit | Needs | Done when |
|---|---|---|---|
| 6 | `feat(citizen)`: check and report, faces blurred | 5 | A phone sends a report |
| 7 | `feat(corporation)`: map, queue, board page | 3 | The report appears on the map |
| 8 | `feat(technician)`: jobs, measuring, checklist | 5, 7 | A visit updates the log |

**Gate A. The core loop.** Citizen reports, technician measures, corporation decides.

### Stage 3. Wind over Chennai

| Step | Commit | Needs | Done when |
|---|---|---|---|
| 9 | `feat(weather)`: gusts, Vardah replay, boards at risk | 7 | Boards change colour on the map |
| 10 | `feat(locality)`: real streets and buildings, 150 m | 2, 3 | The demo street is recognisable |
| 11 | `feat(flow)`: wind around them, 8 directions saved | 10 | Open ground check passes |
| 12 | `feat(viewer)`: look around, replay, fall zone | 11 | Smooth on the demo laptop |

**Gate B. The simulation.** Click a board on the map and watch wind hit it on its own street.

### Stage 4. Deeper checks

| Step | Commit | Needs | Done when |
|---|---|---|---|
| 13 | `feat(identify)`: read the licence number | 5 | Works on real licence panels |
| 14 | `feat(foliage)`: greenery before and after | 8 | A cut tree is flagged |
| 15 | `feat(health)`: AI suggests damage, a person confirms | 6 | Tested on real photos |
| 16 | `feat(notice)`: draft notice, deadlines, removal proof | 7, 8 | A notice downloads |

### Stage 5. Make it dependable

| Step | Commit | Needs | Done when |
|---|---|---|---|
| 17 | `test`: real boards, offline run, full rehearsal | all | Three clean runs in a row |
| 18 | `feat(permits)`: placement requests | 17 | Only if everything else is done |

## Why this order

* Registry and measurement come first because all three interfaces read from them.
* The core loop comes before the simulation because it answers the problem statement.
* Weather comes before the street simulation because it works without it.
* Licence reading comes later because location already identifies most boards.

## What can run side by side

| Track | Steps |
|---|---|
| A. Data and checks | 2, 3, 5, then 13 |
| B. Measurement and phones | 4, 6, 8, then 14 and 15 |
| C. Corporation desktop | 7, 9, then 16 |
| D. Simulation | 10, 11, 12 (can start once 3 is in) |

If time runs short, drop from the bottom: 18, 15, 14, 13. Never drop a gate.

## The simulation viewer

Anyone at the dashboard can explore it, so the camera is a feature in its own right.

* **Move freely.** Zoom from the whole 150 m area down to the board. Rotate, tilt and pan.
* **Jump to a view.** Overview, top down, street level, driver approaching, side on, close up.
* **Control time.** Play, pause, slow motion and step back through the fall.
* **Control wind.** Speed, direction, live forecast or Vardah replay.
* **Choose layers.** Wind streams, speed colours, fall zone, legal size, buildings.
* **Never get lost.** A reset button, a north arrow and a scale bar.
* The camera stops at the ground and at the edge of the area.
* Changing the view never restarts the simulation.

## Rules we keep to

* Say "does not match the record", not "illegal". An officer makes that call.
* Say "no visible problem", not "safe".
* Nearby buildings never lower a wind warning.
* Anything not checked shows as unknown.
* Sample data is always labelled.

## Commit habits

* One idea per commit. Prefix with `feat`, `fix`, `docs`, `test` or `chore`.
* Tests pass before every push to `main`.
* Work on a short branch when touching someone else's part.
