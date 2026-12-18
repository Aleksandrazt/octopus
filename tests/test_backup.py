"""
Резервное копирование: шифрование, состав архива, создание, проверка и восстановление
"""

import errno
import io
import json
import os
import shutil
import tarfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from services.backup import __main__ as cli
from services.backup.archive import ArchiveError, extract
from services.backup.config import BackupConfigError, BackupSettings
from services.backup.service import BackupMountError, BackupService
from services.common.backup_format.crypto import (
    BackupCryptoError,
    DecryptingReader,
    EncryptingWriter,
    KdfParams,
    WrongPassphraseError,
)
from services.common.backup_format.storage import BackupNotFoundError, BackupStorage
from services.common.db.admin import AdminSettings

PASSPHRASE = "correct horse battery"
FAST_KDF = KdfParams(log_n=4, r=1, p=1)
DUMP_BYTES = b"PGDMP fake dump"
SECTIONS = ("diary", "museum", "publications", "roadmap", "tracker")


def encrypt(data: bytes, *, chunk_bytes: int = 8, passphrase: str = PASSPHRASE) -> bytes:
    """
    Зашифровать данные несколькими записями, как это делает tarfile
    """
    target = io.BytesIO()
    writer = EncryptingWriter(target, passphrase, kdf=FAST_KDF, chunk_bytes=chunk_bytes)
    for start in range(0, len(data), 5):
        writer.write(data[start : start + 5])
    writer.finish()
    return target.getvalue()


def decrypt(data: bytes, passphrase: str = PASSPHRASE) -> bytes:
    """
    Расшифровать файл копии целиком маленькими чтениями
    """
    reader = DecryptingReader(io.BytesIO(data), passphrase)
    chunks = []
    while chunk := reader.read(3):
        chunks.append(chunk)
    return b"".join(chunks)


@pytest.mark.parametrize("data", [b"", b"short", b"x" * 8, b"x" * 16, bytes(range(256)) * 3])
def test_encryption_round_trip(data):
    """
    Данные любой длины, в том числе кратной блоку, расшифровываются без изменений
    """
    assert decrypt(encrypt(data)) == data


def test_wrong_passphrase_is_reported_separately():
    """
    Неверный пароль отличается от повреждённого файла
    """
    with pytest.raises(WrongPassphraseError):
        decrypt(encrypt(b"secret diary"), "another passphrase")


@pytest.mark.parametrize(
    "damage",
    [
        pytest.param(lambda data: data[:-24], id="последний блок отрезан"),
        pytest.param(lambda data: data[:-1], id="обрезан хвост"),
        pytest.param(lambda data: data[:60] + bytes([data[60] ^ 1]) + data[61:], id="изменён байт"),
        pytest.param(lambda data: data + b"tail", id="дописаны данные"),
    ],
)
def test_damaged_file_is_rejected(damage):
    """
    Обрезка, подмена и дописывание обнаруживаются, а не дают тихо неполные данные
    """
    with pytest.raises(BackupCryptoError):
        decrypt(damage(encrypt(b"0123456789" * 5)))


def test_foreign_file_is_rejected():
    """
    Файл другого формата не принимается за копию
    """
    with pytest.raises(BackupCryptoError, match="не является копией"):
        decrypt(b"PK\x03\x04" + b"\x00" * 100)


class FakeDatabase:
    """
    База стенда в памяти: дамп — заданные байты, замена запоминает аргументы
    """

    database = "octopus"

    def __init__(self, *, fail_dump: bool = False) -> None:
        """
        Подготовить пустой журнал замен
        """
        self.fail_dump = fail_dump
        self.replaced: list[tuple[bytes, dict[str, str], str]] = []

    def server_version(self) -> str:
        """
        Версия сервера для описи
        """
        return "18.1"

    def dump(self, target: Path) -> None:
        """
        Записать дамп или упасть, как pg_dump
        """
        if self.fail_dump:
            raise RuntimeError("pg_dump упал")
        target.write_bytes(DUMP_BYTES)

    def replace(self, dump, accounts, admin_password) -> None:
        """
        Запомнить дамп, пароли ролей и администратора
        """
        self.replaced.append(
            (dump.read_bytes(), {a.role: a.password for a in accounts}, admin_password)
        )


def make_stand(root: Path) -> BackupSettings:
    """
    Стенд во временном каталоге: секреты, тома разделов и каталог копий
    """
    secrets = root / "secrets"
    secrets.mkdir(parents=True)
    (secrets / "postgres_password").write_text("admin-old", "utf-8")
    (secrets / "diary_db_password").write_text("diary-old", "utf-8")
    (secrets / "credentials_keys").write_text("k1:old-key", "utf-8")
    (secrets / ".credentials_keys.tmp").write_text("обрывок", "utf-8")
    volumes = root / "volumes"
    for section in SECTIONS:
        (volumes / section).mkdir(parents=True)
    (volumes / "diary" / "2026" / "12").mkdir(parents=True)
    (volumes / "diary" / "2026" / "12" / "photo.jpg").write_bytes(b"\xff\xd8 photo")
    (volumes / "tracker" / "frame.png").write_bytes(b"\x89PNG frame")
    admin = AdminSettings("postgres", 5432, "octopus", "octopus_admin", "admin-old")
    return BackupSettings(root / "backups", 3, secrets, volumes, admin)


def make_service(settings: BackupSettings, database: FakeDatabase, start: datetime | None = None):
    """
    Сервис копий с часами, которые идут на минуту вперёд при каждом вызове
    """
    moments = iter(
        start or datetime(2026, 12, 17, 3, 0, tzinfo=UTC) + timedelta(minutes=i) for i in range(100)
    )
    storage = BackupStorage(settings.backup_dir, settings.keep)
    return BackupService(settings, database, storage, clock=lambda: next(moments)), storage


def test_create_writes_encrypted_backup_with_manifest(tmp_path):
    """
    Копия содержит дамп, секреты и файлы разделов, а на диске не видно открытых данных
    """
    settings = make_stand(tmp_path)
    service, _ = make_service(settings, FakeDatabase())

    created = service.create(PASSPHRASE)

    assert created.path.name == "octopus-20261217-030000.cbak"
    raw = created.path.read_bytes()
    assert b"photo" not in raw and b"old-key" not in raw
    assert created.manifest.secrets.files == 3
    assert created.manifest.sections["diary"].files == 1
    assert created.manifest.sections["publications"].files == 0
    assert service.verify(created.path.name, PASSPHRASE) == created.manifest
    assert not list(settings.backup_dir.glob("*.part"))


def test_restore_replaces_database_secrets_and_files(tmp_path):
    """
    Восстановление возвращает файлы и секреты из копии и передаёт базе пароли ролей
    """
    settings = make_stand(tmp_path)
    database = FakeDatabase()
    service, _ = make_service(settings, database)
    name = service.create(PASSPHRASE).path.name
    diary = settings.section_dir("diary")
    (diary / "2026" / "12" / "photo.jpg").write_bytes(b"changed")
    (diary / "new.jpg").write_bytes(b"added after backup")
    (settings.section_dir("tracker") / "frame.png").unlink()
    (settings.secrets_dir / "postgres_password").write_text("admin-new", "utf-8")
    (settings.secrets_dir / "planner_db_password").write_text("planner-new", "utf-8")

    manifest = service.restore(name, PASSPHRASE)

    assert manifest.database == "octopus"
    assert database.replaced == [(DUMP_BYTES, {"diary": "diary-old"}, "admin-old")]
    assert (diary / "2026" / "12" / "photo.jpg").read_bytes() == b"\xff\xd8 photo"
    assert not (diary / "new.jpg").exists()
    assert (settings.section_dir("tracker") / "frame.png").read_bytes() == b"\x89PNG frame"
    assert (settings.secrets_dir / "postgres_password").read_text("utf-8") == "admin-old"
    assert (settings.secrets_dir / "planner_db_password").read_text("utf-8") == "planner-new"


def test_restore_on_another_stand(tmp_path):
    """
    Копия одного стенда восстанавливается на другом, где файлов ещё нет
    """
    source = make_stand(tmp_path / "source")
    service, _ = make_service(source, FakeDatabase())
    backup = service.create(PASSPHRASE).path
    target = make_stand(tmp_path / "target")
    for section in SECTIONS:
        shutil.rmtree(target.section_dir(section))
        target.section_dir(section).mkdir()
    target.backup_dir.mkdir()
    (target.backup_dir / backup.name).write_bytes(backup.read_bytes())
    database = FakeDatabase()
    restored, _ = make_service(target, database)

    restored.restore("latest", PASSPHRASE)

    photo = target.section_dir("diary") / "2026" / "12" / "photo.jpg"
    assert photo.read_bytes() == b"\xff\xd8 photo"
    assert len(database.replaced) == 1


def test_wrong_passphrase_changes_nothing(tmp_path):
    """
    С неверным паролем восстановление останавливается до изменений стенда
    """
    settings = make_stand(tmp_path)
    database = FakeDatabase()
    service, _ = make_service(settings, database)
    name = service.create(PASSPHRASE).path.name
    (settings.section_dir("diary") / "new.jpg").write_bytes(b"keep me")

    with pytest.raises(WrongPassphraseError):
        service.restore(name, "wrong passphrase")

    assert database.replaced == []
    assert (settings.section_dir("diary") / "new.jpg").exists()


def test_old_backups_are_pruned(tmp_path):
    """
    Хранятся только последние BACKUP_KEEP копий
    """
    settings = make_stand(tmp_path)
    service, storage = make_service(settings, FakeDatabase())

    created = [service.create(PASSPHRASE) for _ in range(5)]

    assert [path.name for path in storage.backups()] == [c.path.name for c in created[-3:]]
    assert [path.name for path in created[-1].removed] == [created[1].path.name]


def test_stale_partial_files_are_removed(tmp_path):
    """
    Брошенный .part старше суток удаляется, а свежий, который ещё пишется, остаётся
    """
    settings = make_stand(tmp_path)
    service, _ = make_service(settings, FakeDatabase())
    settings.backup_dir.mkdir()
    stale = settings.backup_dir / "octopus-20261210-030000.cbak.part"
    fresh = settings.backup_dir / "octopus-20261217-025900.cbak.part"
    for path in (stale, fresh):
        path.write_bytes(b"partial")
    day_ago = datetime(2026, 12, 16, 2, 0, tzinfo=UTC).timestamp()
    os.utime(stale, (day_ago, day_ago))
    os.utime(fresh, (datetime(2026, 12, 17, 2, 59, tzinfo=UTC).timestamp(),) * 2)

    created = service.create(PASSPHRASE)

    assert stale in created.removed
    assert not stale.exists() and fresh.exists()


def test_failed_copy_keeps_current_section_files(tmp_path, monkeypatch):
    """
    Если файлы копии не удалось скопировать, текущие файлы раздела не удаляются
    """
    settings = make_stand(tmp_path)
    service, _ = make_service(settings, FakeDatabase())
    name = service.create(PASSPHRASE).path.name
    (settings.section_dir("diary") / "new.jpg").write_bytes(b"keep me")

    def no_space(*args, **kwargs):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(shutil, "copytree", no_space)

    with pytest.raises(OSError):
        service.restore(name, PASSPHRASE)

    assert (settings.section_dir("diary") / "new.jpg").read_bytes() == b"keep me"
    assert sorted(p.name for p in settings.section_dir("diary").iterdir()) == ["2026", "new.jpg"]


def test_failed_dump_leaves_no_partial_file(tmp_path):
    """
    Упавший pg_dump не оставляет файла копии
    """
    settings = make_stand(tmp_path)
    service, storage = make_service(settings, FakeDatabase(fail_dump=True))

    with pytest.raises(RuntimeError):
        service.create(PASSPHRASE)

    assert list(settings.backup_dir.iterdir()) == []


def test_backup_takes_only_mounted_sections(tmp_path):
    """
    Раздел без тома не мешает копии остальных, а новый том попадает в копию без настройки
    """
    settings = make_stand(tmp_path)
    settings.section_dir("publications").rmdir()
    (settings.section_dir("care") / "recipes").mkdir(parents=True)
    (settings.section_dir("care") / "recipes" / "soup.jpg").write_bytes(b"soup")
    service, _ = make_service(settings, FakeDatabase())

    created = service.create(PASSPHRASE)

    assert sorted(created.manifest.sections) == ["care", "diary", "museum", "roadmap", "tracker"]
    assert created.manifest.sections["care"].files == 1
    assert service.verify(created.path.name, PASSPHRASE) == created.manifest


def test_missing_secrets_volume_stops_backup(tmp_path):
    """
    Без тома secrets копия не делается: без паролей ролей её не восстановить
    """
    settings = make_stand(tmp_path)
    shutil.rmtree(settings.secrets_dir)
    service, _ = make_service(settings, FakeDatabase())

    with pytest.raises(BackupMountError, match="secrets"):
        service.create(PASSPHRASE)


def test_restore_requires_volumes_of_backup_sections(tmp_path):
    """
    Восстановление не начинается, если не смонтирован том раздела из описи копии
    """
    settings = make_stand(tmp_path)
    database = FakeDatabase()
    service, _ = make_service(settings, database)
    name = service.create(PASSPHRASE).path.name
    settings.section_dir("publications").rmdir()

    with pytest.raises(BackupMountError, match="publications"):
        service.restore(name, PASSPHRASE)

    assert database.replaced == []


def test_backup_name_outside_directory_is_not_resolved(tmp_path):
    """
    Имя копии не выводит за каталог копий
    """
    storage = BackupStorage(tmp_path / "backups", 3)
    (tmp_path / "octopus-x.cbak").write_bytes(b"")

    with pytest.raises(BackupNotFoundError):
        storage.resolve("../octopus-x.cbak")


def test_same_second_backups_keep_order(tmp_path):
    """
    Копии одной секунды получают номер и сортируются после первой
    """
    storage = BackupStorage(tmp_path, 10)
    moment = datetime(2026, 12, 17, 3, 0, tzinfo=UTC)
    first = storage.new_path(moment)
    first.write_bytes(b"")
    second = storage.new_path(moment)
    second.write_bytes(b"")

    assert storage.backups() == [first, second]


def tar_bytes(files: dict[str, bytes]) -> bytes:
    """
    Архив tar с заданными файлами
    """
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def manifest_bytes(diary_files: int) -> bytes:
    """
    Опись с заданным числом файлов дневника
    """
    return json.dumps(
        {
            "format": "octopus-backup",
            "version": 1,
            "created_at": "2026-12-17T03:00:00+00:00",
            "database": "octopus",
            "postgres_version": "18.1",
            "secrets": {"files": 0, "bytes": 0},
            "sections": {"diary": {"files": diary_files, "bytes": 4 * diary_files}},
        }
    ).encode()


def test_archive_must_match_manifest(tmp_path):
    """
    Архив, в котором не хватает файлов из описи, отклоняется
    """
    data = tar_bytes(
        {
            "database.dump": DUMP_BYTES,
            "files/diary/a.jpg": b"aaaa",
            "manifest.json": manifest_bytes(2),
        }
    )

    with pytest.raises(ArchiveError, match="files/diary"):
        extract(io.BytesIO(data), tmp_path)


def test_archive_cannot_write_outside_staging(tmp_path):
    """
    Путь с выходом за каталог распаковки отклоняется
    """
    staging = tmp_path / "staging"
    staging.mkdir()
    data = tar_bytes({"../escape.txt": b"x", "manifest.json": manifest_bytes(0)})

    with pytest.raises(ArchiveError):
        extract(io.BytesIO(data), staging)
    assert not (tmp_path / "escape.txt").exists()


def manifest_with_sections(sections: dict[str, dict[str, int]]) -> bytes:
    """
    Опись без секретов с заданными разделами
    """
    raw = json.loads(manifest_bytes(0))
    raw["sections"] = sections
    return json.dumps(raw).encode()


@pytest.mark.parametrize("name", ["../..", "..", "diary/../..", ".hidden", "Diary", ""])
def test_manifest_rejects_section_outside_volumes(tmp_path, name):
    """
    Имя раздела из описи, которое выводит за каталог томов, отклоняется при распаковке
    """
    data = tar_bytes(
        {
            "database.dump": DUMP_BYTES,
            "manifest.json": manifest_with_sections({name: {"files": 0, "bytes": 0}}),
        }
    )

    with pytest.raises(ArchiveError, match="Недопустимые имена разделов"):
        extract(io.BytesIO(data), tmp_path)


def test_restore_with_escaping_section_changes_nothing(tmp_path):
    """
    Копия с разделом «../..» в описи не меняет ни базу, ни каталоги вне томов разделов
    """
    settings = make_stand(tmp_path / "stand")
    database = FakeDatabase()
    service, _ = make_service(settings, database)
    outside = tmp_path / "keep.txt"
    outside.write_bytes(b"keep me")
    data = tar_bytes(
        {
            "database.dump": DUMP_BYTES,
            "manifest.json": manifest_with_sections({"../..": {"files": 0, "bytes": 0}}),
        }
    )
    settings.backup_dir.mkdir()
    name = "octopus-20261217-030000.cbak"
    (settings.backup_dir / name).write_bytes(encrypt(data, chunk_bytes=64))

    with pytest.raises(ArchiveError, match="Недопустимые имена разделов"):
        service.restore(name, PASSPHRASE)

    assert database.replaced == []
    assert outside.read_bytes() == b"keep me"
    assert (settings.section_dir("diary") / "2026" / "12" / "photo.jpg").exists()


def test_keep_must_be_positive(monkeypatch):
    """
    BACKUP_KEEP=0 отклоняется: иначе новая копия сразу удалялась бы
    """
    env = {"BACKUP_KEEP": "0", "POSTGRES_DB": "c", "POSTGRES_USER": "u", "POSTGRES_PASSWORD": "p"}

    with pytest.raises(BackupConfigError):
        BackupSettings.from_env(env)


def test_short_passphrase_is_rejected_for_new_backup(monkeypatch):
    """
    Новую копию нельзя зашифровать коротким паролем
    """
    monkeypatch.setenv("BACKUP_PASSPHRASE", "short")
    monkeypatch.setattr("sys.stdin", io.StringIO())

    with pytest.raises(cli.UsageError, match="короче"):
        cli.read_passphrase(confirm=True)


def test_restore_without_terminal_requires_yes(tmp_path, monkeypatch):
    """
    Восстановление из планировщика или скрипта без --yes не начинается
    """
    settings = make_stand(tmp_path)
    service, storage = make_service(settings, FakeDatabase())
    name = service.create(PASSPHRASE).path.name
    monkeypatch.setattr("sys.stdin", io.StringIO())

    with pytest.raises(cli.UsageError, match="--yes"):
        cli.restore(service, storage, cli.parse_args(["restore", name]))
