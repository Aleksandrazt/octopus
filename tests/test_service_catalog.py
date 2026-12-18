"""
Списки сервисов и блоков, разнесённые по коду, Compose и скриптам, согласованы между собой

Сервис стенда перечислен в нескольких местах: в Compose, общем перечислении Service,
списке фронтенда, каталоге блоков установщика, реестре блоков экспортера. Тест не даёт
добавить или убрать сервис только в части из них.
"""

import json
import re
from functools import cache
from pathlib import Path
from typing import Final

from services.common.constant.enums import Service
from services.exporter.blocks import BLOCKS
from services.secrets_init.specs import CREDENTIALS_CONSUMERS, SERVICES_WITHOUT_DATABASE

ROOT: Final = Path(__file__).resolve().parent.parent
COMPOSE: Final = ROOT / "docker-compose.yaml"
FRONTEND_SERVICES: Final = ROOT / "frontend" / "src" / "api" / "services.ts"
BLOCK_CATALOG: Final = ROOT / "scripts" / "windows" / "blocks.json"
GATEWAY_ENV: Final = ROOT / "services" / "gateway" / ".env.example"
# Инфраструктура и разовые контейнеры стенда: в блоки установщика не входят
INFRASTRUCTURE: Final = frozenset({"postgres", "redis", "secrets-init", "db-init", "backup"})
COMPOSE_SERVICE: Final = re.compile(r"^ {4}([a-z][a-z0-9-]*):\s*$", re.MULTILINE)
SERVICE_SECRETS_MOUNT: Final = re.compile(r"- secrets-([a-z0-9-]+):/run/octopus/services/\1\b")
SECTION_MOUNT: Final = re.compile(r"- [a-z_]+:/var/lib/octopus/volumes/([a-z_]+)\b")
DATABASE_ROLE: Final = re.compile(r"DB_PASSWORD_FILE: /run/octopus/secrets/([a-z_]+)_db_password")
FRONTEND_LIST: Final = re.compile(r"export const SERVICES = \[(.*?)\]", re.DOTALL)
QUOTED: Final = re.compile(r'"([a-z-]+)"')
URL_VARIABLE: Final = re.compile(r"^([A-Z_]+)_URL=", re.MULTILINE)
COMPOSE_URL_SETTING: Final = re.compile(r"^ +([A-Z_]+_URL):", re.MULTILINE)
SERVICE_ENV_EXAMPLE: Final = re.compile(r"- (\./services/[a-z_]+/\.env\.example)$", re.MULTILINE)
BLOCKS_ENV: Final = "*blocks-env"
ENV_FILE_PATH: Final = re.compile(r"(?:- |path: )(\./services/\S*\.env\S*)$", re.MULTILINE)
SERVICE_ENV_FILE: Final = re.compile(r"\./services/([a-z_-]+)/([a-z_-]*)\.env(?:\.example)?")


@cache
def compose_services() -> dict[str, str]:
    """
    Описания сервисов Compose по именам: текст от заголовка сервиса до следующего
    """
    text = COMPOSE.read_text("utf-8")
    services_start = text.index("\nservices:\n")
    volumes_start = text.index("\nvolumes:\n")
    body = text[services_start:volumes_start]
    headers = list(COMPOSE_SERVICE.finditer(body))
    ends = [header.start() for header in headers[1:]] + [len(body)]
    return {
        header.group(1): body[header.start() : end]
        for header, end in zip(headers, ends, strict=True)
    }


@cache
def block_catalog() -> dict:
    """
    Каталог блоков установщика
    """
    return json.loads(BLOCK_CATALOG.read_text("utf-8-sig"))


def service_values() -> set[str]:
    """
    Имена сервисов общего перечисления
    """
    return {service.value for service in Service}


def test_frontend_lists_same_services_as_backend():
    """
    Список сервисов фронтенда совпадает с перечислением Service
    """
    listed = FRONTEND_LIST.search(FRONTEND_SERVICES.read_text("utf-8"))

    assert listed is not None
    assert set(QUOTED.findall(listed.group(1))) == service_values()


def test_every_service_runs_in_compose():
    """
    Каждый сервис перечисления запускается в Compose
    """
    assert service_values() <= compose_services().keys()


def test_gateway_knows_address_of_every_service():
    """
    Gateway получает адрес каждого сервиса перечисления
    """
    variables = set(URL_VARIABLE.findall(GATEWAY_ENV.read_text("utf-8")))

    assert variables == {service.name for service in Service}


def test_block_catalog_covers_compose_services():
    """
    Каталог блоков установщика знает все прикладные контейнеры Compose и только их
    """
    catalog = block_catalog()
    listed = [*catalog["core"]["services"]]
    for block in catalog["blocks"].values():
        listed += block["services"]
        assert set(block["requires"]) <= catalog["blocks"].keys()

    assert len(listed) == len(set(listed))
    assert set(listed) == compose_services().keys() - INFRASTRUCTURE


def test_block_catalog_data_matches_exporter_blocks():
    """
    Блоки данных каталога установщика — ровно блоки экспортера
    """
    data = {name for block in block_catalog()["blocks"].values() for name in block["data"]}

    assert data == BLOCKS.keys()


def test_exporter_blocks_have_database_roles():
    """
    Схема каждого блока экспортера принадлежит сервису с ролью в базе
    """
    roles = {role for text in compose_services().values() for role in DATABASE_ROLE.findall(text)}

    assert {spec.schema for spec in BLOCKS.values()} <= roles


def test_file_sections_are_mounted_for_backup_and_exporter():
    """
    Backup и exporter видят тома файлов одних и тех же разделов, и это разделы экспортера
    """
    services = compose_services()
    backup = set(SECTION_MOUNT.findall(services["backup"]))
    exporter = set(SECTION_MOUNT.findall(services["exporter"]))

    assert backup == exporter == {spec.files for spec in BLOCKS.values() if spec.files}


def test_secrets_init_mounts_volume_of_every_secret_consumer():
    """
    secrets-init видит том каждого сервиса с ролью в базе, токеном Credentials или без базы
    """
    services = compose_services()
    mounted = set(SERVICE_SECRETS_MOUNT.findall(services["secrets-init"]))
    roles = {
        name
        for name, text in services.items()
        if DATABASE_ROLE.search(text) and name not in INFRASTRUCTURE
    }

    assert roles <= mounted
    assert set(CREDENTIALS_CONSUMERS) <= mounted
    assert SERVICES_WITHOUT_DATABASE <= mounted
    assert not roles & SERVICES_WITHOUT_DATABASE


def block_addresses() -> set[str]:
    """
    Переменные адресов сервисов блоков, которые гасит .env.blocks
    """
    return {
        f"{service.replace('-', '_').upper()}_URL"
        for block in block_catalog()["blocks"].values()
        for service in block["services"]
    }


def test_block_addresses_are_not_hardcoded_in_compose():
    """
    Адрес сервиса блока не задаётся в environment: оно важнее .env.blocks и не даёт
    выключить связь с невыбранным блоком
    """
    hardcoded = {
        name: found
        for name, text in compose_services().items()
        if (found := set(COMPOSE_URL_SETTING.findall(text)) & block_addresses())
    }

    assert hardcoded == {}


def test_watch_service_takes_tracker_address_from_blocks_env():
    """
    Сервис просмотра читает свои файлы настроек, а не настройки бота, и теряет адрес трекера
    без блока трекера
    """
    watch = compose_services()["telegram-watch"]

    assert "- ./services/telegram/watch.env.example" in watch
    assert "path: ./services/telegram/watch.env\n" in watch
    assert SERVICE_ENV_EXAMPLE.findall(watch) == []
    assert "services/telegram/.env" not in watch
    assert watch.index("watch.env.example") < watch.index(BLOCKS_ENV)


def test_service_reads_only_own_env_files():
    """
    Сервис читает только свою пару файлов настроек: шаблон .env.example и необязательный .env
    из своего каталога. Чужие файлы настроек не подключаются, разным сервисам — разные файлы
    """
    owners: dict[str, str] = {}
    for name, description in compose_services().items():
        if name not in INFRASTRUCTURE:
            assert "path: ./.env\n" not in description, f"{name} читает .env стенда"
        if not (paths := ENV_FILE_PATH.findall(description)):
            continue
        stems = {SERVICE_ENV_FILE.fullmatch(path).groups() for path in paths}
        assert len(stems) == 1, f"{name} читает файлы настроек нескольких сервисов: {paths}"
        ((directory, prefix),) = stems
        template = f"./services/{directory}/{prefix}.env.example"
        assert paths == [template, f"./services/{directory}/{prefix}.env"], name
        owner = owners.setdefault(template, name)
        assert owner == name, f"{template} читают {owner} и {name}"
