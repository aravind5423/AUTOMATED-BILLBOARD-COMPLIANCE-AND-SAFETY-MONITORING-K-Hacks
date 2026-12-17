# Automated billboard compliance and safety monitoring

A billboard (a "hoarding" in Indian law) safety system for Chennai. Citizens check and report
boards, technicians measure them from the ground, and the corporation decides.

Every check answers three questions:

1. **Is it legal?** Each finding names the exact clause of the Tamil Nadu rules.
2. **When does it fall?** The wind speed at which its base is expected to give way.
3. **Who is underneath?** The area it would land on.

## Try it in a browser

[Open in GitHub Codespaces](https://codespaces.new/aravind5423/AUTOMATED-BILLBOARD-COMPLIANCE-AND-SAFETY-MONITORING-K-Hacks), press
**Create codespace** and wait for the app to open. Keep the port private, because there is no sign in yet.

## Run it

Needs Python 3.11 or newer.

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn hoarding.server:app --reload
```

| Open | What it is |
|---|---|
| http://localhost:8000 | Front page with links to everything |
| http://localhost:8000/citizen/ | Citizen app, made for a phone |
| http://localhost:8000/request/ | Ask for permission to put up a new board |
| http://localhost:8000/technician/ | Technician app, made for a phone |
| http://localhost:8000/corporation/ | Corporation dashboard, made for a desktop |
| http://localhost:8000/simulation/ | Street simulation of any board |
| http://localhost:8000/tunnel/ | Wind tunnel on an invented street, with the Ghatkopar replay |
| http://localhost:8000/docs | API, with a form to try each call |

The register starts with 18 made up boards and two made up requests, marked as samples. It is kept in `data/`. Delete
that folder to start again.

**The first start** downloads a 41 MB model that finds boards and trees in photos, and keeps it in `data/models`.
Until it is there, people mark the corners by hand. After an update, run `pip install -r requirements.txt`
again, because new parts may need new packages.

**On a real phone** the browser only shares its location over a secure link. Run
`cloudflared tunnel --url http://localhost:8000` and open the address it prints. There is no
sign in yet, so share that address only with your team and stop the tunnel afterwards.

**Without internet**, once that model is in place, everything works except the live forecast, the street level part of the city map
and the streets of boards and requests outside the sample.

Run the tests with `python -m pytest` from `backend`, and `node --test web/tests/*.mjs` for the simulation.

## Run a potential accident scenario

Open a board on the dashboard and choose **Simulate this street**. The 18 seeded pins are
fictional, including their sizes and certificates. Roads and building outlines come from
OpenStreetMap. A pin does not verify that an actual sign is standing there.

1. Pick a storm, such as the forecast peak, or set the strongest gust and rainfall yourself. Turn the
   compass to choose where the wind comes from. Rain affects the scene and report. Base strength is
   a separate input.
2. Check the dimensions and structure. The viewer uses a photo measurement if available,
   then licence dimensions, then an example. A technician can record a ground mounted frame,
   true bearing and optional mass from drawings under **Structure for simulation** on a visit.
   The latest recorded survey supplies these defaults. Changes in the viewer are temporary.
3. Choose **Run the storm**, pause or scrub the replay, then **View report**. Download a
   self contained HTML file or use **Print or save PDF**. Changing an input retires the report.

Try the [Anna Salai vehicle scenario](http://localhost:8000/simulation/?board=TEY%200142&gust=220&from=161&rain=14&at=2026-12-18T15:00)
on an unchanged sample register. This extreme custom projection uses a 220 km/h gust from
161° and 14 mm of precipitation in an hour. These links set weather only. The current board
record supplies the structure. For a ground impact, select KOD 0057 and **Very severe cyclone**.

The report estimates motion up to the first modeled contact. Traffic is synthetic.
The estimates support inspection planning and cannot certify safety or establish actual loss.
See [the model and limitations](docs/PLAN.md#the-street-simulation).

## Try a request for a new board

1. Open [the request page](http://localhost:8000/request/), choose a place and send a plan. Keep the code.
   The page suggests the largest board allowed there and checks every change as you type.
2. On the dashboard a blue ping shows the request. Open it and choose **Simulate before granting**. The
   suggested storms for that zone are ready to pick. Choose **Run the storm**, then **Attach to request**.
3. Back in the request, choose **Grant permission**, **Ask for changes** or **Refuse**.
4. Enter the code under **Follow a request you sent** to read the answer and the report.

Two sample requests are waiting, and both work offline. NVADAP4 on 100 Feet Road follows the rules and
stands. NPARKT7 at Panagal Park in T Nagar is too big, too high and falls in the cyclone test.
**Area guide** on the dashboard lists suggested limits and tests for all 15 zones.

## Temporary demo controls

In the isolated rehearsal below, use **Delete** on any corporation list row or open a
map pin and choose **Delete**. Confirm to hide the board across the running demo, including
its open jobs and simulation entry. Refresh other tabs to see the change. Use **All boards**
to restore an individual board, or restart the server to restore all of them. Records,
photos, reports and inspection history stay saved. This action does not certify removal.

The normal server has these controls disabled. To reuse an isolated demo register, set
`HOARDING_DATA` to its folder and `HOARDING_DEMO=1` before starting a single local server.

## Rehearse the photo checks

From `backend`, run `python -m tests.evidence_demo` instead of the usual server command.
Each run creates a fresh sample register in `data/demo-*` and prints the folder with the drawn
street views. The regular register stays unchanged.

* [TON 0021](http://localhost:8000/corporation/#today/board-TON%200021) has an open tree review.
  Compare the views, check the map filter and record a reason to finish the review.
* [KOD 0057](http://localhost:8000/corporation/#notices/board-KOD%200057) has a notice and an
  approved reference. Select **Verify removal** and try `3-wrong-street.jpg`, then
  `2-board-removed.jpg`. Confirm only the matching view.

## Try a draft notice

Open [sample KOD 0057](http://localhost:8000/corporation/#today/board-KOD%200057) on a fresh
register and choose **Download draft notice (PDF)**. The download leaves the record unchanged.
The PDF is for officer review. It excludes staff notes, report text and contact details.

After sending a notice outside the app, choose **Record a notice as sent**. In **Notices**,
choose **Record delivery** and enter the date on the proof of receipt. Older records keep
their sent date and wait for confirmation. For licensed hoardings the server calculates
the reply date in Chennai time. Other notices have no automatic reply date.

For removal, open a board with a notice. Choose **Approve a reference photo** and mark the
four board corners clockwise from the top left. Save the outline, then choose **Verify removal**.
Use a new photo from the same viewpoint. Look at both images before you confirm. The comparison
checks landmarks and visible changes. It cannot prove when a photo was taken or detect every
obstruction. An unmatched view leaves the case open.

## Compare nearby trees

1. Send a technician to a board. On the phone, take a photo, mark the board and open the **Trees**
   step. The trees are outlined. Tap one that was missed, or tap a wrong outline to remove it. This
   visit is the first record.
2. Visit the same board again. The phone shows the earlier photo so the new one is taken from the
   same spot. The **Trees** step then lines up both photos and asks about each tree that looks different.
3. On the dashboard, open the board. **Trees** shows a slider, each tree, the strongest gust between
   the photos and the next check date. **Complete tree review** requires a staff note.

A review opens only when trees close to the board were lost and the others were not. Public photos of
the same view are compared too, and can only ask for a visit. The photos show what changed. They
cannot show who did it. Try it without a camera in **Rehearse the photo checks** above.

## Where things live

| Path | Purpose |
|---|---|
| `backend/hoarding/rulebooks/` | The law as data, one file per kind of board, with sources |
| `backend/hoarding/rules.py` | Checks a billboard against a rulebook |
| `backend/hoarding/measure.py` | Size, gap and lean from five points on a photo |
| `backend/hoarding/outline.py` | Finds the board in a photo |
| `backend/hoarding/match.py` | Finds which registered board a photo shows |
| `backend/hoarding/inspect.py` | What each check, report, visit and decision does |
| `backend/hoarding/notice.py` | Draft PDF from a single visit or citizen check |
| `backend/hoarding/compare.py` | Match site photos, check removal and compare greenery |
| `backend/hoarding/trees.py` | Outlines trees in a photo and compares them one by one later |
| `backend/hoarding/satellite.py` | Greenery lost near a board, from free satellite images |
| `backend/hoarding/physics.py` | Failure wind speed and fall zone |
| `backend/hoarding/wind.py` | Forecast, alerts and practice storms |
| `backend/hoarding/advice.py` | Suggested limits and tests for a spot or a zone |
| `backend/hoarding/permits.py` | Requests for a new board, from sending to the answer |
| `backend/hoarding/streets.py` | Real surroundings of a board |
| `backend/hoarding/tiles.py` | Background map of Chennai |
| `backend/hoarding/data/` | Stored map data, with sources and licences |
| `backend/hoarding/fees.py` | Licence fee lost to undeclared area |
| `backend/hoarding/api.py` | Web API that joins them up |
| `web/` | The pages. `shared/` holds the look, icons and tapping tool |
| `docs/PLAN.md` | What we build, in what order, and who owns it |
| `docs/DESIGN.md` | How screens look and behave, and why |
| `docs/ARCHITECTURE.md` | How the parts fit and the data they exchange |

## Limits

The failure speed is a screening estimate for deciding what to inspect first. It cannot
see the foundation and does not replace a structural engineer. Legal findings are leads
for an officer to confirm, not rulings.
