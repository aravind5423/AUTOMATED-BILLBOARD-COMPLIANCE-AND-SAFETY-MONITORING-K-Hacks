"""What uvicorn runs. Kept apart so importing the API in tests creates no files."""
from .api import create_app

app = create_app()
