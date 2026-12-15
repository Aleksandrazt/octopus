"""
Настройки сервиса планов
"""

import os
from pathlib import Path
from typing import Final

ROADMAP_FILE: Final = "ROADMAP_FILE"
DEFAULT_ROADMAP_FILE: Final = "docs/progress.md"


def roadmap_file() -> Path:
    """
    Путь к документу с планами; по умолчанию docs/progress.md от рабочего каталога
    """
    return Path(os.environ.get(ROADMAP_FILE) or DEFAULT_ROADMAP_FILE)
