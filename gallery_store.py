import os
from pathlib import Path

DB = Path(os.getenv("GALLERY_DB", "/tmp/story-gallery.sqlite3"))
