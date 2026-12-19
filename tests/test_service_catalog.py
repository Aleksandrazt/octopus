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
from services.secrets_init.specs import (
    CREDENTIALS_CONSUMERS,
    CREDENTIALS_SERVICE,
    REDIS_SERVICES,
    SERVICES_WITHOUT_DATABASE,
    WORKER_TOKEN_SERVICES,
    service_files,
)

ROOT: Final = Path(__file__).resolve().parent.parent
COMPOSE: Final = ROOT / "docker-compose.yaml"
FRONTEND_SERVICES: Final = ROOT / "frontend" / "src" / "api" / "services.ts"
EXPORTER_LABELS: Final = ROOT / "frontend" / "src" / "features" / "exporter" / "labels.ts"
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
BLOCK_TITLES: Final = re.compile(r"const BLOCK_TITLES[^{]*\{(.*?)\};", re.DOTALL)
TITLE_KEY: Final = re.compile(r"^\s*\"?([a-z_-]+)\"?:", re.MULTILINE)
URL_VARIABLE: Final = re.compile(r"^([A-Z_]+)_URL=", re.MULTILINE)
COMPOSE_URL_SETTING: Final = re.compile(r"^ +([A-Z_]+_URL):", re.MULTILINE)
SERVICE_ENV_EXAMPLE: Final = re.compile(r"- (\./services/[a-z_]+/\.env\.example)$", re.MULTILINE)
BLOCKS_ENV: Final = "*blocks-env"
ENV_FILE_PATH: Final = re.compile(r"(?:- |path: )(\./services/\S*\.env\S*)$", re.MULTILINE)
SERVICE_ENV_FILE: Final = re.compile(r"\./services/([a-z_-]+)/([a-z_-]*)\.env(?:\.example)?")
SERVICE_NETWORKS: Final = re.compile(r"^ {8}networks:\n((?: {12}- [a-z-]+\n)+)", re.MULTILINE)
LIST_ITEM: Final = re.compile(r"- ([a-z-]+)")
TOP_LEVEL_NETWORK: Final = re.compile(r"^ {4}([a-z-]+):\n((?: {8}.*\n)*)", re.MULTILINE)
OWN_SECRETS_VOLUME: Final = re.compile(r"- secrets-([a-z0-9-]+):/run/octopus/secrets:ro\b")
SECRET_FILE_SETTING: Final = re.compile(
    r"^ +[A-Z_]+_FILE: /run/octopus/secrets/([a-z_-]+)$", re.MULTILINE
)
PUBLISHED_PORTS: Final = re.compile(r"^ {8}ports:\n", re.MULTILINE)
# Своя сеть сервиса для выхода в интернет и опубликованных портов, без соседей
OUTSIDE_SUFFIX: Final = "-outside"
WATCH_SERVICE: Final = "telegram-watch"
# Кроме сервисов с ролями, к базе подключаются разовые контейнеры и exporter
DATABASE_ADMINS: Final = frozenset({"postgres", "db-init", "backup", "exporter"})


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
def compose_networks() -> dict[str, str]:
    """
    Описания сетей Compose по именам
    """
    text = COMPOSE.read_text("utf-8")
    section = text[text.index("\nnetworks:\n") :]
    return {match.group(1): match.group(2) for match in TOP_LEVEL_NETWORK.finditer(section)}


def service_networks(description: str) -> set[str]:
    """
    Сети, к которым подключён сервис
    """
    found = SERVICE_NETWORKS.search(description)
    return set(LIST_ITEM.findall(found.group(1))) if found else set()


def network_members() -> dict[str, set[str]]:
    """
    Сервисы каждой сети Compose
    """
    members: dict[str, set[str]] = {name: set() for name in compose_networks()}
    for name, description in compose_services().items():
        for network in service_networks(description):
            members[network].add(name)
    return members


def neighbours(service: str) -> set[str]:
    """
    Кто видит сервис по общим сетям
    """
    return {
        member for members in network_members().values() if service in members for member in members
    } - {service}


def database_roles() -> set[str]:
    """
    Сервисы Compose с ролью в базе
    """
    return {name for name, text in compose_services().items() if DATABASE_ROLE.search(text)}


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


def test_every_exporter_block_has_russian_title():
    """
    У каждого блока экспортера есть русское название в разделе «Перенос данных»
    """
    titles = BLOCK_TITLES.search(EXPORTER_LABELS.read_text("utf-8"))

    assert titles is not None
    assert set(TITLE_KEY.findall(titles.group(1))) == BLOCKS.keys()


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


def test_every_container_joins_declared_networks():
    """
    Каждый контейнер, кроме secrets-init без сети, подключён к объявленным сетям
    """
    services = compose_services()
    declared = compose_networks().keys()

    assert "network_mode: none" in services["secrets-init"]
    for name, description in services.items():
        if name == "secrets-init":
            continue
        assert service_networks(description), f"{name} без сетей"
        assert service_networks(description) <= declared, name


def test_outside_networks_have_single_member():
    """
    Наружу выходят только собственные сети сервисов и сеть порта просмотра, без соседей

    Общая внешняя сеть дала бы имени сервиса второй адрес: DNS мог вернуть его соседу,
    и соединение зависало бы даже при изоляции контейнеров в этой сети.
    """
    outside = {name for name, text in compose_networks().items() if "internal: true" not in text}
    members = network_members()

    assert outside == {
        name for name in members if name.endswith(OUTSIDE_SUFFIX) or name == "watch-public"
    }
    for name in outside:
        assert len(members[name]) == 1, name
    for name in outside - {"watch-public"}:
        assert members[name] == {name.removesuffix(OUTSIDE_SUFFIX)}, name


def test_published_ports_have_outside_network():
    """
    Контейнер с опубликованным портом подключён к сети без internal: иначе порт не откроется
    """
    outside = {name for name, text in compose_networks().items() if "internal: true" not in text}

    for name, description in compose_services().items():
        if PUBLISHED_PORTS.search(description):
            assert service_networks(description) & outside, name


def test_watch_service_sees_only_tracker():
    """
    Открываемый в сеть сервис просмотра видит только трекер и один в своей внешней сети
    """
    assert neighbours(WATCH_SERVICE) == {"tracker"}
    assert network_members()["watch-public"] == {WATCH_SERVICE}


def test_credentials_reachable_only_by_consumers():
    """
    Credentials видят только его потребители и PostgreSQL
    """
    assert neighbours(CREDENTIALS_SERVICE) <= {*CREDENTIALS_CONSUMERS, "postgres"}


def test_redis_reachable_only_by_its_clients():
    """
    Redis видят только его клиенты
    """
    assert neighbours("redis") == set(REDIS_SERVICES) - {"redis"}


def test_worker_reachable_only_by_task_callers():
    """
    Execution Worker видят Task Manager, Gateway, Development и Credentials
    """
    assert neighbours("execution-worker") <= {
        "task-manager",
        "gateway",
        "development",
        *CREDENTIALS_CONSUMERS,
        CREDENTIALS_SERVICE,
    }


def test_postgres_reachable_only_by_database_users():
    """
    PostgreSQL видят только сервисы с ролями, db-init, backup и exporter
    """
    assert neighbours("postgres") <= database_roles() | DATABASE_ADMINS


def test_secret_files_of_service_come_from_its_volume():
    """
    Каждый *_FILE сервиса указывает на файл, который secrets-init кладёт в его том
    """
    for name, description in compose_services().items():
        volume = OWN_SECRETS_VOLUME.search(description)
        settings = set(SECRET_FILE_SETTING.findall(description))
        if volume is None:
            continue
        owner = volume.group(1)
        assert settings <= set(service_files([owner])[owner]), name


def test_secret_volumes_of_token_holders_are_mounted():
    """
    Сервисы с паролем Redis и токеном Worker получают свои тома секретов
    """
    services = compose_services()

    for name in {*REDIS_SERVICES, *WORKER_TOKEN_SERVICES}:
        assert f"- secrets-{name}:/run/octopus/secrets:ro" in services[name], name


def test_watch_service_listens_on_localhost_without_access_log():
    """
    Сервис просмотра по умолчанию слушает только localhost и не пишет ссылки в журнал
    """
    watch = compose_services()[WATCH_SERVICE]

    assert '"${WATCH_BIND:-127.0.0.1}:' in watch
    assert "- --no-access-log" in watch


def test_no_block_or_service_requires_credentials():
    """
    Credentials удобен, но не обязателен: блоки ставятся без него, а сервисы стартуют, не
    дожидаясь его, и берут секреты из окружения
    """
    catalog = block_catalog()
    needing = [name for name, block in catalog["blocks"].items() if block["requires"]]
    waiting = [
        name
        for name, body in compose_services().items()
        if re.search(rf"depends_on:(?:\n {{12,}}.*)*\n {{12}}{CREDENTIALS_SERVICE}:", body)
    ]

    assert needing == []
    assert waiting == []


def test_services_with_block_addresses_read_blocks_env():
    """
    Сервис, чей шаблон настроек задаёт адрес сервиса блока, читает .env.blocks после шаблона
    и до своего .env: иначе связь с невыбранным блоком не выключается и сервис ходит в
    несуществующий контейнер
    """
    for name, description in compose_services().items():
        templates = SERVICE_ENV_EXAMPLE.findall(description)
        addresses = {
            variable
            for template in templates
            for variable in URL_VARIABLE.findall((ROOT / template).read_text("utf-8"))
        }
        if not {f"{variable}_URL" for variable in addresses} & block_addresses():
            continue
        assert BLOCKS_ENV in description, f"{name} не читает .env.blocks"
        own_env = description.index(templates[0].removesuffix(".example") + "\n")
        assert description.index(templates[0]) < description.index(BLOCKS_ENV) < own_env, name
