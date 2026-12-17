"""Web API for the three interfaces. Also serves the pages in web/.

There is no sign in yet, so anyone who can reach the server can use the staff routes.
Fine for a demo on your own laptop, not for a public address.
"""
import os
import time
from contextlib import asynccontextmanager
from collections import defaultdict, deque
from datetime import date
from pathlib import Path
from urllib.parse import quote, urlencode

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, FiniteFloat, StrictBool

from . import advice, compare, fees, inspect, notice, permits, physics, rules, sample
from .chennai import locate
from .measure import Measurement, MeasureRequest, measure
from .models import Finding, Observation
from .outline import Finder
from .photos import MAX_BYTES, Photo, Photos
from .satellite import Sky
from .store import Store
from .streets import NoStreet, Streets
from .tiles import Tiles
from .trees import MOST as MOST_TREES, Tree
from .wind import Watch, strongest_gust

ROOT = Path(__file__).resolve().parents[2]
REPORTS_PER_HOUR = 20
REQUESTS_PER_HOUR = 10


class Assessment(BaseModel):
    findings: list[Finding]
    safety: physics.Safety
    # Rupees per year at Chennai base rates. None without a certified size to compare.
    fee_shortfall_rs: int | None
    simulate_url: str


class CheckReply(inspect.CheckResult):
    check_id: str


class ReportRequest(BaseModel):
    check_id: str
    note: str = Field(default="", max_length=1000)
    contact: str = Field(default="", max_length=80)


class DecisionRequest(BaseModel):
    action: inspect.Decision
    note: str = Field(default="", max_length=1000)
    received_on: date | None = None
    proof_id: str | None = Field(default=None, max_length=64)
    confirmed: StrictBool = False


class ReasonRequest(BaseModel):
    note: str = Field(min_length=3, max_length=500, pattern=r"\S")


class OutlineRequest(BaseModel):
    # Where someone swiped across the board, in photo pixels. Without one we look near the middle.
    box: tuple[float, float, float, float] | None = None


class TreesRequest(BaseModel):
    # The board in the same photo, as fractions of it, clockwise from top left.
    corners: list[tuple[FiniteFloat, FiniteFloat]] | None = Field(default=None, min_length=4, max_length=4)


class TapRequest(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class LookRequest(BaseModel):
    photo_id: str = Field(max_length=40)


class MarkedTrees(BaseModel):
    trees: list[Tree] = Field(max_length=MOST_TREES)


class PracticeRequest(BaseModel):
    storm: str | None = Field(default=None, max_length=20)  # None ends the practice


def simulate_url(o: Observation) -> str:
    """Link that opens this board in the wind tunnel."""
    q = {"w": o.width_m.value, "h": o.height_m.value, "c": o.clear_m.value}
    if o.road_width_m:
        q["road"] = o.road_width_m
    if o.certificate:
        k = o.certificate
        q["cert"] = f"{k.width_m},{k.height_m},{k.clear_m},{k.design_wind_kmh}"
    return "/tunnel/?" + urlencode(q, safe=",")


def create_app(data: Path | None = None, *, demo: bool = False) -> FastAPI:
    """data is where the register and photos live. Tests pass a temporary folder."""
    data = data or Path(os.environ.get("HOARDING_DATA", ROOT / "data"))
    data.mkdir(parents=True, exist_ok=True)
    store, photos = Store(data / "register.db"), Photos(data / "photos")
    sample.fill(store)
    photos.forget_unused(store.evidence_photos() | {b["photo"] for b in store.boards()}
                         | {r["request"]["photo_id"] for b in store.boards() for r in store.reports(b["id"])}
                         | {v["data"]["photo_id"] for b in store.boards() for v in store.visits(b["id"])})
    recent: dict[str, deque] = defaultdict(deque)
    finder = Finder(data / "models", photos)
    watch, streets_near, tiles = Watch(store), Streets(data / "streets"), Tiles(data / "tiles")
    sky = Sky(store, data / "greenery")

    @asynccontextmanager
    async def running(_: FastAPI):
        watch.start()  # checks the forecast by itself for as long as the server runs
        finder.start()  # fetches the model the first time, in the background
        sky.start()  # looks at each board from space about once a month
        yield
        sky.stop()
        watch.stop()

    def check_visible(request: Request):
        if request.path_params.get("board_id") in store.demo_deleted():
            raise HTTPException(404, "Board deleted from this demo. Restore it under All boards")

    app = FastAPI(title="Chennai billboards", lifespan=running,
                  dependencies=[Depends(check_visible)] if demo else [])
    app.state.store, app.state.photos, app.state.watch, app.state.finder, app.state.sky = store, photos, watch, finder, sky

    @app.exception_handler(RequestValidationError)
    async def explain(_: Request, error: RequestValidationError) -> JSONResponse:
        """Give people one plain sentence instead of a list of technical errors."""
        first = error.errors()[0]
        own = first["type"] == "value_error"  # written by us, so it is already plain
        text = first["msg"].removeprefix("Value error, ") if own else "Something in this form is missing or not valid"
        return JSONResponse({"detail": text, "field": ".".join(map(str, first["loc"][1:]))}, status_code=422)

    def or_404(work, what: str):
        try:
            return work()
        except KeyError:
            raise HTTPException(404, f"{what} not found") from None

    # Shared by both phone apps
    async def photo_bytes(request: Request) -> bytes:
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > MAX_BYTES:
                raise HTTPException(413, "This photo is over 20 MB. Choose a smaller one")
            data.extend(chunk)
        return bytes(data)

    @app.post("/api/photos")
    async def add_photo(request: Request) -> Photo:
        """Send the photo file itself as the body."""
        try:
            return photos.add(await photo_bytes(request))
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    @app.get("/api/photos/{photo_id}")
    def get_photo(photo_id: str) -> FileResponse:
        path = photos.path(photo_id)
        if path is None:
            raise HTTPException(404, "Photo not found")
        return FileResponse(path, media_type="image/jpeg")

    @app.post("/api/photos/{photo_id}/outline")
    def outline(photo_id: str, r: OutlineRequest) -> dict:
        """The four corners of the board in a photo. ready is false while there is no model to ask."""
        if not finder.ready:
            return {"ready": False, "points": None}
        return {"ready": True, "points": or_404(lambda: finder.find(photo_id, r.box), "Photo")}

    @app.post("/api/photos/{photo_id}/trees")
    def photo_trees(photo_id: str, r: TreesRequest) -> dict:
        """Every clear tree in a photo. ready is false while there is no model to ask."""
        if not finder.ready:
            return {"ready": False, "trees": []}
        return {"ready": True, "trees": or_404(lambda: finder.trees(photo_id, r.corners), "Photo")}

    @app.post("/api/photos/{photo_id}/tree")
    def photo_tree(photo_id: str, r: TapRequest) -> dict:
        """The one tree someone tapped, or none when nothing there has a clear outline."""
        if not finder.ready:
            return {"ready": False, "tree": None}
        return {"ready": True, "tree": or_404(lambda: finder.tree_at(photo_id, r.x, r.y), "Photo")}

    @app.post("/api/measure")
    def measure_only(r: MeasureRequest) -> Measurement:
        try:
            return measure(r)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    def not_too_many(request: Request, what: str, most: int) -> deque:
        """How often this connection did something in the last hour. Add to it once it has worked."""
        # Behind a tunnel every request comes from one address, so use the forwarded one.
        who = request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "")
        times = recent[f"{what} {who}"]
        while times and time.time() - times[0] > 3600:
            times.popleft()
        if len(times) >= most:
            raise HTTPException(429, f"Too many {what} from this connection. Try again in an hour")
        return times

    # Citizen
    @app.post("/api/checks")
    def check(r: inspect.CheckRequest, later: BackgroundTasks) -> CheckReply:
        try:
            check_id, result = inspect.check(store, photos, r)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        if result.board_id and r.photo_id and photos.path(r.photo_id):
            # The person does not wait for this, and it never changes their answer.
            later.add_task(inspect.trees_from_the_public, store, photos, finder, result.board_id, r.photo_id)
        return CheckReply(check_id=check_id, **result.model_dump())

    @app.post("/api/reports")
    def report(r: ReportRequest, request: Request) -> dict:
        times = not_too_many(request, "reports", REPORTS_PER_HOUR)
        code = or_404(lambda: inspect.report(store, r.check_id, r.note, r.contact), "That check was")
        times.append(time.time())
        return {"code": code}

    @app.get("/api/reports/{code}")
    def track(code: str) -> dict:
        found = store.report(code.strip().upper())
        if found is None:
            raise HTTPException(404, "No report has that code. Check it and try again")
        board = store.board(found["board_id"])
        steps = [s for s in store.log(board["id"]) if s["at"] >= found["at"]]
        # Public view: what happened, without staff names, officer notes or other people's reports.
        return {"code": found["code"], "at": found["at"], "board_id": board["id"], "street": board["street"],
                "zone_name": board["zone_name"], "state": board["state"],
                "steps": [{"at": s["at"], "text": s["text"]} for s in reversed(steps) if s["who"] not in ("Citizen", "Citizen check", inspect.OFFICER_NOTE)]}

    @app.get("/api/streets")
    def streets() -> list[dict]:
        """Streets with a registered board, for people whose phone cannot give a location."""
        return sorted(({"street": b["street"], "zone_name": b["zone_name"], "lat": b["lat"], "lon": b["lon"]}
                       for b in store.boards() if b["registered"]), key=lambda s: s["street"])

    # Technician
    def job_card(job: dict) -> dict:
        b = store.board(job["board_id"])
        keep = ("registered", "kind", "lat", "lon", "street", "zone_name", "ward", "road_width_m", "site",
                "licensee", "licence_no", "licence_until", "certificate", "state", "photo", "sample")
        return job | {"board": {"id": b["id"]} | {k: b[k] for k in keep},
                      "measured": inspect.latest_measurement(store, b["id"]), "reference": store.reference(b["id"])}

    @app.get("/api/jobs")
    def jobs() -> list[dict]:
        return [job_card(j) for j in store.open_jobs()]

    @app.get("/api/jobs/{job_id}")
    def job(job_id: int) -> dict:
        found = next((j for j in store.open_jobs() if j["id"] == job_id), None)
        if found is None:
            raise HTTPException(404, "This job is finished or does not exist")
        return job_card(found)

    @app.post("/api/jobs/{job_id}/visit")
    def visit(job_id: int, r: inspect.VisitRequest) -> dict:
        try:
            return or_404(lambda: inspect.visit(store, photos, job_id, r, finder, strongest_gust), "This job was")
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    @app.post("/api/jobs/{job_id}/trees")
    def visit_trees(job_id: int, r: LookRequest) -> dict:
        """Compare a visit photo with the first record before the visit is finished. Saves nothing."""
        found = job(job_id)
        reference = inspect.remember_trees(store, finder, found["board"]["id"])
        return {"reference": reference, "result": inspect.look_at_trees(photos, reference, r.photo_id)}

    # The dashboard can temporarily take a board out of an isolated rehearsal.
    @app.get("/api/demo")
    def demo_state() -> dict:
        return {"enabled": demo, "deleted": store.demo_deleted()}

    if demo:
        @app.delete("/api/demo/boards/{key}")
        def delete_from_demo(key: str) -> dict:
            or_404(lambda: store.set_demo_deleted(key, True), "Board")
            return demo_state()

        @app.put("/api/demo/boards/{key}")
        def restore_to_demo(key: str) -> dict:
            or_404(lambda: store.set_demo_deleted(key, False), "Board")
            return demo_state()

    # Corporation
    @app.get("/api/boards")
    def boards() -> list[dict]:
        counts, open_jobs = store.report_counts(), {j["board_id"]: j for j in store.open_jobs()}
        reviews = store.tree_reviews()
        return [b | inspect.notice_info(b) | {
            "tree_review": reviews.get(b["id"]), "green_hint": sky.open_hint(b), "tree_plan": inspect.tree_plan(store, b["id"]),
            "reports": counts.get(b["id"], 0), "job": open_jobs.get(b["id"]),
            "urgent": inspect.is_urgent(store, b), "last": inspect.latest_news(store, b["id"]),
        } for b in store.boards()]

    @app.get("/api/boards/{board_id}")
    def board(board_id: str) -> dict:
        return or_404(lambda: inspect.details(store, board_id), "Board")

    @app.get("/api/boards/{board_id}/notice.pdf", response_class=Response)
    def draft_notice(board_id: str) -> Response:
        """Download a draft without recording dispatch or starting a reply period."""
        try:
            pdf = or_404(lambda: notice.draft(store, photos, board_id), "Board")
        except notice.DraftUnavailable as e:
            raise HTTPException(409, str(e)) from None
        filename = quote(f"draft-{board_id.replace(' ', '-')}.pdf", safe="")
        return Response(pdf, media_type="application/pdf", headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
            "Cache-Control": "no-store",
        })

    @app.post("/api/boards/{board_id}/reference")
    def reference(board_id: str, r: compare.Reference) -> dict:
        try:
            return or_404(lambda: inspect.approve_reference(store, photos, board_id, r, finder), "Board")
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    @app.get("/api/boards/{board_id}/trees/{photo_id}")
    def lined_up(board_id: str, photo_id: str) -> Response:
        """A later photo moved onto the first one, so the two can be compared with a slider."""
        picture = or_404(lambda: inspect.lined_up(store, photos, board_id, photo_id), "Photo")
        return Response(picture, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})

    @app.put("/api/boards/{board_id}/reference/trees")
    def mark_trees(board_id: str, r: MarkedTrees) -> dict:
        try:
            return inspect.mark_trees(store, board_id, r.trees)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    @app.post("/api/boards/{board_id}/removal-check")
    async def removal_check(board_id: str, request: Request) -> dict:
        content = await photo_bytes(request)
        try:
            return await run_in_threadpool(or_404, lambda: inspect.check_removal(store, photos, board_id, content), "Board")
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    @app.post("/api/boards/{board_id}/decisions")
    def decide(board_id: str, r: DecisionRequest) -> dict:
        try:
            or_404(lambda: inspect.decide(store, board_id, r.action, r.note, r.received_on,
                                          r.proof_id, r.confirmed, photos), "Board")
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        return inspect.details(store, board_id)

    @app.get("/api/boards/{board_id}/greenery")
    def greenery(board_id: str) -> dict:
        """What satellites show around the board. A hint, never a finding."""
        found = store.board(board_id)
        if found is None:
            raise HTTPException(404, "Board not found")
        return sky.for_page(found)

    @app.post("/api/boards/{board_id}/greenery/reason")
    def greenery_reason(board_id: str, r: ReasonRequest) -> dict:
        found = store.board(board_id)
        seen = found and sky.about(found)
        if not seen or not seen["loss"]:
            raise HTTPException(409, "No missing greenery is on record for this board")
        store.explain_green(board_id, seen["loss"]["after"], r.note.strip())
        store.add_log(board_id, "Officer", f"Missing greenery explained: {r.note.strip()}")
        return sky.for_page(found)

    # Requests for a new board. Anyone with the code can follow one.
    def plainly(work, what: str = "That request was"):
        try:
            return or_404(work, what)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None

    def code_of(code: str) -> str:
        return code.strip().upper()

    @app.get("/api/areas")
    def areas() -> dict:
        return advice.areas()

    @app.post("/api/requests/check")
    def look(r: permits.Proposal) -> dict:
        """Suggested limits for a spot, and how a plan compares with them."""
        return plainly(lambda: permits.look(store, streets_near, r))

    @app.post("/api/requests")
    def send_request(r: permits.NewRequest, request: Request) -> dict:
        times = not_too_many(request, "requests", REQUESTS_PER_HOUR)
        code = plainly(lambda: permits.send(store, streets_near, r))["code"]
        times.append(time.time())
        return {"code": code}

    @app.put("/api/requests/{code}")
    def change_request(code: str, r: permits.NewRequest) -> dict:
        return {"code": plainly(lambda: permits.send(store, streets_near, r, code_of(code)))["code"]}

    @app.get("/api/requests/{code}")
    def follow_request(code: str) -> dict:
        try:
            return permits.public(store, code_of(code))
        except KeyError:
            raise HTTPException(404, "No request has that code. Check it and try again") from None

    # The same requests, as the corporation sees them
    @app.get("/api/permits")
    def permit_list() -> list[dict]:
        return permits.listed(store)

    @app.get("/api/permits/{code}")
    def permit(code: str) -> dict:
        return plainly(lambda: permits.details(store, streets_near, code))

    @app.get("/api/permits/{code}/simulation")
    def permit_simulation(code: str) -> dict:
        """The planned board, its street and the storms to try on it."""
        r = store.request(code)
        if r is None:
            raise HTTPException(404, "That request was not found")
        place = locate(r["lat"], r["lon"])
        try:
            street = streets_near.around(r["lat"], r["lon"])
        except NoStreet as e:
            raise HTTPException(503, str(e)) from None
        return {"board": permits.as_board(r), "street": street, "tests": advice.tests_for(place.zone),
                "forecast": watch.forecast_for(r | {"id": code})}

    @app.post("/api/permits/{code}/reports")
    def attach_report(code: str, r: permits.SimulationReport) -> dict:
        plainly(lambda: permits.attach(store, code, r))
        return {"ok": True}

    @app.post("/api/permits/{code}/answer")
    def answer_request(code: str, r: permits.Answer) -> dict:
        plainly(lambda: permits.answer(store, streets_near, code, r))
        return permits.details(store, streets_near, code)

    # Wind and the street simulation
    @app.get("/api/wind")
    def wind_now() -> dict:
        return watch.report()

    @app.post("/api/wind/practice")
    def practice(r: PracticeRequest) -> dict:
        or_404(lambda: watch.practise(r.storm), "That storm was")
        return watch.report()

    @app.get("/api/boards/{board_id}/forecast")
    def forecast(board_id: str) -> dict:
        board = store.board(board_id)
        if board is None:
            raise HTTPException(404, "Board not found")
        return watch.forecast_for(board)

    @app.get("/api/boards/{board_id}/street")
    def street(board_id: str) -> dict:
        """The real surroundings of a board, for the simulation."""
        b = store.board(board_id)
        if b is None:
            raise HTTPException(404, "Board not found")
        try:
            return streets_near.around(b["lat"], b["lon"])
        except NoStreet as e:
            raise HTTPException(503, str(e)) from None

    @app.get("/api/tiles/{z}/{x}/{y}")
    def tile(z: int, x: int, y: int) -> Response:
        body = tiles.get(z, x, y)
        if body is None:
            raise HTTPException(404, "No map here")
        return Response(body, media_type="application/x-protobuf",
                        headers={"Content-Encoding": "gzip", "Cache-Control": "max-age=86400"})

    # One board with typed sizes. Handy for trying the rules and the wind tunnel.
    @app.post("/api/assess")
    def assess(o: Observation) -> Assessment:
        if not (o.width_m and o.height_m and o.clear_m):
            raise HTTPException(422, "Enter the width, height and gap below the board")
        k = o.certificate  # assumes the certified size is also the licensed size
        lost = fees.yearly_shortfall(o.width_m.value, o.height_m.value, k.width_m, k.height_m) if k else None
        return Assessment(findings=rules.check(o), safety=physics.assess(o),
                          fee_shortfall_rs=lost, simulate_url=simulate_url(o))

    # Mounted last so it does not hide the API routes.
    app.mount("/", StaticFiles(directory=ROOT / "web", html=True), name="web")
    return app
