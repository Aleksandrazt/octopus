"""
Тома файлов разделов, смонтированные в контейнер копий или экспорта
"""

from pathlib import Path
from typing import Final

DEFAULT_VOLUMES_DIR: Final = "/var/lib/octopus/volumes"
# Сервисы пишут файлы от этого пользователя, восстановленные файлы отдаются ему
FILES_OWNER: Final = 10001


def mounted_sections(volumes_dir: Path) -> tuple[str, ...]:
    """
    Разделы, тома которых смонтированы подкаталогами volumes_dir, по алфавиту

    Набор разделов задаёт docker-compose.yaml: том нового раздела достаточно
    смонтировать, а убранный из стенда раздел просто не попадает в копию.
    """
    if not volumes_dir.is_dir():
        return ()
    return tuple(
        sorted(
            path.name
            for path in volumes_dir.iterdir()
            if path.is_dir() and not path.name.startswith(".")
        )
    )
