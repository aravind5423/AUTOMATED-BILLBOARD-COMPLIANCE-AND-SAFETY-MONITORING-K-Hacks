# Architecture

```
citizen ──> check ──┬─> measure ─> rules ──┐
                    ├─> match ─> register ─┼─> answer ──> report ──> job
                    └─> damage ────────────┘                          │
                                                                      v
corporation <── board page <── log <── visit <── measure, checklist <── technician
     │              │
 decision       physics and fees ──> 3D wind tunnel
```

## The contract

Each check is in `inspect.py`. It is the only place that changes a board, so the log is complete.
Requests for a new board live in `permits.py`. A granted one adds a board to the register, with its first log entry.

For the law and the wind, everything meets at one object, `Observation` in `backend/hoarding/models.py`. Vision
produces it. Rules, physics and the 3D view consume it. Agree changes with the team first.

```json
{
  "kind": "hoarding",
  "zone": "urban",
  "width_m":  {"value": 15.0, "sigma": 0.4},
  "height_m": {"value": 9.0,  "sigma": 0.3},
  "clear_m":  {"value": 3.0,  "sigma": 0.2},
  "road_width_m": 32,
  "site": "private_land",
  "facts": {"double_decker": false, "licence_displayed": null},
  "certificate": {"width_m": 12, "height_m": 6, "clear_m": 3, "design_wind_kmh": 180}
}
```

* `sigma` is the standard deviation: the true value is within one sigma about 68% of the time.
* `clear_m` is the gap between the ground and the bottom edge.
* `null` means nobody checked. It is never treated as a pass.

## Decisions

**Rules are data, not model output.** A language model can help draft a rule, but a person
checks it against the gazette and plain code gives the verdict. The same board always gets
the same answer.

**Size limits use probability.** A board measured at 12.3 m against a 12 m limit may be
legal if the error is 0.5 m. We call a violation only at 95% confidence. Between 85% and
95% we ask for a closer measurement. Legal boards are usually built right up to the limit, so
a lower bar would send technicians to boards with nothing wrong.

**Failure speed compares two boards.** Wind force grows with the square of wind speed. The
tipping load is that force times the height of the board's centre:

```
tipping load  =  k * V^2 * width * height * (gap + height / 2)
```

A stability certificate says the base survives one load. We find the wind speed at which
the measured board creates that same load. The constant `k` cancels, so we never guess it.

This ignores safety margins in the original design, gust dynamics, the frame and the soil.
Extra safety margin would make the true failure speed higher. Decay would make it lower.

**One process, one laptop.** FastAPI serves the API and the pages, and SQLite holds the
register. The pages are plain HTML, CSS and JavaScript with no build step.
