# Build plan

This is the working plan. When a decision changes, change this file in the same commit and
add a line to the change log at the end.

**Contents:** [What we are building](#what-we-are-building) ·
[Interfaces](#the-three-interfaces) · [Chennai only](#chennai-only) ·
[Design rules](#design-rules) ·
[How the key parts work](#how-the-key-parts-work) · [Order of work](#order-of-work) ·
[Source tech](#source-tech) · [Open questions](#open-questions) · [Change log](#change-log)

## What we are building

A billboard safety system for Chennai. Three interfaces share one record of every board.

1. A citizen checks a board and reports it.
2. The system compares it with the register and the law.
3. If the answer is unclear, a technician measures it from the ground.
4. The corporation decides, and every step goes into that board's log.

The corporation already maps hoardings. [Its field teams photograph and geotag them in an app
called GCC GIS](https://www.dtnext.in/news/chennai/chennai-corporation-finds-265-unlicensed-hoardings-across-city-pulls-down-90).
A map with pins is not new. What we add is measurement, wind risk, tree checks and citizens.

### Already built

| Part | Where |
|---|---|
| Citizen app: photo, size, damage, answer, report, tracking | `web/citizen/` |
| Technician app: jobs, directions, measuring, checklist, sending later without a signal | `web/technician/` |
| Corporation dashboard: today's list, register, board page, decisions, notices | `web/corporation/` |
| Shared look, icons and the photo tapping tool | `web/shared/`, with reasons in [DESIGN.md](DESIGN.md) |
| Chennai's zones and wards | `backend/hoarding/chennai.py` |
| Register of boards, reports, jobs, visits and logs | `backend/hoarding/store.py` |
| Size, gap and lean from five taps | `backend/hoarding/measure.py` |
| Finding the board in a photo | `backend/hoarding/outline.py`, `web/shared/outline.js` |
| Matching a photo to a registered board | `backend/hoarding/match.py` |
| Rule checks with clause numbers | `backend/hoarding/rules.py` |
| Failure wind speed and fall zone | `backend/hoarding/physics.py` |
| Licence fee lost on undeclared area | `backend/hoarding/fees.py` |
| What each check, report, visit and decision does | `backend/hoarding/inspect.py` |
| Show cause drafts for licensed hoardings | `backend/hoarding/notice.py` |
| API for the three interfaces | `backend/hoarding/api.py` |
| Real streets around every sample board, from OpenStreetMap and Google heights | `backend/hoarding/streets.py` |
| Trees: outlines, comparison, pattern and check dates | `backend/hoarding/trees.py`, `web/shared/trees.js` |
| Forecast checked every 15 minutes, boards at risk flagged, practice storms | `backend/hoarding/wind.py` |
| City map with small 3D boards, risk areas in red, alert banner, practice storms | `web/corporation/map.js`, `wind.js` |
| Background map of Chennai that works offline | `backend/hoarding/tiles.py` |
| Street simulation: wind around real buildings, storms, the fall | `web/simulation/` |
| Suggested limits and tests for any spot and every zone | `backend/hoarding/advice.py` |
| Requests for a new board: checks, reports, answers | `backend/hoarding/permits.py` |
| Public request page, with a map to choose the place | `web/request/` |
| Request pings, request panel and area guide on the dashboard | `web/corporation/requests.js`, `areas.js` |
| First wind tunnel on an invented street, with the Ghatkopar replay | `web/tunnel/` |

## The three interfaces

### Citizen, on a phone

* **Check.** Take a photo, share the location and tap the foot of the pole. The corners are found for
  you. The phone remembers the person's height.
  * Size, against both the licence and the law. A licensed board can still break the law.
  * Place: is a board registered here, and is the site allowed?
  * Health: torn, rusted, leaning or loose.
* **Report.** One tap sends the result. The citizen can then follow its status.
* **A compliant board reaches the corporation once.** The first time anyone finds it compliant, that
  goes into the board's history. Later compliant checks only tell the person.
* Compliant means registered, measured, within its licence and with no damage marked. A phone photo
  never clears a board that a technician has found to break a rule.
* If something is hanging loose, skip the check and say "Keep away and call 1913".
* Faces and number plates are blurred where we can find them, as soon as a check is made.
* A limit of 20 reports an hour from one connection discourages fakes.

### Corporation, on a desktop

* Map of Chennai with a marker for each state: registered, unregistered, in violation, waiting
  for a technician, at wind risk, tree flag.
* Page for each board: licence, measurements, photos, last technician visit, full log.
* Report queue, duplicates merged, riskiest first.
* Wind layer and tree layer.
* 3D simulation, opened from any board.
* Licence expiry, notice deadlines and lost fees.

### Technician, on a phone

* Job list with directions and the reason for each job.
* Measure from the ground, fill in a checklist, submit. The board's log updates itself.
* Works with no signal and sends later.

A job is created when:

* the size is too close to the limit to call
* no registered board matches
* there is a tree flag or a lean
* reports disagree

### Requests for a new board, on a phone or desktop

Anyone can ask: an individual, an agency or another organisation.

1. They move a map until the pin is on the place. A place on a road, on a building or in water is
   turned down at once.
2. The page shows what is allowed there and fills in a board that fits. Every change is checked
   straight away against the same rules the officer uses.
3. They send it and get a code. A blue ping appears on the corporation's map.
4. The officer simulates the plan on its real street, with the suggested tests ready to pick, and
   attaches the report.
5. The officer grants it, refuses it or asks for changes. The applicant reads the answer and the
   report with their code. A changed plan keeps its code and needs a new test.

Granting needs a test of the current plan and a tick that the papers were checked. If the plan breaks
a rule or fell in a test, the officer must also write why it is allowed. A granted board joins the
register for three years (rule 323), so the next citizen check finds it.

We do not send email or messages. The applicant comes back with the code, and the page says so.

| Suggested value | Comes from | Kind |
|---|---|---|
| Largest width and height | Road width, rule 322(1) | Law |
| Top at most 10 m | Rule 326(4) | Law |
| Design wind 180 km/h | IS 875 Part 3, 50 m/s for Chennai | Standard |
| Test gust, 125 to 130 km/h | Cyclone Vardah's 125 km/h, scaled by how windy the zone is | Record, scaled by us |
| Strongest gust, its direction, heaviest hour of rain | Open Meteo history for the zone, 2017 to 2025 | Record |
| Road width, direction to face, room to fall | The map around the spot | Map |
| Gap of 2.5 m, supports by area, 40 kg per sq m | Our starting points | Assumption |

The weather history comes in squares about 9 km wide, so the 15 zones share seven of them. It is
worked out on a grid and smooths out the sharpest gusts: it gives 115 km/h for Vardah where 125 was
recorded. That is why the test starts from the recorded figure.

**Not built.** Uploading the certificate and the land owner's letter. The applicant says they have them
and the officer confirms on paper.

**Ideas for later.**
Audience estimates can use WorldPop, which counts residents, not passers by. We judge fit from
nearby schools, hospitals and places of worship. We do not predict how a community feels,
because that means guessing at religion or caste.

## Chennai only

| Need | Chennai source |
|---|---|
| Size and site rules | Tamil Nadu Urban Local Bodies Rules, 2023, at Chennai's fee rates |
| Highway stretches inside the city | Ministry of Road Transport and Highways circular |
| Tree rules | Greater Chennai Corporation penalties and Green Committee permits |
| City and zone boundaries | DataMeet ward map, 15 zones (CC BY SA 2.5 India) |
| Roads and bus shelters | OpenCity, with OpenStreetMap filling gaps |
| Building footprints and heights | OpenStreetMap and Google Open Buildings, cut to the city |
| Live wind | Open Meteo at each board's position |
| Storm replay | Cyclone Vardah, 12 December 2016 |
| Design wind speed | 50 m/s (180 km/h), the Indian Standard figure for Chennai |

* A location outside the city boundary gets "outside our area", not a result.
* Village rules are out of scope.
* We have found no public list of registered boards. Ours are sample boards, labelled so.

## Design rules

The full guide, with the published guidelines behind each choice, is in [DESIGN.md](DESIGN.md).

User experience comes first on every interface. Citizens report and officers do routine
maintenance here, so each screen must be quick to understand and hard to get wrong.

* **Answer first.** Each screen opens with its result in plain words, then the evidence.
* **One main action per screen.** On phones it sits at the bottom, within reach of a thumb.
* **Built for sunlight.** Dark text on light ground, at least 4.5 to 1 contrast, text 17 px
  for reading, buttons at least 48 px tall.
* **A state is never colour alone.** Each has its own shape and words, and means the same thing
  everywhere. The brand colour is never used for a state.
* **Forgiving.** Every step can be redone. Unfinished reports are kept.
* **English only for the first build.** Tamil comes later, so the font family must cover both.
* **Writing.** Short words. No hyphens and no double spaces in anything a user reads.
* **Fonts.** Avoid the ones common in generated apps, such as Inter, Poppins, Roboto, Geist
  and Space Grotesk.

### Colours and fonts

| Role | Colour | Use |
|---|---|---|
| Eggshell | `#F7F1E3` | Screens |
| Shell shade | `#ECE2CD` | Panels and the officer's sidebar |
| Bright orange | `#F76B2D` | The main action and the open page, nothing else |
| Roast | `#211A14` | Text, including text on orange |
| Soft roast | `#5F5346` | Secondary text |

| State | Colour | Shape |
|---|---|---|
| Breaks a rule | `#A3102F` | Octagon with a cross |
| Needs a technician | `#6E2A78` | Diamond with a mark |
| At risk in this wind | `#CF1020` | Wind lines |
| Not registered | `#1C1C1C` | Dashed ring |
| Trees disturbed | `#48620F` | Leaf |
| No problem found | `#17693B` | Circle with a tick |
| New request | `#1F4FA3` | Panel with a plus |

* Never put white text on the orange. Its contrast is about 3 to 1, too low to read outdoors.
  Roast on orange is 5.8 to 1.
* No state is orange, so a button never looks like a warning.
* The font is Anek Latin, bundled with the app. Its Tamil partner is ready for later.

## How the key parts work

### Measuring without climbing

A photo gives a board's shape but not its size. One real distance fixes that. The technician
measures along the ground to the foot of the pole, with a tape or laser, then taps five points.
The same taps give the gap below the board and its lean.

Simulated errors for a 12 x 6 m board, with careful taps:

| Method | Distance | Width error | Lean error |
|---|---|---|---|
| Measured distance | 20 m | Under 0.4 m | 0.8 degrees |
| Phone only, scaled from the height it is held at | 10 m | 0.7 to 0.9 m | 0.5 degrees |
| Phone only | 14 m | 1.1 m | 0.6 degrees |
| Phone only, tilt known | 20 m | 1.5 m | 0.8 degrees |
| Phone only, tilt not known | 20 m | 2.4 m | Not given |

A photo taken with the phone's own camera gives no tilt, so the last row is what citizens get
from far away. Their photos can confirm only large breaches, about 15.5 m against a 12 m limit.
Anything closer goes to a technician. Step 17 replaces these figures with real ones.

### Finding the corners

The person sees an outline a few seconds after the photo and only taps the foot of the pole.

1. EfficientSAM, a small open source model, says which object is at each of 12 spots. Most are above
   the middle, because the foot of the pole has to be in the photo too.
2. We keep shapes that look like a board: four nearly square corners, 0.45 to 4.5 times as wide as tall,
   not cut off by the photo. This drops poles, beams, sky and half boards. A logo gives way to the
   board around it.
3. A line is fitted along each side. Corners are where the lines cross.
4. **Wrong board** lets the person swipe across the right one. A lamp post in front is ignored. If
   the model still cannot see it, the swipe becomes the outline and its corners can be dragged.
5. **Mark it by hand** brings back all five taps at any time. So does a missing model or signal.

Tested once on 20 street photos from Wikimedia Commons that played no part in the tuning: 13 outlines
needed nothing, 6 needed a corner dragged or a swipe, and 1 board was not found because the photo cut
it off. None of these has a known size, so step 17 must check the corners on real boards.

Finding the foot of the pole was tried too. It was often wrong, and the scale depends on it, so a
person taps it. The model knows shapes, not billboards. That is why nobody can skip the outline.

### What kind of board is it?

Different rules apply, so this comes first. Rules are from the
[Tamil Nadu Urban Local Bodies Rules, 2023](https://ccmc.gov.in/img/upload/TN_Urban_LB_Rules_2023.pdf).

| Type | What the law expects | Rule |
|---|---|---|
| Shop sign on its own building | Can be exempt from a licence if it meets set conditions | 327 |
| Temporary banner | At most six days. Permission number at the bottom, characters at least 25 mm high | 339 |
| Hoarding | Licensee, number, period and size at the lower right | 322, 326(35) |

All three have their own rulebook in `backend/hoarding/rulebooks/`, plus one for highways.

### Boards with no licence number

Location is the main key. The number is a cross check, because an illegal board often has none.

1. Find registered boards within about 30 m. Narrow by facing direction and size.
2. Ask for a close up of the licence panel and read the number from it.
3. Compare with nearby boards first, then with the whole register to catch copied numbers.

| Number | Registered board here? | Result |
|---|---|---|
| Matches | Yes | Identified. Check size and health |
| Missing or unreadable | Yes | Probable match. Flag the missing number |
| Belongs to a board elsewhere | Either | Possible copied licence. High priority |
| Not in the register | Either | Possible fake or expired number. Technician |
| Missing | No | Unregistered board |

An unregistered board gets a temporary ID and its own marker. Later reports join the same
record. An officer confirms before anyone calls it illegal.

The close up matters. In a normal photo from 10 m, 25 mm text is about 8 pixels tall and the
reader needs roughly 20 to 30. Stand 3 to 4 m away or use 3x zoom.

### Wind risk

* Each board has a failure wind speed. The server compares it with the forecast gusts for the next
  two days, every 15 minutes, without anyone asking.
* **At risk** from 80% of the failure speed, which is 64% of the certified load. The margin is there
  because the speed is an estimate. **Watch** from 60%.
* Boards that are loose, leaning or rusted, or whose strength nobody knows, are flagged from 62 km/h,
  where the India Meteorological Department starts to call a storm a cyclone.
* An alert is written into the board's log when it begins and when it ends.
* A practice storm uses the same check with invented wind. It never touches the record and ends by
  itself after 30 minutes.
* The result is a list: strip the sheet, lower the board, or inspect it.
* Rain only raises inspection priority. We cannot calculate failure from rain.
* The Vardah replay uses the [125 km/h gust recorded at landfall](https://rsmcnewdelhi.imd.gov.in/uploads/report/26/26_af079d_vardah.pdf).

### Tree check

**The question.** Did someone clear the trees in front of this board? "Is there less green?" is
the wrong question, because storms, seasons and lawful pruning also remove leaves.

It happens often enough to matter. [In Bengaluru only the trees hiding a hoarding were cut, and
the rest of the stretch was left alone](https://www.thenewsminute.com/amp/story/karnataka/tree-murderers-strike-again-bengaluru-30-trees-mutilated-hoarding-70647).
[Residents near Murasoli Maran park in Perambur suspect the same here](https://www.dtnext.in/news/chennai/chennai-citizen-connect-unknown-miscreants-target-trees-at-murasoli-maran-park-in-perambur-828819).

![Trees in the view zone compared with their neighbours](images/view-zone.svg)

**What is built.** Trees are outlined on the first photo, then each one is compared in every later
photo that shows the same view. Trees close to the board are judged against the trees further away.
Satellites add a hint in the background. The older colour test remains only for boards whose trees
nobody has marked yet.

**What we learned by testing it, 17 Dec 2026**

| Test | Result | So we |
|---|---|---|
| Green colour on a real photo from the hackathon venue | Found about 74% of the big tree. Also marked a lawn and a water pump | Stop relying on colour |
| The outline model we already ship, on the same tree | Outlined the whole tree from two points | Record each tree by its outline |
| Outlining the same spot again in the new photo | Gave a shape whether the tree was there or not | Do not compare shapes |
| Learning what these trees look like in the first photo, then asking if each place still looks so | Told gone from still there in other light | Use this, with "hard to tell" in between |
| Satellite passes over Anna Salai in a year | 91 images since December 2025, about 30 clear at the board. Longest gap 48 days, July to September | Use it as a hint, never as the alarm |
| Satellite green reading at the board over those 30 | Moves between 0.16 and 0.30 with no known felling | Never judge on one image |

#### How we compare

1. **Record the trees.** The app outlines them by itself. One tap adds a missed tree or removes a
   wrong one. An officer can correct them later. At most eight for each board.
2. **Sort them.** Trees within about a third of a board width of the board in the photo are close to
   it. The rest are further away.
3. **Line up the two photos** using buildings, and even out the light. The technician sees the
   earlier photo first, so the new one is taken from the same spot.
4. **Compare tree by tree.** Still there, hard to tell, cut back, gone, or not in this photo. The
   technician is asked about every tree that is not clearly there, and their answer counts more.
5. **Compare the two groups.** This is the heart of it.

| Close to the board | Further away | What the app says |
|---|---|---|
| Lost | Unchanged | Trees close to the board changed. Opens a review |
| Lost | At least half lost too | Trees were lost along the whole street. No review |
| Unchanged | Lost | A tree further away changed. Noted, no review |
| Lost | None in view | Opens a review and says there is nothing to compare with |
| Hard to tell | Any | Needs a look on site |
| The photos do not line up, or it is dark | | Could not compare. Take another photo |

6. **Show the innocent reasons.** The strongest gust between the two photos is looked up and shown,
   with the permit answer and any storm damage the technician saw. A permit or storm damage means
   no review is opened.
7. **Show what was gained.** How much of the board the trees hid before and now, when it changed by
   at least 5 points.

The app never says who did it. It says what changed, where, and between which dates.

**Starting values, to be tuned on real pairs.** Gone means under 30% of the crown still looks like
the tree. Cut back means 30 to 60%, hard to tell 60 to 75%, still there 75% or more.

**Tested on real street photos, 18 Dec 2026.** 15 photos from several countries, one of them from our
venue. The second visit was made by editing each photo: the camera moved, four kinds of light, and one
tree removed or its top half cut away. Trees covering 2% of the photo or more:

| What was done to the tree | Cases | Still there | Hard to tell | Cut back or gone |
|---|---|---|---|---|
| Nothing | 71 | 69 | 1 | 1 |
| Removed | 71 | 0 | 4 | 67 |
| Top half cut away | 71 | 20 | 25 | 26 |

The one false alarm was a lawn that had been outlined as a tree, in strong light from one side. Wrong
outlines are why a person checks them on the first visit. A removed tree is noticed. Trimming half a crown is missed in about 3 cases of 10, so the
technician's own eyes still matter. One dark photo was refused in some lights, as it should be.
Edited photos are easier than real ones: no leaf fall, no new buildings, no parked lorries. Step 26,
real pairs from different days, decides whether these numbers hold.

**Planned, not built.** Height and distance of each tree, the true view zone from a driver's eye,
a slow decline over several visits, and the Green Committee application number.

#### When we compare

| Moment | Why then | What happens |
|---|---|---|
| A technician first measures a board | Before anyone has a reason to cut | First record of every tree. No record, no accusation later |
| The advert changes | Reported cases name the advert the trees were cut for | Any photo with a new poster asks for a tree check within 14 days |
| Any photo of the board arrives | It costs nothing extra | Citizen and technician photos are compared automatically. A public photo can only ask for a visit |
| A citizen reports a cut tree | Stumps get removed | Technician job. The 2 day limit is not built yet |
| After a gust of 60 km/h or more | Trees fall on their own | The gust is shown beside the comparison. Fresh photos after every storm are not asked for yet |
| The licence is renewed | The corporation has the most say then | Not built yet. The tree record is on the board's page |

#### How often

| Board | Photo check at least every | Why |
|---|---|---|
| Trees stand close to the board now | 60 days | There is something to gain by cutting, and fresh cuts are still visible |
| Trees in view, none close | 180 days | They can grow into the view |
| No trees near | 365 days | Only to notice new planting |
| An open or past tree review | 30 days, for 6 months | To catch a second cut and to see regrowth |

* Any photo that lines up resets the clock. Busy streets may never need a special trip.
* Compare with the last photo and with one from the same season a year earlier. In a dry forest in
  southern India [leaves age and drop mostly from January to March](https://ecologicalprocesses.springeropen.com/track/pdf/10.1186/2192-1709-3-1).
  Chennai's street trees may differ, so we record which trees shed.
* These are starting values too. The season comparison and a setting for officers are not built yet.

#### Satellite, in the background

Built first, because it needs nobody on the street. `backend/hoarding/satellite.py`, shown on each
board as **Greenery from space**, with the lost patch drawn on the city map.

**Free, with nothing to sign up for.** Sentinel 2 images from Microsoft's Planetary Computer, which
[can be used without an account](https://planetarycomputer.microsoft.com/docs). No key and no card,
so nothing can be billed. The service sometimes slows down and promises no uptime, so the app asks
for one small square at a time, keeps every image, and carries on later if it is busy. The same
images are in [Amazon's open data](https://registry.opendata.aws/sentinel-2-l2a-cogs/) if we ever need a second source.

How it decides, for a square of 610 m around each board:

1. Three clearest images from each January to May, for five years, and the three newest.
2. Every point is compared with the rest of the square on the same days. Haze and a dry year change
   the whole square. A clearing changes one patch.
3. A patch counts if it was green, dropped, and stayed low in every later season, covers at least
   1,000 square metres and comes within 100 m of the board.
4. Images between the two seasons narrow down the dates.

**Tested on a real clearing.** Trees in Panagal Park were [cut for the metro, as reported in July
2022](https://www.livechennai.com/detailnews.asp?newsid=63417). Natesan Park, 500 m away, was left alone.

| Check | Result |
|---|---|
| Gap between the two parks, 2020 to April 2022 | Close to zero |
| Gap in every half year from 2023 to 2026 | Panagal 0.18 to 0.25 lower |
| Largest loss of green in a 1.2 km square, with no hint where to look | Panagal Park, ten times the next one |
| Dates found for the patch | Green on 30 April 2022, mostly bare by 10 January 2023 |
| Spots within 170 m of Panagal that get flagged | 12 of 14 |
| Spots more than 260 m away that get flagged | 2 of 103 |

**Then on all 18 sample boards, with no hints.** 396 images. Eleven boards quiet, six with a clearing
that has lasted, and one that shows only in the newest images. The largest of the six is beside
Egmore station: 16,400 square metres gone between 25 May 2023 and 4 February 2024. Trees there were
[being cut for the station in June 2023](https://www.livelaw.in/high-court/madras-high-court/madras-high-court-chennai-egmore-railway-station-abide-green-committees-order-tree-felling-231289).
Panagal is another. The other four, on Arcot Road, Luz Church Road, Thiruvallur High Road and Mount Poonamallee Road, are clear in the pictures but
nobody has checked them on the ground. TEY 0142 on Anna Salai is the new one to watch.

Looking at Panagal alone would not have worked: its reading in 2019 was as low as in 2024. The limits were
chosen on this one area, so they need checking on others.

**What it cannot do.** One point is 10 m wide. It sees a clearing of about ten large trees and never
one small tree. Clouds hide most of July to December, so the dates can be months apart. It never opens a
review and never says who did it. An officer asks for a photo or records the reason, and lawful works
like Panagal are exactly why that button is there.

The [free 1 m tree height map from Meta and WRI](https://registry.opendata.aws/dataforgood-fb-forestsv2/)
could suggest where single trees stood. Its picture dates vary, so it is a clue and not a record.
Chennai coverage still to be checked. India's own LISS 4 images are finer, at 5.8 m, but need a login.

#### From a flag to a decision

1. Hint: satellite or one photo. Asks for a better photo.
2. Confirmed: a technician stands there, photographs the stump or cut, and checks the permit.
3. Review: an officer sees before, after, dates, gusts, permit answer and the view gained.
4. Outcome: no action, sent to the Green Committee, or noted on the licence.

[Fines are Rs 1 lakh for felling and Rs 15,000 for pruning without
permission](https://www.deccanchronicle.com/southern-states/tamil-nadu/gcc-slaps-rs-1-lakh-fine-on-individual-for-felling-tree-1932538).
[Permits take about 30 days and need a location and photos](https://citizenmatters.in/protecting-urban-green-cover-the-process-and-penalties-for-tree-felling-in-chennai/).
We found no public list of decisions, so staff type the application number for now.

#### What each person sees

* **Citizen.** "Tree cut or damaged nearby" stays one tap. Asking for a photo of the stump comes later.
* **Technician.** A Trees step. The first visit checks the outlines. Later visits show the earlier
  photo as a guide, a slider, and one question for each tree that looks different.
* **Corporation.** A Trees section on the board: before and after slider, each tree with its
  status, the wind, the permit answer and the next check date. Today lists overdue checks.
* **Simulation.** Later, the recorded trees stand where they really are, at their real height.

#### What we will not claim

No naming of who cut a tree. No species from a photo. No carbon figures. Trees in other people's
compounds are recorded only if they can be seen from the road.

### The street simulation

It recreates the real place around a board, 150 m in every direction.

1. Load building outlines, roads, flyovers, trees and bus stops from OpenStreetMap, and building
   heights from Google Open Buildings.
2. Place the board at its register coordinates. The initial 18 boards and all their records
   are fictional. Prefer a measured size, then a licensed size, then a labelled example.
3. Take wind from the forecast, a slider or a named storm, from any direction.
4. Work out the flow in 3 m boxes with the [Röckle method](https://gmd.copernicus.org/articles/16/5703/2023/):
   start from rules for the slow air around each building, then correct the whole field so no air
   is made or lost.
5. The board falls when the load passes what its base was certified for. The whole run is worked out
   first, so it can be paused, slowed and wound back.

One direction takes about one second in the browser. The pattern scales with wind speed, so the
speed slider answers at once. This replaced the lattice Boltzmann plan, which took 35 seconds per
direction and drifted by 18% on open ground. The new method has no drift there.

Heights, for 1,160 buildings near the 18 sample boards: 1,113 measured from satellite images, 2 from
the map and 45 estimated. Four buildings with a known number of floors came out at 2.6 to 4.5 m a
floor, which is believable.

**How the street looks.** Soft and pale like a 3D map app, after two references: nearly white buildings
with faint windows on the larger ones, slate main roads, flat green parks with round trees, and small
names of mapped places. Outlines, heights, roads, parks, water and names are from the map. Wall
colours, windows and most trees are invented, the same way each time a street opens. They are drawn for
people only: the wind and the fall never see them. Trees keep off roads and buildings, and away from
the board so nothing hides it. They lean with the wind. **Windows and extra trees** under What to show
turns them off. `city.js` draws the buildings, `life.js` decides where trees go, `greenery.js` draws
them and `places.js` writes the names.

Known limits:

* Google measured its 1.5 m height error in North America, Europe and Japan, not India. The images
  are from June 2023. Places fetched later have no satellite heights, only floors or an estimate.
* It shows average wind. Trees and sudden gusts are not included.
* Flyover heights use 6.5 m a level. A technician can record the front bearing, support type
  and optional total mass during a visit. Without a survey, bearing follows the nearby road,
  supports depend on face width and mass defaults to an example of 2,000 kg.
* Shelter from buildings is shown but never counted. Extra speed from them is counted.

### Scenario inputs and first contact

`GET /api/boards/{board_id}/forecast` reads the selected forecast cell from the existing
cache. [Open-Meteo](https://open-meteo.com/en/docs) provides the preceding hour's maximum
gust and total precipitation plus wind direction at the hour. The direction is a proxy for
the gust. The simulation treats precipitation as rain. Unknown precipitation stays unknown.
The timestamp identifies the scenario. Replay seconds represent a synthetic gust ramp.

The model tests base load against the certificate or a labelled hypothetical rating. It
does not infer structural strength from frame appearance or rainfall. After release, a
uniform face and full height posts rotate about a fixed base. Panel mass shares of 75% for
a pole, 70% for twin posts and 60% for a braced frame are illustrative assumptions.
The [drag equation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/drag-equation/)
uses air density 1.2 kg/m³ and an assumed coefficient of 1.2 with relative wind at the face
centre. [Rotational energy](https://openstax.org/books/university-physics-volume-1/pages/10-4-moment-of-inertia-and-rotational-kinetic-energy)
is half the moment of inertia times angular speed squared, evaluated just before contact.

The first contact can be the ground, a sampled mapped building or a synthetic vehicle box.
Building checks sample every 0.25 m along the fall and at most 0.5 m across the face, with
additional samples at posts. Small obstacles can be missed. Vehicle checks use the same
routes and replay time as the renderer at 60 samples per second. Road overlap estimates
distance along the fall direction. The bus stop screen extends the projected rectangle
by 2 m. These distances are display and screening assumptions, never regulatory setbacks.
The model excludes foundation fracture, flyover contact, brace detail, the strength of
objects struck, debris trajectories, injuries, repair cost and subsequent collisions.
Particle effects illustrate contact. The printable report stays in the browser.

### The simulation viewer

**Goal: it should feel like Apple Maps in 3D.** Buildings stand up from the ground with soft
light and shadow. Pinch to zoom, twist to turn and drag two fingers to tilt, with smooth
movement that settles gently. The place itself is built from OpenStreetMap. We match the feel
with our own design and do not copy Apple's data, icons or artwork.


Anyone at the dashboard can explore it, so the camera is a feature in its own right.

* **Move freely.** Zoom from the whole 150 m area down to the board. Rotate, tilt and pan.
* **Jump to a view.** Overview, top down, street level, driver approaching, side on, close up.
* **Control time.** Play, pause, slow motion and step back through the fall.
* **Control wind.** Speed, direction, live forecast or Vardah replay.
* **Choose layers.** Wind streams, speed colours, fall zone, legal size, buildings.
* **Never get lost.** A reset button, a north arrow and a scale bar.
* The camera stops at the ground and at the edge of the area.
* Changing the view never restarts the simulation.

### Deadlines and notices

| Event | Time | Rule |
|---|---|---|
| Reply to a show cause notice for a licensed hoarding | 7 days from receipt | [329(1), page 347](https://tnsfc.tn.gov.in/assets/pdf/TNULB-RULES-2023.pdf) |
| Remove after a licence is cancelled | 7 days | 330 |
| Remove when the Commissioner orders it | 24 hours | 338 |
| Licence lasts | 3 years | 323 |
| Apply to renew | 2 months before expiry | 324 |

The PDF uses the photo, measurements and flagged clauses from one visit or report. Missing
evidence stays visible. An officer checks the draft and handles service outside the app.
Recording dispatch leaves the deadline blank until an officer records the date of receipt.
An officer marks the four corners on a reference photo. Removal checks match the street outside
those corners and look for a change inside them. A surviving outline or a poor match blocks
closure. The officer must still confirm that the board is gone. A check is valid for one day
and only for that board and notice. Confirmed photos stay with the case.

## Order of work

Each step needs the ones in its "Needs" column. A gate is a point where we stop, run the
whole thing and fix it before going on.

### Stage 1. Shared base

| Step | Commit | Needs | Done when | Status |
|---|---|---|---|---|
| 1 | `docs`: scope and order of work | | The team agrees | Done |
| 2 | `feat(chennai)`: boundary, zones, roads, shelters | 1 | A point returns its zone and road | Zones done. Roads and shelters come with the map |
| 3 | `feat(registry)`: boards, reports, visits, logs | 2 | A board shows its history | Done |
| 4 | `feat(measure)`: five taps to size, gap and lean | 1 | Correct on simulated photos | Done |
| 5 | `feat(match)`: board type, nearest board, temporary IDs | 3, 4 | Unregistered boards are caught | Done |

### Stage 2. Three interfaces

| Step | Commit | Needs | Done when | Status |
|---|---|---|---|---|
| 6 | `feat(citizen)`: check and report, faces blurred | 5 | A phone sends a report | Done |
| 7 | `feat(corporation)`: map, queue, board page | 3, 6, map references | The report appears on the map | Done |
| 8 | `feat(technician)`: jobs, measuring, checklist | 5, 7 | A visit updates the log | Done |

**Gate A. The core loop.** Citizen reports, technician measures, corporation decides. Passed in a
browser with a drawn photo. Still to do: the same run on real phones with a real board.

### Stage 3. Wind over Chennai

| Step | Commit | Needs | Done when | Status |
|---|---|---|---|---|
| 9 | `feat(wind)`: gusts, Vardah replay, boards at risk | 7 | Boards change colour on the map | Done |
| 10 | `feat(streets)`: real streets and buildings, 150 m | 2, 3, map references | The demo street is recognisable | Done |
| 11 | `feat(simulation)`: wind around them, any direction | 10 | Open ground check passes | Done |
| 12 | `feat(simulation)`: look around, replay, fall zone | 11 | Smooth on the demo laptop | Built. Try on the demo laptop |

**Gate B. The simulation.** Click a board on the map and watch wind hit it on its own street.

### Stage 4. Deeper checks

| Step | Commit | Needs | Done when | Status |
|---|---|---|---|---|
| 13 | `feat(identify)`: read the licence number | 5 | Works on real licence panels | To do |
| 14 | `feat(foliage)`: greenery before and after | 8 | A cut tree is flagged | First version built on drawn scenes. Stage 6 replaces its colour test |
| 15 | `feat(health)`: AI suggests damage, a person confirms | 6 | Tested on real photos | To do |
| 16 | `feat(notice)`: draft notice, deadlines, removal proof | 7, 8 | A notice downloads | Draft, reply deadline and removal review built. Field validation in step 17 |

### Stage 5. Make it dependable

| Step | Commit | Needs | Done when | Status |
|---|---|---|---|---|
| 17 | `test`: real boards, offline run, full rehearsal | all | Three clean runs in a row | To do |
| 18 | `feat(permits)`: requests for a new board | 12 | A request is tested, answered and joins the register | Done. Brought forward on request |

### Stage 6. Trees, properly

Steps 19 to 23 are the solid first version. Each one is useful without the next.

| Step | Commit | Needs | Done when | Status |
|---|---|---|---|---|
| 19 | `feat(trees)`: a record for each tree, and the view zone | 8, 10 | Given a board and trees, the app says which ones hide it and by how much | Done in the photo. Heights and the driver's view to do |
| 20 | `feat(trees)`: technician records trees with one tap each | 19 | Eight of ten trees on real photos outlined without drawing | Done. Needs checking on our own streets |
| 21 | `feat(trees)`: compare tree by tree, then view zone against neighbours | 19, 20 | Cut, storm, leaf fall and poor photo cases each give the right answer | Done. Tested on edited photos, real pairs in step 26 |
| 22 | `feat(trees)`: when to check: triggers, due dates, gust lookup | 21, 9 | A new poster, a report and a storm each set the right date | Done, except a photo round after storms |
| 23 | `feat(trees)`: Trees section for officers, and the decision | 21, 22 | An officer can go from flag to outcome on one screen | Done |
| 24 | `feat(trees)`: monthly satellite hint | | A known clearing is noticed with its dates | Done first, on request |
| 25 | `feat(trees)`: recorded trees in the simulation and the driver's view | 19, 12 | The same view with and without the trees | To do |
| 26 | `test(trees)`: 20 pairs of real photos taken on different days | 21 | No tree wrongly called gone | To do. The team takes the photos |

**Map references.** Before any map or simulation work, ask for visual references and wait for
them. The map in steps 7 and 9 and the scene in steps 10 to 12 follow them.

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

If time runs short, drop from the bottom: 15, 13. Never drop a gate.

## Source tech

| Feature | Use | Licence |
|---|---|---|
| Measuring | [OpenCV](https://github.com/opencv/opencv) | Apache 2.0 |
| Lean, if phone sensors fail | [GeoCalib](https://github.com/cvg/GeoCalib) | Apache 2.0 |
| Finding corners automatically | [EfficientSAM](https://github.com/yformer/EfficientSAM), as [ONNX files from labelme](https://github.com/labelmeai/efficient-sam/releases) | Apache 2.0 |
| Running that model | [ONNX Runtime](https://github.com/microsoft/onnxruntime) | MIT |
| Damage suggestions | [SigLIP](https://github.com/google-research/big_vision) | Apache 2.0 |
| Licence numbers and brands | [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | Apache 2.0 |
| Matching before and after photos | [OpenCV](https://github.com/opencv/opencv), SIFT and RANSAC | Apache 2.0 |
| Blurring faces | OpenCV's built in face and number plate finders | Apache 2.0 |
| Icons | [Lucide](https://lucide.dev), plus our own state shapes | ISC |
| Map | [MapLibre](https://github.com/maplibre/maplibre-gl-js) with [OpenFreeMap](https://openfreemap.org) | BSD style |
| 3D | [three.js](https://github.com/mrdoob/three.js) | MIT |
| Wind around buildings | Our own solver, after Röckle | Ours |
| Wind forecast | [Open Meteo](https://open-meteo.com) | Free for non commercial use |
| Building heights | [Google Open Buildings](https://sites.research.google/gr/open-buildings/temporal) | CC BY 4.0 |
| Zones | [DataMeet](https://github.com/datameet/Municipal_Spatial_Data) | CC BY SA 2.5 India |

Looked at and not used: [SAM 3](https://github.com/facebookresearch/sam3) needs a graphics card, and
[MoGe](https://github.com/microsoft/MoGe) guesses sizes without a known distance but
[shrinks far away things](https://metricscenes.github.io/static/pdf/MetricScenes.pdf).

Do not copy code from Ultralytics YOLO (AGPL), ARTapeMeasure (GPL) or QES (GPL) unless we accept
their sharing terms. FluidX3D limits use to research, education or personal projects, so we
write our own small wind solver. Model weights can have separate terms, so check them too.

**Setup.** One Python server, one SQLite database and web pages that phones open in a browser.
Phone location and motion sensors need a secure link, so we use a free Cloudflare tunnel.

## Open questions

| Question | Working answer until decided |
|---|---|
| Where is the demo street? | Anna Salai, Teynampet |
| Do citizens log in? | No. A phone number is optional |
| Tape or laser for technicians? | Tape. It costs little and needs no battery |
| What does a Chennai licence number look like? | Unknown. Needs photos of real panels before step 13 |
| Who owns which track? | Not decided |
| Can an officer undo a decision? | Not yet. Sending a technician reopens the board |
| Do staff need to sign in? | Not for the demo. Needed before any public address |
| What should the map look like? | Nearly flat, slight tilt, small 3D boards. Streets pale and simple, like a 3D map app |
| How often to check trees in the way of a board? | Every 60 days, sooner when the advert changes |
| Satellite in the first version of the tree check? | Yes, built first. It is a hint and photos stay the evidence |
| Which real trees do we use for the 20 photo pairs? | Trees around the venue and campus |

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
* Update this plan in the same commit as the change it describes.

## Change log

| Date | Change |
|---|---|
| 17 Dec 2026 | First plan: one path from photo to collapse |
| 17 Dec 2026 | Three interfaces, Chennai only, two gates |
| 17 Dec 2026 | Added boards with no licence number, the street simulation and a free camera |
| 17 Dec 2026 | Full plan recorded here, with status for each step |
| 17 Dec 2026 | Added design rules, the Apple Maps feel and a stop for map references |
| 17 Dec 2026 | Colours set: eggshell and bright orange |
| 17 Dec 2026 | Steps 3 to 6 built. English only for the first build. Font confirmed |
| 17 Dec 2026 | A closer look now needs 85% certainty, so fewer legal boards are flagged |
| 17 Dec 2026 | Design guide written. People without a location can pick a street |
| 17 Dec 2026 | Technician app and dashboard built. The full loop runs in a browser |
| 17 Dec 2026 | A visit without a measurement never clears a board. Officer notes stay private |
| 17 Dec 2026 | Map references received: flat city map, Apple Maps style streets with plain blocks |
| 17 Dec 2026 | Real streets, automatic wind alerts and the street simulation built |
| 17 Dec 2026 | Wind method changed from lattice Boltzmann to Röckle: faster and no drift |
| 17 Dec 2026 | City map built. Gate B passes in a browser: pick a board on the map, see wind hit it on its own street |
| 17 Dec 2026 | Step 16 started. Officers can download a PDF draft and track the reply period from receipt |
| 17 Dec 2026 | Match landmarks outside the board with OpenCV for offline use without downloading model weights |
| 17 Dec 2026 | The API requires a matched site photo and officer confirmation before recording removal |
| 17 Dec 2026 | Tested removal in Chrome with drawn streets. A different street failed and the matching view closed the case |
| 17 Dec 2026 | Added a local greenery comparison that ignores the advert and highlights a missing patch |
| 17 Dec 2026 | Technician visits now check for greenery changes and keep tree reviews separate from board decisions |
| 17 Dec 2026 | Tree reviews appear in Today, All boards and on the map. Officers compare the photos and record a decision |
| 17 Dec 2026 | Added a repeatable local rehearsal with separate sample data for removal and greenery |
| 17 Dec 2026 | Added surveyed supports, local hourly weather, traffic contacts, impact effects and printable scenario reports |
| 17 Dec 2026 | A compliant board reaches the corporation only on its first check |
| 17 Dec 2026 | Step 18 built: requests for a new board, suggested limits for every spot and zone, simulation reports sent back with the answer |
| 17 Dec 2026 | Simulation settings made simpler: the forecast hour, scenario time and wind degrees are gone. The compass sets the direction |
| 17 Dec 2026 | The board is outlined automatically. Citizens and technicians tap once instead of five times, with a swipe or the old taps as a backup |
| 17 Dec 2026 | Simulation streets come alive: windows, shops, balconies, roof tanks, parks, street lamps and trees that sway with the wind |
| 17 Dec 2026 | Street look simplified after two map references: pale buildings with faint windows, simple trees, place names. Shops, roof tanks, palms and lamps removed |
| 17 Dec 2026 | Fixed a stray 0 that showed under the title of new requests and newly granted boards |
| 17 Dec 2026 | Tree check planned in full: how, when and how often to compare. View zone against neighbours replaces the colour test. Not built yet |
| 17 Dec 2026 | Greenery from space: free satellite images find clearings near a board. Tested on Panagal Park |
| 18 Dec 2026 | Trees are outlined one by one and compared with every later photo of the same view. Trees close to the board are judged against the rest. Check dates, past gusts, a Trees step for technicians and a slider for officers |
