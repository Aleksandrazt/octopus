"""
Экспортер: ключи Credentials, совместимость схем, архив, файлы и слияние строк без дублей
"""

import io
import json
import logging
import tarfile
from datetime import UTC, datetime, timedelta
from os import environ

import psycopg
import pytest

from services.common.backup_format import crypto
from services.common.backup_format.crypto import KdfParams, WrongPassphraseError
from services.common.backup_format.storage import BackupNotFoundError
from services.common.db.admin import AdminSettings
from services.exporter import __main__ as cli
from services.exporter.archive import (
    ExportArchiveError,
    TableEntry,
    extract_export,
)
from services.exporter.blocks import (
    CREDENTIALS_KEYS_FILE,
    BlockSpec,
    CredentialsKeysPolicy,
    SecretsLayout,
)
from services.exporter.catalog import Column, ForeignKey, Table, dependency_order
from services.exporter.config import ARCHIVE_PREFIX, ExporterSettings
from services.exporter.conflicts import ConflictPolicy
from services.exporter.database import ExportedBlock, PostgresExchange, TableResult
from services.exporter.files import merge_tree
from services.exporter.keyring import KeyringError, merge_keyring
from services.exporter.plan import plan_block
from services.exporter.service import (
    BlockSelectionError,
    BlockStatus,
    ExportService,
)

PASSPHRASE = "correct horse battery"
KEY_A = "k1:" + "A" * 43 + "="
KEY_B = "k1:" + "B" * 43 + "="
KEY_C = "k2:" + "C" * 43 + "="
NOW = datetime(2026, 12, 17, 3, 0, tzinfo=UTC)
FAST_KDF = KdfParams(log_n=4, r=1, p=1)


@pytest.fixture(autouse=True)
def fast_kdf(monkeypatch):
    """
    Быстрый scrypt, чтобы тесты шифрования не ждали секунды
    """
    original = crypto.EncryptingWriter.__init__

    def init(self, target, passphrase, *, kdf=None, chunk_bytes=crypto.DEFAULT_CHUNK_BYTES):
        original(self, target, passphrase, kdf=FAST_KDF, chunk_bytes=chunk_bytes)

    monkeypatch.setattr(crypto.EncryptingWriter, "__init__", init)


# --- ключи Credentials


def test_same_key_under_another_id_is_not_duplicated():
    """
    Ключ, который уже есть на стенде, не добавляется, записи переходят на его id
    """
    merge = merge_keyring(f"{KEY_C.replace('k2', 'k7')}", KEY_C)

    assert not merge.changed
    assert merge.renamed == {"k2": "k7"}


def test_conflicting_key_id_gets_new_id_and_active_key_stays_first():
    """
    Чужой ключ с тем же id получает новый id, активным остаётся ключ стенда
    """
    merge = merge_keyring(KEY_A, KEY_B)

    new_id = merge.renamed["k1"]
    assert new_id != "k1" and new_id.startswith("i")
    assert merge.text.split(",")[0] == KEY_A
    assert merge.text.split(",")[1] == KEY_B.replace("k1", new_id)
    assert merge_keyring(merge.text, KEY_B).renamed == {"k1": new_id}


def test_free_key_id_is_kept():
    """
    Ключ архива со свободным id добавляется как есть
    """
    merge = merge_keyring(KEY_A, KEY_C)

    assert merge.added == ("k2",)
    assert merge.renamed == {"k2": "k2"}


def test_damaged_keyring_is_rejected():
    """
    Повреждённый список ключей не сливается
    """
    with pytest.raises(KeyringError):
        merge_keyring(KEY_A, "без-двоеточия")


def test_credentials_policy_writes_keys_only_outside_dry_run(tmp_path):
    """
    Проверка без изменений не трогает файл ключей стенда, а без тома Credentials
    отчёт просит перезапустить сервис
    """
    staged, secrets = tmp_path / "staged", tmp_path / "secrets"
    staged.mkdir()
    secrets.mkdir()
    (staged / CREDENTIALS_KEYS_FILE).write_text(KEY_B, "utf-8")
    (secrets / CREDENTIALS_KEYS_FILE).write_text(KEY_A, "utf-8")
    policy = CredentialsKeysPolicy()
    layout = SecretsLayout(secrets)

    dry = policy.prepare_import(staged, layout, dry_run=True)
    assert (secrets / CREDENTIALS_KEYS_FILE).read_text("utf-8") == KEY_A

    prepared = policy.prepare_import(staged, layout, dry_run=False)
    again = policy.prepare_import(staged, layout, dry_run=False)

    assert prepared == dry
    assert (secrets / CREDENTIALS_KEYS_FILE).read_text("utf-8").startswith(KEY_A + ",")
    assert set(prepared.rewrites["key_id"]) == {"k1"}
    assert prepared.restart == ("credentials",)
    assert again.rewrites == prepared.rewrites and again.restart == ()


def test_credentials_policy_updates_service_copy_of_keys(tmp_path):
    """
    Ключи пишутся и в копию в томе Credentials: сервис перечитает её сам, перезапуск не нужен
    """
    staged, secrets, services = tmp_path / "staged", tmp_path / "secrets", tmp_path / "services"
    for directory in (staged, secrets, services / "credentials"):
        directory.mkdir(parents=True)
    (staged / CREDENTIALS_KEYS_FILE).write_text(KEY_B, "utf-8")
    (secrets / CREDENTIALS_KEYS_FILE).write_text(KEY_A, "utf-8")
    (services / "credentials" / CREDENTIALS_KEYS_FILE).write_text(KEY_A, "utf-8")

    prepared = CredentialsKeysPolicy().prepare_import(
        staged, SecretsLayout(secrets, services), dry_run=False
    )

    master = (secrets / CREDENTIALS_KEYS_FILE).read_text("utf-8")
    assert (services / "credentials" / CREDENTIALS_KEYS_FILE).read_text("utf-8") == master
    assert prepared.restart == ()


# --- совместимость схем


def column(name, *, required=False, generated=False):
    """
    Колонка таблицы для плана
    """
    return Column(name, "text", required, not required, False, generated)


def table(name, *columns, foreign_keys=()):
    """
    Таблица стенда для плана
    """
    return Table("block", name, {item.name: item for item in columns}, ("id",), foreign_keys)


def test_matching_schema_imports_all_columns():
    """
    Одинаковые схемы переносятся целиком
    """
    plan = plan_block(
        {"items": TableEntry(("id", "title"), 2)},
        {"items": table("items", column("id", required=True), column("title"))},
        allow_partial=False,
    )

    assert plan.possible
    assert plan.tables[0].columns == ("id", "title")


def test_newer_stand_fills_new_columns_by_default():
    """
    Архив старой сборки подходит стенду, где добавилась колонка со значением по умолчанию
    """
    plan = plan_block(
        {"items": TableEntry(("id",), 1)},
        {"items": table("items", column("id", required=True), column("added"))},
        allow_partial=False,
    )

    assert plan.possible


def test_older_stand_needs_explicit_partial_import():
    """
    Если стенд старее архива, потеря колонок и таблиц требует явного разрешения
    """
    source = {"items": TableEntry(("id", "extra"), 1), "new_table": TableEntry(("id",), 3)}
    target = {"items": table("items", column("id", required=True))}

    strict = plan_block(source, target, allow_partial=False)
    partial = plan_block(source, target, allow_partial=True)

    assert not strict.possible
    assert len(strict.problems) == 2
    assert partial.possible
    assert partial.tables[0].columns == ("id",)
    assert partial.tables[0].dropped_columns == ("extra",)
    assert len(partial.warnings) == 2


def test_required_column_missing_in_archive_blocks_import():
    """
    Обязательную колонку без значения по умолчанию нечем заполнить даже при partial
    """
    plan = plan_block(
        {"items": TableEntry(("id",), 1)},
        {"items": table("items", column("id", required=True), column("must", required=True))},
        allow_partial=True,
    )

    assert not plan.possible


def test_parents_are_inserted_before_children():
    """
    Порядок вставки следует внешним ключам, ссылка на себя не мешает
    """
    tables = {
        "child": table(
            "child", column("id"), foreign_keys=(ForeignKey(("p",), "block", "parent", ("id",)),)
        ),
        "parent": table(
            "parent", column("id"), foreign_keys=(ForeignKey(("up",), "block", "parent", ("id",)),)
        ),
    }

    assert dependency_order(tables) == ["parent", "child"]


# --- архив


def tar_bytes(files: dict[str, bytes]) -> bytes:
    """
    Несжатый tar из словаря путь → содержимое
    """
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def manifest_bytes(blocks: dict) -> bytes:
    """
    Опись архива с заданными блоками
    """
    raw = {
        "created_at": "2026-12-17T03:00:00+00:00",
        "postgres_version": "18.7",
        "blocks": blocks,
        "format": "octopus-export",
        "version": 1,
    }
    return json.dumps(raw).encode("utf-8")


def test_manifest_rejects_unsafe_names(tmp_path):
    """
    Имя таблицы из чужой описи не может стать путём или SQL
    """
    data = manifest_bytes(
        {
            "diary": {
                "schema": "diary",
                "revision": None,
                "tables": {"../x": {"columns": ["id"], "rows": 0}},
            }
        }
    )

    with pytest.raises(ExportArchiveError, match="Недопустимое имя"):
        extract_export(io.BytesIO(tar_bytes({"manifest.json": data})), tmp_path)


def test_archive_must_match_manifest(tmp_path):
    """
    Таблица из описи обязана лежать в архиве, лишние части не принимаются
    """
    block = {
        "diary": {
            "schema": "diary",
            "revision": "0006",
            "tables": {"entries": {"columns": ["id"], "rows": 1}},
        }
    }
    missing = tar_bytes({"manifest.json": manifest_bytes(block)})
    extra = tar_bytes({"evil.sh": b"x", "manifest.json": manifest_bytes({})})

    with pytest.raises(ExportArchiveError, match="нет entries"):
        extract_export(io.BytesIO(missing), tmp_path / "a")
    with pytest.raises(ExportArchiveError, match="не из описи"):
        extract_export(io.BytesIO(extra), tmp_path / "b")


# --- файлы разделов


def test_file_merge_never_overwrites_or_duplicates(tmp_path):
    """
    Новые файлы копируются, одинаковые пропускаются, другие остаются как на стенде
    """
    source, target = tmp_path / "source", tmp_path / "target"
    (source / "a").mkdir(parents=True)
    (target / "a").mkdir(parents=True)
    (source / "a" / "new.jpg").write_bytes(b"new")
    (source / "same.jpg").write_bytes(b"same")
    (source / "other.jpg").write_bytes(b"archive")
    (target / "same.jpg").write_bytes(b"same")
    (target / "other.jpg").write_bytes(b"stand")

    dry = merge_tree(source, target, owner=None, dry_run=True)
    assert not (target / "a" / "new.jpg").exists()
    result = merge_tree(source, target, owner=None, dry_run=False)
    again = merge_tree(source, target, owner=None, dry_run=False)

    assert dry == result
    assert (result.copied, result.identical, result.conflicts) == (1, 1, ("other.jpg",))
    assert (target / "a" / "new.jpg").read_bytes() == b"new"
    assert (target / "other.jpg").read_bytes() == b"stand"
    assert again.copied == 0 and again.identical == 2


# --- сценарии сервиса с базой-заглушкой


class FakeExchange:
    """
    База стенда в памяти: строки таблицы items блока по ключу id
    """

    def __init__(self, schemas, rows=None):
        """
        Установленные схемы и строки
        """
        self.schemas = set(schemas)
        self.rows = {schema: dict(rows or {}) for schema in schemas}
        self.rewrites = []
        self.policies = []

    def server_version(self):
        """
        Версия сервера
        """
        return "18.7"

    def installed(self, schemas):
        """
        Установленные схемы
        """
        return self.schemas & set(schemas)

    def export(self, schemas, path_for):
        """
        Выгрузить строки в CSV
        """
        result = {}
        for block, schema in schemas.items():
            path = path_for(block, "items")
            path.parent.mkdir(parents=True, exist_ok=True)
            lines = ["id,key_id", *(f"{key},{value}" for key, value in self.rows[schema].items())]
            path.write_text("\n".join(lines) + "\n", "utf-8")
            result[block] = ExportedBlock(
                "0001", {"items": TableEntry(("id", "key_id"), len(self.rows[schema]))}
            )
        return result

    def plan(self, schema, tables, *, allow_partial):
        """
        Совпадающая схема
        """
        target = {"items": table("items", column("id", required=True), column("key_id"))}
        return plan_block(tables, target, allow_partial=allow_partial)

    def merge(self, schema, plan, path_for, rewrites, *, dry_run, on_conflict, update_matched):
        """
        Добавить строки, которых нет
        """
        self.rewrites.append(dict(rewrites))
        self.policies.append((schema, on_conflict, update_matched))
        lines = path_for("items").read_text("utf-8").splitlines()[1:]
        mapping = rewrites.get("key_id", {})
        incoming = {
            key: mapping.get(value, value) for key, value in (line.split(",") for line in lines)
        }
        new = {key: value for key, value in incoming.items() if key not in self.rows[schema]}
        if not dry_run:
            self.rows[schema].update(new)
        return {"items": TableResult(len(incoming), len(new))}


def make_service(tmp_path, name, database, blocks):
    """
    Сервис экспортера со своими каталогами стенда
    """
    root = tmp_path / name
    settings = ExporterSettings(
        export_dir=tmp_path / "exports",
        secrets_dir=root / "secrets",
        volumes_dir=root / "volumes",
        admin=AdminSettings("db", 5432, "octopus", "admin", "secret"),
        files_owner=None,
    )
    settings.secrets_dir.mkdir(parents=True)
    for spec in blocks.values():
        if spec.files:
            settings.section_dir(spec.files).mkdir(parents=True)
    storage = settings.archive_storage()
    clock = iter(NOW + timedelta(seconds=step) for step in range(100))
    return ExportService(
        settings, database, storage, blocks=blocks, clock=lambda: next(clock)
    ), settings


BLOCKS = {
    "credentials": BlockSpec("credentials", "credentials", policy=CredentialsKeysPolicy()),
    "diary": BlockSpec("diary", "diary", files="diary"),
    "wishlist": BlockSpec("wishlist", "wishlist"),
}


def test_export_and_import_between_stands_without_duplicates(tmp_path):
    """
    Данные переезжают на стенд с уже существующими данными, повтор ничего не добавляет
    """
    source_db = FakeExchange(["credentials", "diary"], {"1": "k1", "2": "k1"})
    source, source_settings = make_service(tmp_path, "source", source_db, BLOCKS)
    (source_settings.secrets_dir / CREDENTIALS_KEYS_FILE).write_text(KEY_B, "utf-8")
    (source_settings.section_dir("diary") / "photo.jpg").write_bytes(b"jpeg")
    created = source.export(PASSPHRASE)

    target_db = FakeExchange(["credentials", "diary", "wishlist"], {"1": "k1"})
    target, target_settings = make_service(tmp_path, "target", target_db, BLOCKS)
    (target_settings.secrets_dir / CREDENTIALS_KEYS_FILE).write_text(KEY_A, "utf-8")

    first = target.import_archive(created.path.name, PASSPHRASE)
    second = target.import_archive("latest", PASSPHRASE)

    assert created.path.name.startswith(ARCHIVE_PREFIX)
    assert set(created.manifest.blocks) == {"credentials", "diary"}
    assert [block.status for block in first.blocks] == [BlockStatus.IMPORTED] * 2
    assert first.blocks[0].tables["items"] == TableResult(2, 1)
    assert second.blocks[0].tables["items"] == TableResult(2, 0)
    new_id = target_db.rewrites[0]["key_id"]["k1"]
    assert target_db.rows["credentials"]["2"] == new_id
    assert target_db.rows["credentials"]["1"] == "k1"
    assert (target_settings.section_dir("diary") / "photo.jpg").read_bytes() == b"jpeg"
    assert second.blocks[1].files.identical == 1
    assert first.restart == ("credentials",)
    assert second.restart == ()


def test_conflict_policy_reaches_rows_and_files(tmp_path):
    """
    «Взять из архива» заменяет и файлы; записи Credentials с чужим id не переписываются
    """
    source, source_settings = make_service(
        tmp_path, "source", FakeExchange(["credentials", "diary"]), BLOCKS
    )
    target_db = FakeExchange(["credentials", "diary"])
    target, target_settings = make_service(tmp_path, "target", target_db, BLOCKS)
    for settings, content in ((source_settings, "архив"), (target_settings, "стенд")):
        (settings.secrets_dir / CREDENTIALS_KEYS_FILE).write_text(KEY_A, "utf-8")
        (settings.section_dir("diary") / "photo.jpg").write_text(content, "utf-8")
    source.export(PASSPHRASE)
    photo = target_settings.section_dir("diary") / "photo.jpg"

    newer = target.import_archive("latest", PASSPHRASE, on_conflict=ConflictPolicy.NEWER)
    assert newer.blocks[1].files.conflicts == ("photo.jpg",)
    assert photo.read_text("utf-8") == "стенд"

    archive = target.import_archive("latest", PASSPHRASE, on_conflict=ConflictPolicy.ARCHIVE)
    assert archive.blocks[1].files.replaced == 1
    assert photo.read_text("utf-8") == "архив"
    assert target_db.policies[-2:] == [
        ("credentials", ConflictPolicy.ARCHIVE, False),
        ("diary", ConflictPolicy.ARCHIVE, True),
    ]


def test_block_missing_on_target_is_skipped(tmp_path):
    """
    Блок, которого нет в сборке стенда, пропускается, остальные импортируются
    """
    source, _ = make_service(tmp_path, "source", FakeExchange(["diary", "wishlist"]), BLOCKS)
    created = source.export(PASSPHRASE)
    target, _ = make_service(tmp_path, "target", FakeExchange(["diary"]), BLOCKS)

    result = target.import_archive(created.path.name, PASSPHRASE)

    statuses = {block.name: block.status for block in result.blocks}
    assert statuses == {"diary": BlockStatus.IMPORTED, "wishlist": BlockStatus.SKIPPED}
    assert not result.failed


def test_export_selection_is_checked(tmp_path):
    """
    Неизвестный или не установленный блок выгрузить нельзя
    """
    service, _ = make_service(tmp_path, "source", FakeExchange(["diary"]), BLOCKS)

    with pytest.raises(BlockSelectionError, match="неизвестные блоки: nope"):
        service.export(PASSPHRASE, ["nope"])
    with pytest.raises(BlockSelectionError, match="нет на стенде: wishlist"):
        service.export(PASSPHRASE, ["wishlist"])
    assert not list((tmp_path / "exports").glob("*"))


def test_dry_run_changes_nothing(tmp_path):
    """
    Проверка импорта считает добавляемое, но не меняет стенд
    """
    source, source_settings = make_service(
        tmp_path, "source", FakeExchange(["diary"], {"1": "x"}), BLOCKS
    )
    (source_settings.section_dir("diary") / "photo.jpg").write_bytes(b"jpeg")
    created = source.export(PASSPHRASE)
    target_db = FakeExchange(["diary"])
    target, target_settings = make_service(tmp_path, "target", target_db, BLOCKS)

    result = target.import_archive(created.path.name, PASSPHRASE, dry_run=True)

    assert result.blocks[0].tables["items"].inserted == 1
    assert result.blocks[0].files.copied == 1
    assert target_db.rows["diary"] == {}
    assert not list(target_settings.section_dir("diary").iterdir())


def test_wrong_passphrase_imports_nothing(tmp_path):
    """
    С неверным паролем архив не читается и стенд не меняется
    """
    source, _ = make_service(tmp_path, "source", FakeExchange(["diary"], {"1": "x"}), BLOCKS)
    created = source.export(PASSPHRASE)
    target_db = FakeExchange(["diary"])
    target, _ = make_service(tmp_path, "target", target_db, BLOCKS)

    with pytest.raises(WrongPassphraseError, match="этому архиву"):
        target.import_archive(created.path.name, "wrong passphrase!")
    assert target_db.rows["diary"] == {}


def test_cli_parses_block_lists():
    """
    Блоки задаются списком через запятую
    """
    args = cli.parse_args(["import", "latest", "--blocks", "diary, tracker", "--dry-run"])

    assert args.blocks == ["diary", "tracker"]
    assert args.dry_run and not args.allow_partial


# --- слияние строк в настоящем PostgreSQL

SCHEMA = "exporter_test"
DDL = f"""
DROP SCHEMA IF EXISTS {SCHEMA} CASCADE;
CREATE SCHEMA {SCHEMA};
CREATE TABLE {SCHEMA}.alembic_version (version_num varchar(32) PRIMARY KEY);
INSERT INTO {SCHEMA}.alembic_version VALUES ('0002');
CREATE TABLE {SCHEMA}.folders (
    id uuid PRIMARY KEY,
    parent_id uuid REFERENCES {SCHEMA}.folders (id),
    name text NOT NULL UNIQUE,
    code text UNIQUE
);
CREATE TABLE {SCHEMA}.notes (
    id uuid PRIMARY KEY,
    folder_id uuid REFERENCES {SCHEMA}.folders (id) ON DELETE CASCADE,
    body text,
    tags text[] NOT NULL DEFAULT '{{}}',
    meta jsonb,
    body_length int GENERATED ALWAYS AS (length(body)) STORED
);
CREATE TABLE {SCHEMA}.counters (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    label text NOT NULL
);
"""
FOLDER_ROOT = "00000000-0000-0000-0000-000000000001"
FOLDER_CHILD = "00000000-0000-0000-0000-000000000002"
FOLDER_OTHER = "00000000-0000-0000-0000-000000000003"
NOTE_A = "00000000-0000-0000-0000-00000000000a"
NOTE_B = "00000000-0000-0000-0000-00000000000b"


@pytest.fixture
def postgres():
    """
    Администратор тестовой базы PostgreSQL из DB_* и чистая тестовая схема
    """
    if environ.get("OCTOPUS_TEST_POSTGRES") != "1":
        pytest.skip("Для теста PostgreSQL задай OCTOPUS_TEST_POSTGRES=1 и DB_*")
    admin = AdminSettings(
        host=environ["DB_HOST"],
        port=int(environ.get("DB_PORT", "5432")),
        database=environ["DB_NAME"],
        user=environ["DB_USER"],
        password=environ["DB_PASSWORD"],
    )
    connection = psycopg.connect(
        host=admin.host,
        port=admin.port,
        dbname=admin.database,
        user=admin.user,
        password=admin.password,
        autocommit=True,
    )
    connection.execute(DDL)
    yield admin, connection
    connection.execute(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE")
    connection.close()


def seed(connection):
    """
    Строки с вложенными папками, массивами, JSON, NULL и пустой строкой
    """
    connection.execute(
        f"INSERT INTO {SCHEMA}.folders VALUES (%s, NULL, 'root'), (%s, %s, 'child')",
        (FOLDER_ROOT, FOLDER_CHILD, FOLDER_ROOT),
    )
    connection.execute(
        f"""INSERT INTO {SCHEMA}.notes (id, folder_id, body, tags, meta) VALUES
            (%s, %s, 'строка, с "кавычками"\nи переводом', ARRAY['a','b'], '{{"k": [1, null]}}'),
            (%s, NULL, '', '{{}}', NULL)""",
        (NOTE_A, FOLDER_CHILD, NOTE_B),
    )
    connection.execute(f"INSERT INTO {SCHEMA}.counters (label) VALUES ('one'), ('two')")


def snapshot(connection):
    """
    Содержимое таблиц для сравнения
    """
    return {
        name: connection.execute(f"SELECT * FROM {SCHEMA}.{name} ORDER BY 1").fetchall()
        for name in ("folders", "notes", "counters")
    }


def export_rows(exchange, tmp_path):
    """
    Выгрузить тестовую схему и вернуть описание таблиц
    """
    exported = exchange.export({"test": SCHEMA}, lambda block, name: tmp_path / f"{name}.csv")
    return exported["test"]


def test_postgres_round_trip_restores_every_value(postgres, tmp_path):
    """
    Выгрузка и загрузка в пустую схему возвращают строки как были
    """
    admin, connection = postgres
    seed(connection)
    before = snapshot(connection)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.notes, {SCHEMA}.folders, {SCHEMA}.counters")

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    results = exchange.merge(SCHEMA, plan, lambda name: tmp_path / f"{name}.csv", {}, dry_run=False)

    assert exported.revision == "0002"
    assert "body_length" not in exported.tables["notes"].columns
    assert snapshot(connection) == before
    assert results["folders"] == TableResult(2, 2)
    next_id = connection.execute(
        f"INSERT INTO {SCHEMA}.counters (label) VALUES ('three') RETURNING id"
    ).fetchone()[0]
    assert next_id == 3


def test_postgres_merge_keeps_existing_rows_and_matches_unique_keys(postgres, tmp_path):
    """
    Импорт поверх данных ничего не дублирует и не меняет, а строки, ссылающиеся на
    запись, созданную на стенде заново с другим id, переводятся на неё
    """
    admin, connection = postgres
    seed(connection)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    # Папка child создана на стенде заново с другим id; заметка A удалена вместе с ней
    connection.execute(f"DELETE FROM {SCHEMA}.folders WHERE id = %s", (FOLDER_CHILD,))
    connection.execute(
        f"INSERT INTO {SCHEMA}.folders VALUES (%s, %s, 'child')", (FOLDER_OTHER, FOLDER_ROOT)
    )
    connection.execute(
        f"UPDATE {SCHEMA}.notes SET body = 'изменено на стенде' WHERE id = %s", (NOTE_B,)
    )
    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)

    def merge(*, dry_run=False):
        return exchange.merge(
            SCHEMA, plan, lambda name: tmp_path / f"{name}.csv", {}, dry_run=dry_run
        )

    dry = merge(dry_run=True)
    first = merge()
    second = merge()

    assert dry == first
    assert first["folders"] == TableResult(2, 0, 1)
    # Заметка B на стенде изменена: импорт её не тронул, но отчёт об этом говорит
    assert first["notes"] == TableResult(2, 1, kept=1)
    notes = dict(
        connection.execute(
            f"SELECT id::text, coalesce(folder_id::text, body) FROM {SCHEMA}.notes"
        ).fetchall()
    )
    assert notes == {NOTE_A: FOLDER_OTHER, NOTE_B: "изменено на стенде"}
    assert connection.execute(f"SELECT count(*) FROM {SCHEMA}.folders").fetchone()[0] == 2
    assert all(result.inserted == 0 for result in second.values())


TIMED_DDL = f"""
CREATE TABLE {SCHEMA}.templates (
    id uuid PRIMARY KEY,
    name text NOT NULL UNIQUE,
    body json,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);
"""
OLD, EDITED, LATER = "2026-12-01", "2026-12-10", "2026-12-20"


def put_template(connection, key, name, body, created, updated):
    """
    Записать шаблон с заданным временем создания и изменения
    """
    connection.execute(
        f"INSERT INTO {SCHEMA}.templates VALUES (%s, %s, to_json(%s::text), %s, %s)",
        (key, name, body, created, updated),
    )


def template_bodies(connection):
    """
    Содержимое шаблонов по id
    """
    return dict(
        connection.execute(f"SELECT id::text, body #>> '{{}}' FROM {SCHEMA}.templates").fetchall()
    )


@pytest.mark.parametrize(
    ("policy", "stand_time", "expected", "result"),
    [
        (ConflictPolicy.KEEP, OLD, "стенд", TableResult(1, 0, kept=1)),
        (ConflictPolicy.NEWER, OLD, "архив", TableResult(1, 0, updated=1)),
        (ConflictPolicy.NEWER, LATER, "стенд", TableResult(1, 0, kept=1)),
        (ConflictPolicy.ARCHIVE, LATER, "архив", TableResult(1, 0, updated=1)),
    ],
)
def test_postgres_conflict_policy_for_same_record(
    postgres, tmp_path, policy, stand_time, expected, result
):
    """
    Правка из архива попадает на стенд, где запись уже есть, если это разрешает политика
    """
    admin, connection = postgres
    connection.execute(TIMED_DDL)
    put_template(connection, NOTE_A, "сон", "архив", OLD, EDITED)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.templates")
    put_template(connection, NOTE_A, "сон", "стенд", OLD, stand_time)
    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)

    def merge(*, dry_run):
        return exchange.merge(
            SCHEMA,
            plan,
            lambda name: tmp_path / f"{name}.csv",
            {},
            dry_run=dry_run,
            on_conflict=policy,
        )["templates"]

    assert merge(dry_run=True) == result
    assert template_bodies(connection) == {NOTE_A: "стенд"}
    assert merge(dry_run=False) == result
    assert template_bodies(connection) == {NOTE_A: expected}


@pytest.mark.parametrize(
    ("stand_time", "update_matched", "expected"),
    [(LATER, True, "архив"), ("2026-12-21", True, "стенд"), (LATER, False, "стенд")],
)
def test_postgres_edited_archive_row_replaces_untouched_seed(
    postgres, tmp_path, stand_time, update_matched, expected
):
    """
    Стартовый шаблон переустановленного стенда новее архива, но его никто не правил:
    побеждают правки архива, если блок разрешает менять записи с другим id
    """
    admin, connection = postgres
    connection.execute(TIMED_DDL)
    put_template(connection, NOTE_A, "сон", "архив", OLD, EDITED)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.templates")
    put_template(connection, NOTE_B, "сон", "стенд", LATER, stand_time)

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    exchange.merge(
        SCHEMA,
        plan,
        lambda name: tmp_path / f"{name}.csv",
        {},
        dry_run=False,
        on_conflict=ConflictPolicy.NEWER,
        update_matched=update_matched,
    )

    assert template_bodies(connection) == {NOTE_B: expected}


@pytest.mark.parametrize("policy", list(ConflictPolicy))
def test_postgres_rows_numbered_by_stand_are_never_overwritten(postgres, tmp_path, policy):
    """
    Под одним автоматическим номером у стендов лежат разные события: архив их не заменяет
    """
    admin, connection = postgres
    connection.execute(f"INSERT INTO {SCHEMA}.counters (label) VALUES ('архив')")
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.counters RESTART IDENTITY")
    connection.execute(f"INSERT INTO {SCHEMA}.counters (label) VALUES ('стенд')")

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    result = exchange.merge(
        SCHEMA,
        plan,
        lambda name: tmp_path / f"{name}.csv",
        {},
        dry_run=False,
        on_conflict=policy,
    )["counters"]

    assert result == TableResult(1, 0)
    assert snapshot(connection)["counters"] == [(1, "стенд")]


def test_postgres_busy_unique_key_does_not_cancel_other_updates(postgres, tmp_path):
    """
    Новое имя из архива занято другой записью стенда: остаётся прежней только эта строка
    """
    admin, connection = postgres
    connection.execute(TIMED_DDL)
    put_template(connection, NOTE_A, "сон", "архив", OLD, EDITED)
    put_template(connection, NOTE_B, "спорт", "архив", OLD, EDITED)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.templates")
    put_template(connection, NOTE_A, "старое имя", "стенд", OLD, OLD)
    put_template(connection, NOTE_B, "спорт", "стенд", OLD, OLD)
    put_template(connection, FOLDER_OTHER, "сон", "другая", OLD, LATER)

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    result = exchange.merge(
        SCHEMA,
        plan,
        lambda name: tmp_path / f"{name}.csv",
        {},
        dry_run=False,
        on_conflict=ConflictPolicy.NEWER,
    )["templates"]

    assert template_bodies(connection) == {
        NOTE_A: "стенд",
        NOTE_B: "архив",
        FOLDER_OTHER: "другая",
    }
    assert (result.updated, result.kept) == (1, 1)


def test_postgres_rewrites_and_partial_columns(postgres, tmp_path):
    """
    Правила блока меняют значения перед вставкой, лишняя колонка архива отбрасывается
    """
    admin, connection = postgres
    seed(connection)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.notes, {SCHEMA}.folders, {SCHEMA}.counters")
    connection.execute(f"ALTER TABLE {SCHEMA}.counters DROP COLUMN label")

    assert not exchange.plan(SCHEMA, exported.tables, allow_partial=False).possible
    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=True)
    exchange.merge(
        SCHEMA,
        plan,
        lambda name: tmp_path / f"{name}.csv",
        {"name": {"root": "корень"}},
        dry_run=False,
    )

    names = connection.execute(f"SELECT name FROM {SCHEMA}.folders ORDER BY name").fetchall()
    assert names == [("child",), ("корень",)]
    assert connection.execute(f"SELECT count(*) FROM {SCHEMA}.counters").fetchone()[0] == 2


def test_postgres_restores_reference_chain_longer_than_table_count(postgres, tmp_path):
    """
    Цепочка ссылок внутри таблицы переносится целиком, сколько бы в ней ни было уровней

    Потомки выгружаются раньше родителей (id меньше), поэтому каждый уровень цепочки
    вставляется отдельным проходом.
    """
    admin, connection = postgres
    depth = 8
    ids = [f"00000000-0000-0000-0000-{100 - level:012d}" for level in range(depth)]
    for level, folder in enumerate(ids):
        parent = ids[level - 1] if level else None
        connection.execute(
            f"INSERT INTO {SCHEMA}.folders VALUES (%s, %s, %s)", (folder, parent, f"f{level}")
        )
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.notes, {SCHEMA}.folders")

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    results = exchange.merge(SCHEMA, plan, lambda name: tmp_path / f"{name}.csv", {}, dry_run=False)

    assert results["folders"] == TableResult(depth, depth)


def test_postgres_ambiguous_unique_match_is_not_linked(postgres, tmp_path):
    """
    Строка архива, совпавшая по разным ключам с разными записями стенда, ни с одной из
    них не связывается и попадает в отчёт
    """
    admin, connection = postgres
    connection.execute(
        f"INSERT INTO {SCHEMA}.folders VALUES (%s, NULL, 'child', 'c')", (FOLDER_CHILD,)
    )
    connection.execute(
        f"INSERT INTO {SCHEMA}.notes (id, folder_id, body) VALUES (%s, %s, 'заметка')",
        (NOTE_A, FOLDER_CHILD),
    )
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"TRUNCATE {SCHEMA}.notes, {SCHEMA}.folders")
    connection.execute(
        f"INSERT INTO {SCHEMA}.folders VALUES (%s, NULL, 'child', 'a'), (%s, NULL, 'other', 'c')",
        (FOLDER_ROOT, FOLDER_OTHER),
    )

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    results = exchange.merge(SCHEMA, plan, lambda name: tmp_path / f"{name}.csv", {}, dry_run=False)

    assert results["folders"] == TableResult(1, 0, 0, 1)
    assert results["notes"] == TableResult(1, 0)


def test_postgres_unique_key_missing_in_archive_is_skipped(postgres, tmp_path, caplog):
    """
    Уникальный ключ по колонке, которой нет в архиве, не мешает импорту: совпадения
    ищутся по остальным ключам, а пропуск ключа виден в журнале
    """
    admin, connection = postgres
    seed(connection)
    exchange = PostgresExchange(admin)
    exported = export_rows(exchange, tmp_path)
    connection.execute(f"ALTER TABLE {SCHEMA}.folders ADD COLUMN slug text UNIQUE")
    connection.execute(f"DELETE FROM {SCHEMA}.folders WHERE id = %s", (FOLDER_CHILD,))
    connection.execute(
        f"INSERT INTO {SCHEMA}.folders VALUES (%s, %s, 'child')", (FOLDER_OTHER, FOLDER_ROOT)
    )

    plan = exchange.plan(SCHEMA, exported.tables, allow_partial=False)
    with caplog.at_level(logging.WARNING, logger="services.exporter.database"):
        results = exchange.merge(
            SCHEMA, plan, lambda name: tmp_path / f"{name}.csv", {}, dry_run=False
        )

    assert results["folders"] == TableResult(2, 0, 1)
    assert any("slug" in record.getMessage() for record in caplog.records)


def test_missing_archive_is_reported_as_archive(tmp_path):
    """
    Сообщения каталога архивов говорят об архивах, а не о резервных копиях
    """
    _, settings = make_service(tmp_path, "stand", FakeExchange([]), BLOCKS)
    storage = settings.archive_storage()

    with pytest.raises(BackupNotFoundError, match="нет архивов экспорта"):
        storage.resolve("latest")
    with pytest.raises(BackupNotFoundError, match="Архива x.cexp нет"):
        storage.resolve("x.cexp")
