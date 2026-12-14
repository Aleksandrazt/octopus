"""
Точка входа одноразового контейнера secrets-init
"""

import logging
import os
import sys
from pathlib import Path
from typing import Final

from services.secrets_init.specs import secret_specs, service_files
from services.secrets_init.store import SecretStore

DIRECTORY_VARIABLE: Final = "SECRETS_DIR"
DEFAULT_DIRECTORY: Final = "/run/conductor/secrets"
SERVICES_VARIABLE: Final = "SERVICE_SECRETS_DIR"
DEFAULT_SERVICES_DIRECTORY: Final = "/run/conductor/services"

logger = logging.getLogger("services.secrets_init")


def main() -> int:
    """
    Создать недостающие секреты, пересобрать токены Credentials и разложить их по сервисам
    """
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    store = SecretStore(Path(os.environ.get(DIRECTORY_VARIABLE, DEFAULT_DIRECTORY)))
    if not store.directory.is_dir():
        logger.error("Каталог секретов %s не смонтирован", store.directory)
        return 1
    for spec in secret_specs():
        logger.info("%s: %s", spec.file, store.ensure(spec, os.environ))
    store.write_service_tokens()
    services = Path(os.environ.get(SERVICES_VARIABLE, DEFAULT_SERVICES_DIRECTORY))
    for service, files in service_files().items():
        target = services / service
        if not target.is_dir():
            logger.error("Том секретов сервиса %s не смонтирован в %s", service, target)
            return 1
        store.copy_to(target, files)
        logger.info("%s: %s", service, ", ".join(files))
    return 0


if __name__ == "__main__":
    sys.exit(main())
