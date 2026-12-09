"""
Сверка .env проекта с лежащими рядом шаблонами
"""

import os
import tempfile
from dataclasses import dataclass, replace
from pathlib import Path, PurePosixPath
from typing import Final

from pydantic import JsonValue

from services.execution_worker.env_files import (
    EnvComparison,
    EnvEntry,
    EnvValueError,
    compare_env,
    parse_env,
    set_values,
)
from services.execution_worker.git_cli import (
    GitOperationError,
    git_deadline,
    output_records,
    read_git,
)
from services.execution_worker.task_context import TaskContext, requires_confirmed_write

TEMPLATE_NAMES: Final = (".env.example", ".env.sample", ".env.template", ".env.dist")
ENV_NAME: Final = ".env"
MAX_ENV_BYTES: Final = 256 * 1024
# Новый .env может содержать секреты, поэтому он доступен только владельцу
NEW_ENV_MODE: Final = 0o600


class EnvFileError(GitOperationError):
    """
    Файл окружения нельзя безопасно прочитать или записать
    """


@dataclass(frozen=True, slots=True)
class EnvFileReport:
    """
    Итог сверки одной пары шаблона и .env
    """

    template: str
    env_file: str
    env_exists: bool
    comparison: EnvComparison
    error: str | None = None

    @property
    def ok(self) -> bool:
        """
        Файл прочитан и в .env есть все переменные шаблона
        """
        return self.error is None and self.comparison.ok

    def payload(self) -> dict[str, JsonValue]:
        """
        Сформировать ответ без значений из .env: там могут быть секреты
        """
        comparison = self.comparison
        return {
            "template": self.template,
            "env_file": self.env_file,
            "env_exists": self.env_exists,
            "ok": self.ok,
            "missing": [
                {"key": item.key, "example": item.example, "comment": item.comment}
                for item in comparison.missing
            ],
            "empty": list(comparison.empty),
            "extra": list(comparison.extra),
            "snippet": comparison.snippet(),
            "error": self.error,
        }


def project_env(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Сравнивает каждый отслеживаемый шаблон окружения с .env в том же каталоге
    """
    repository = ctx.repository()
    templates, truncated = tracked_templates(repository)
    reports = [compare_pair(repository, template) for template in templates]
    return {
        "files": [report.payload() for report in reports],
        "ok": all(report.ok for report in reports),
        "truncated": truncated,
    }


@requires_confirmed_write("Для записи .env нужны разрешение записи и подтверждение")
def project_env_set(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Задаёт значения переменных шаблона в .env рядом с ним и возвращает новую сверку
    """
    repository = ctx.repository()
    template = _requested_template(repository, ctx.task.input.get("template"))
    with ctx.writing():
        template_entries = parse_env(read_project_file(repository, template))
        values = _requested_values(ctx.task.input.get("values"), template_entries)
        env_path = template.with_name(ENV_NAME)
        target = writable_env(repository, env_path)
        current = read_project_file(repository, env_path, strict=True) if target.exists() else ""
        try:
            update = set_values(current, values, template_entries)
        except EnvValueError as error:
            raise EnvFileError(str(error)) from error
        write_atomically(target, update.text)
    return {
        **compare_pair(repository, template).payload(),
        "updated": update.updated,
        "added": update.added,
    }


def _requested_template(repository: Path, value: JsonValue) -> PurePosixPath:
    """
    Шаблон из запроса должен быть среди отслеживаемых Git шаблонов окружения
    """
    templates, _ = tracked_templates(repository)
    if not isinstance(value, str) or (template := PurePosixPath(value)) not in templates:
        raise EnvFileError("Укажи в template путь шаблона из результата project_env")
    return template


def _requested_values(value: JsonValue, template: dict[str, EnvEntry]) -> dict[str, str]:
    """
    Значения передаются строками и только для переменных шаблона
    """
    if not isinstance(value, dict) or not value:
        raise EnvFileError("Передай в values объект с переменными и значениями")
    if unknown := sorted(key for key in value if key not in template):
        raise EnvFileError(f"Переменных нет в шаблоне: {', '.join(unknown)}")
    if invalid := sorted(key for key, item in value.items() if not isinstance(item, str)):
        raise EnvFileError(f"Значения должны быть строками: {', '.join(invalid)}")
    return {key: item for key, item in value.items() if isinstance(item, str)}


def writable_env(repository: Path, relative: PurePosixPath) -> Path:
    """
    Путь .env для записи: символическая ссылка не заменяется файлом
    """
    if (repository / relative).is_symlink():
        raise EnvFileError(f"{relative} — символическая ссылка, измени её цель вручную")
    return project_file(repository, relative)


def write_atomically(path: Path, text: str) -> None:
    """
    Заменить файл целиком, чтобы при сбое не остался наполовину записанный .env
    """
    mode = path.stat().st_mode if path.exists() else NEW_ENV_MODE
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=f"{path.name}.")
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as file:
            file.write(text)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    except OSError as error:
        Path(temporary).unlink(missing_ok=True)
        raise EnvFileError(f"Не удалось записать {path.name}") from error


def tracked_templates(repository: Path) -> tuple[list[PurePosixPath], bool]:
    """
    Найти шаблоны окружения среди файлов Git, не обходя node_modules и прочий мусор
    """
    pathspecs = [f":(glob)**/{name}" for name in TEMPLATE_NAMES]
    output, truncated = read_git(repository, ["ls-files", "-z", "--", *pathspecs], git_deadline())
    return sorted(PurePosixPath(path) for path in output_records(output, "\0")), truncated


def compare_pair(repository: Path, template: PurePosixPath) -> EnvFileReport:
    """
    Сверить шаблон с .env рядом с ним
    """
    env_path = template.with_name(ENV_NAME)
    report = EnvFileReport(str(template), str(env_path), False, EnvComparison())
    try:
        template_entries = parse_env(read_project_file(repository, template))
        if not project_file(repository, env_path).is_file():
            return replace(report, comparison=compare_env(template_entries, {}))
        env_entries = parse_env(read_project_file(repository, env_path))
    except EnvFileError as error:
        return replace(report, error=str(error))
    return replace(report, env_exists=True, comparison=compare_env(template_entries, env_entries))


def project_file(repository: Path, relative: PurePosixPath) -> Path:
    """
    Путь файла проекта; ссылка за пределы репозитория отклоняется
    """
    root = repository.resolve()
    path = (root / relative).resolve()
    if not path.is_relative_to(root):
        raise EnvFileError(f"{relative} указывает за пределы репозитория")
    return path


def read_project_file(repository: Path, relative: PurePosixPath, *, strict: bool = False) -> str:
    """
    Прочитать текстовый файл проекта с ограничением размера

    Перед перезаписью файл читается строго, чтобы не испортить байты не в UTF-8.
    """
    path = project_file(repository, relative)
    try:
        if path.stat().st_size > MAX_ENV_BYTES:
            raise EnvFileError(f"{relative} больше {MAX_ENV_BYTES // 1024} КиБ")
        return path.read_text(
            encoding="utf-8", errors="strict" if strict else "replace", newline=""
        )
    except UnicodeDecodeError as error:
        raise EnvFileError(f"{relative} не в UTF-8, измени его вручную") from error
    except OSError as error:
        raise EnvFileError(f"Не удалось прочитать {relative}") from error
