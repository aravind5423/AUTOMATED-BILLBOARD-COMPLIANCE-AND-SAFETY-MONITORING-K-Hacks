"""Printable show cause drafts. Use one check for the facts, measurements and photo."""
from datetime import datetime
from html import escape
from io import BytesIO
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from . import inspect, rules
from .chennai import IST
from .photos import Photos
from .store import Store


class DraftUnavailable(ValueError):
    """The board's current record does not support a draft."""


def draft(store: Store, photos: Photos, board_id: str) -> bytes:
    board = store.board(board_id)
    if board is None:
        raise KeyError(board_id)
    if not inspect.notice_info(board)["can_draft_notice"]:
        raise DraftUnavailable("A draft needs a flagged licensed hoarding with no open notice")

    visit = next((v for v in store.visits(board_id) if not v["data"].get("tree_only")), None)
    report = next((r for r in store.reports(board_id) if r["result"]["state"] == "breaks_rule"), None)
    if visit and (not report or visit["at"] >= report["at"]):
        data, at, source = visit["data"], visit["at"], "Technician visit"
        photo_id = data["photo_id"]
    elif report:
        data, at, source = report["result"], report["at"], "Citizen report"
        photo_id = report["request"]["photo_id"]
    else:
        raise DraftUnavailable("This board needs a visit or report before a draft can be prepared")
    stamp = datetime.fromisoformat(at).astimezone(IST)
    return _render(board, data, f"{source} on {stamp:%d %b %Y}", photos.path(photo_id) if photo_id else None)


INK, SOFT, LINE = "#211A14", "#5F5346", "#D6CBB6"
BODY = ParagraphStyle("body", fontName="Helvetica", fontSize=11, leading=15, textColor=HexColor(INK), spaceAfter=5)
HEAD = ParagraphStyle("heading", parent=BODY, fontName="Helvetica-Bold", fontSize=14, leading=18,
                      spaceBefore=12, keepWithNext=True)
SMALL = ParagraphStyle("note", parent=BODY, fontSize=10, leading=13, textColor=HexColor(SOFT))


def _text(value: str, style=BODY) -> Paragraph:
    return Paragraph(escape(value), style)


def _sizes(data: dict, cert: dict | None) -> Table:
    measured = data["measured"]
    rows = [["Dimension", "Measured", "Licensed"]]
    for name, key in [("Width", "width_m"), ("Height", "height_m"), ("Gap below", "clear_m")]:
        m = measured[key] if measured else None
        value = f"{m['value']:.1f} ± {m['sigma']:.1f} m" if m else "Not measured"
        rows.append([name, value, f"{cert[key]:.1f} m" if cert else "Unknown"])
    return Table(rows, colWidths=[150, 186, 151], rowHeights=21, style=TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), HexColor("#F7F1E3")),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("TEXTCOLOR", (0, 0), (-1, -1), HexColor(INK)),
        ("LINEBELOW", (0, 1), (-1, -1), 0.5, HexColor(LINE)),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
    ]))


def _render(board: dict, data: dict, source: str, photo: Path | None) -> bytes:
    book = rules.load_book("hoarding")
    rule = book["notice"]
    label = "SAMPLE   /   DRAFT" if board["sample"] else "DRAFT"
    output = BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, leftMargin=48, rightMargin=48, topMargin=68,
                            bottomMargin=58, title=f"Draft notice for {board['id']}", author="Chennai billboards")

    def frame(c, _doc):
        width, height = A4
        c.setFillColor(HexColor(INK))
        c.setFont("Helvetica-Bold", 11)
        c.drawString(54, height - 44, f"Chennai billboards   /   {board['id']}")
        c.setFillColor(HexColor("#A3102F"))
        c.drawRightString(width - 54, height - 44, label)
        c.setStrokeColor(HexColor(LINE))
        c.line(54, height - 56, width - 54, height - 56)
        c.line(54, 48, width - 54, 48)
        c.setFillColor(HexColor(SOFT))
        c.setFont("Helvetica", 10)
        c.drawString(54, 31, "For officer review only. Check the evidence and current rules before issue.")
        c.drawRightString(width - 54, 31, f"Page {c.getPageNumber()}")

    location = ", ".join(filter(None, [board["street"], board["zone_name"], f"Ward {board['ward']}"]))
    story = [
        _text("Show cause notice", ParagraphStyle("title", parent=HEAD, fontSize=24, leading=28, spaceBefore=0)),
        _text(f"{book['title']}   /   {rule['clause']}", SMALL),
        Spacer(1, 8),
        _text(f"To {board['licensee'] or 'Licensee to be confirmed'}   /   Licence {board['licence_no']}"),
        _text(f"Hoarding at {location}"),
        _text("Address on licence for registered post ______________________________________", SMALL),
        _text("Proposed grounds for review", HEAD),
        _text(board["state_why"]),
    ]
    for finding in data["findings"]:
        if finding["status"] == "violation":
            story.append(KeepTogether([_text(f"{finding['clause']}   /   {finding['summary']}"),
                                       _text(finding["detail"], SMALL)]))
    if not any(f["status"] == "violation" for f in data["findings"]):
        story.append(_text("No specific clause identified. Confirm the applicable licence condition or rule.", SMALL))
    story.extend([_text(source, HEAD), _sizes(data, board["certificate"])])
    if data["measured"]:
        story.append(_text("The margin beside each measurement is one standard deviation.", SMALL))
    if photo:
        image = Image(str(photo), width=485, height=145, kind="proportional")
        image.hAlign = "LEFT"
        story.append(KeepTogether([Spacer(1, 6), image]))
    else:
        story.append(_text("No photo available for this record.", SMALL))
    story.append(KeepTogether([
        _text("Reply requested", HEAD),
        _text(f"Please explain to the Commissioner within {rule['reply_days']} days of receiving this notice "
              "why the licence should remain in force. Include any records that support your reply."),
        _text("Reply address __________________________________________________________", SMALL),
        Spacer(1, 24),
        _text("Officer name and signature __________________________________   Date ______________", SMALL),
    ]))
    doc.build(story, onFirstPage=frame, onLaterPages=frame)
    return output.getvalue()
