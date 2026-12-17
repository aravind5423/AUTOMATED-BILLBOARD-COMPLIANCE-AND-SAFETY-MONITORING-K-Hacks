# Build plan

## The pitch in one line

A phone photo tells an officer which billboard will fall, at what wind speed, onto whom,
and which clause it breaks.

## What must work live

One unbroken path. Anything not on it waits.

1. Upload a billboard photo.
2. Get width, height and gap below the board, each with an error margin.
3. See findings, each with its clause number.
4. The same board appears in the 3D wind tunnel.
5. The user raises the wind and it falls at the predicted speed.
6. Export a draft notice.

## Why it is worth building

| Question | Our answer |
|---|---|
| What is new? | Failure wind speed from a photo, not just "oversized" |
| Who does it protect? | People in the fall zone. The Ghatkopar replay shows the stakes |
| Why would a city pay? | It finds licence fees lost on undeclared area, in rupees |
| Can a city run it? | One laptop, no paid service |

## Who owns what

Written for four people. With three, merge C into A. With two, also merge D into B.

| Role | Owns | Folder |
|---|---|---|
| A. Vision | Photo to measurements | `backend/hoarding/measure.py` |
| B. 3D | Wind tunnel, loading a measured board | `web/` |
| C. Backend | API, rules, notice export, saved inspections | `backend/` |
| D. Field data | Test photos, hand measurements, error report | `docs/` |

## Phases

Each phase ends with something that runs. Do not start the next one until it does.

| Phase | Build | Done when |
|---|---|---|
| 0. Base | Rules, failure speed, API, wind tunnel | Typed sizes give findings and a collapse |
| 1. Measure | Photo to size with tapped corners and a known distance | One real photo gives a size |
| 2. **Join** | Photo result opens in the wind tunnel | Photo to collapse with no typing |
| 3. Act | Draft notice, saved inspections, map by risk | A notice downloads |
| 4. Wow | One stretch feature, chosen from the list below | It works or it is cut |
| 5. Harden | Fix, test offline, measure our real error | Three clean runs in a row |

Phase 2 matters most. Phases 3 and 4 wait until the path is joined.

## Measurement: simple first

**First version.** The user taps the four corners and enters the distance to the board.
The tapped corners correct for viewing angle. Distance and the camera's focal length give
the size. This is geometry, so when it is wrong we can see why.

**Then, if time allows.** A segmentation model finds the corners, and a depth model
estimates the distance. Keep the taps as a fallback.

**Always.** Report an error margin. Measure real boards by hand and quote our true error.

## Stretch features, in order

1. Live gust forecast beside the failure speed
2. Shake test: sway frequency from a 20 second tripod video
3. Legal size drawn over the live camera view
4. City map coloured by risk

## Not building

Sign in, citizen reward points, blockchain, a chatbot, training our own detector.

## Risks

| Risk | Answer |
|---|---|
| Measurement is wrong | Tapped corners, error margin, typed size as last resort |
| No internet | 3D library is in the repo. Cache one location for the map |
| "Is the physics real?" | Show the formula, the Ghatkopar check and the limits |
| Wrong legal claim | Every rule carries its clause and source. Unknown stays unknown |
| Merge conflicts | One owner per folder, small commits |

## Commit habits

* One idea per commit. Prefix with `feat`, `fix`, `docs`, `test` or `chore`.
* Tests pass before every push to `main`.
* Work on a short branch when touching someone else's folder.
