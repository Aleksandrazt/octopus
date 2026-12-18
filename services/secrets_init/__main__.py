"""
Точка входа одноразового контейнера secrets-init
"""

import logging
import os
import sys
from pathlib import Path
from typing import Final

from services.secrets_init.specs import EXPORTER_WRITABLE_SERVICES, secret_specs, service_files
from services.secrets_init.store import SecretStore

DIRECTORY_VARIABLE: Final = "SECRETS_DIR"
DEFAULT_DIRECTORY: Final = "/run/octopus/secrets"
SERVICES_VARIABLE: Final = "SERVICE_SECRETS_DIR"
DEFAULT_SERVICES_DIRECTORY: Final = "/run/octopus/services"

logger = logging.getLogger("services.secrets_init")


def mounted_services(directory: Path) -> list[str]:
    """
    Сервисы стенда: тома secrets-<сервис> смонтированы подкаталогами directory

    Состав стенда задаёт docker-compose.yaml, поэтому сервис без тома просто не
    получает секретов и не мешает запуску остальных.
    """
    if not directory.is_dir():
        logger.warning("Каталог томов сервисов %s не смонтирован", directory)
        return []
    return sorted(path.name for path in directory.iterdir() if path.is_dir())


def exporter_writable(master: Path, services: Path, installed: list[str]) -> list[Path]:
    """
    Каталоги секретов, куда exporter дописывает ключи при импорте
    """
    return [master, *(services / name for name in EXPORTER_WRITABLE_SERVICES if name in installed)]


def main() -> int:
    """
    Создать недостающие секреты, пересобрать токены Credentials и разложить их по сервисам
    """
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    store = SecretStore(Path(os.environ.get(DIRECTORY_VARIABLE, DEFAULT_DIRECTORY)))
    if not store.directory.is_dir():
        logger.error("Каталог секретов %s не смонтирован", store.directory)
        return 1
    services = Path(os.environ.get(SERVICES_VARIABLE, DEFAULT_SERVICES_DIRECTORY))
    installed = mounted_services(services)
    for spec in secret_specs(installed):
        logger.info("%s: %s", spec.file, store.ensure(spec, os.environ))
    store.write_service_tokens()
    for service, files in service_files(installed).items():
        store.copy_to(services / service, files)
        logger.info("%s: %s", service, ", ".join(files) or "нет секретов")
    for directory in exporter_writable(store.directory, services, installed):
        store.grant_writer(directory)
    return 0


if __name__ == "__main__":
    sys.exit(main())
