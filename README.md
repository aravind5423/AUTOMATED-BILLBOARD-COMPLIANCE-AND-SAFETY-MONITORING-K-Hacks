# Automated billboard compliance and safety monitoring

Take a photo of a billboard (a "hoarding" in Indian law). Get back three answers:

1. **Is it legal?** Each finding names the exact clause of the Tamil Nadu rules.
2. **When does it fall?** The wind speed at which its base is expected to give way.
3. **Who is underneath?** The area it would land on.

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
| http://localhost:8000 | 3D wind tunnel |
| http://localhost:8000/docs | API, with a form to try each call |

Run the tests with `python -m pytest` from `backend`.

## Where things live

| Path | Purpose |
|---|---|
| `backend/hoarding/rulebooks/` | The law as data, one file per zone, with sources |
| `backend/hoarding/rules.py` | Checks a billboard against a rulebook |
| `backend/hoarding/physics.py` | Failure wind speed and fall zone |
| `backend/hoarding/fees.py` | Licence fee lost to undeclared area |
| `backend/hoarding/api.py` | Web API that joins them up |
| `web/` | 3D wind tunnel |
| `docs/PLAN.md` | What we build, in what order, and who owns it |
| `docs/ARCHITECTURE.md` | How the parts fit and the data they exchange |

## Limits

The failure speed is a screening estimate for deciding what to inspect first. It cannot
see the foundation and does not replace a structural engineer. Legal findings are leads
for an officer to confirm, not rulings.
