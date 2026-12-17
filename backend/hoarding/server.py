"""What uvicorn runs. Kept apart so importing the API in tests creates no files."""
import os

from .api import create_app

app = create_app(demo=os.environ.get("HOARDING_DEMO") == "1")
