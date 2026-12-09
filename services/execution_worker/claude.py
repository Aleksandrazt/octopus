"""
Неинтерактивный адаптер Claude Code для генерации текста
"""

import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from typing import ClassVar, Protocol, override

from services.common.ai.base import TEXT_OUTPUT_LIMIT, AIAdapter, AIError, AIProvider
from services.execution_worker.process import capture_stdout
from services.execution_worker.process_env import sanitized_env


class Claude(Protocol):
    """
    Контракт текстовой генерации и редактирования worktree
    """

    def generate(
        self,
        instruction: str,
        context: bytes,
        timeout: int,
        *,
        output_limit: int = TEXT_OUTPUT_LIMIT,
    ) -> str:
        """
        Генерирует текст по переданному контексту
        """
        ...

    def edit(self, instruction: str, context: bytes, timeout: int, worktree: Path) -> str:
        """
        Выполняет ограниченное редактирование отдельного worktree
        """
        ...


class ClaudeError(AIError):
    """
    Ошибка генерации текста через Claude Code
    """


@dataclass(frozen=True, slots=True)
class ClaudeClient(AIAdapter):
    """
    Запускает Claude Code через внедряемый адаптер процессов
    """

    provider: ClassVar[AIProvider] = AIProvider.CLAUDE
    display_name: ClassVar[str] = "Claude Code"
    error_type: ClassVar[type[AIError]] = ClaudeError

    run_process: Callable[..., tuple[bytes, bool, int | None]] = capture_stdout

    @override
    def _complete(self, instruction: str, context: bytes, timeout: float, output_limit: int) -> str:
        """
        Передаёт контекст в изолированный процесс без инструментов и возвращает текст
        """
        with TemporaryDirectory(prefix="conductor-claude-") as directory:
            return self.run(
                instruction, context, timeout, Path(directory), ["--tools", ""], output_limit
            )

    def edit(self, instruction: str, context: bytes, timeout: int, worktree: Path) -> str:
        """
        Запускает Claude Code с правом редактировать файлы рабочего дерева
        """
        self._ensure_enabled(timeout)
        summary = self.run(
            instruction,
            context,
            timeout,
            worktree,
            [
                "--restricted",
                "--permission-mode",
                "acceptEdits",
                "--tools",
                "Read,Glob,Grep,Edit,Write",
                "--disallowedTools",
                "Edit(./.git)",
                "Write(./.git)",
                "Read(./**/.env*)",
                "Edit(./**/.env*)",
                "Write(./**/.env*)",
            ],
            TEXT_OUTPUT_LIMIT,
        )
        return self._validated(summary, TEXT_OUTPUT_LIMIT)

    def run(
        self,
        instruction: str,
        context: bytes,
        timeout: float,
        directory: Path,
        tool_options: list[str],
        output_limit: int,
    ) -> str:
        """
        Запускает CLI с отдельной конфигурацией и возвращает вывод без общей проверки
        """
        try:
            with TemporaryDirectory(prefix="conductor-claude-config-") as config_dir:
                output, truncated, status = self.run_process(
                    [
                        "claude",
                        "--bare",
                        "--print",
                        "--no-session-persistence",
                        "--strict-mcp-config",
                        "--system-prompt",
                        instruction,
                        *tool_options,
                    ],
                    cwd=directory,
                    env={
                        **sanitized_env(claude=True),
                        "CLAUDE_CONFIG_DIR": config_dir,
                        "DISABLE_AUTOUPDATER": "1",
                    },
                    input_data=context,
                    deadline=monotonic() + timeout,
                    output_limit=output_limit,
                )
        except (TimeoutError, subprocess.TimeoutExpired) as exc:
            raise ClaudeError("Истекло время ожидания Claude Code") from exc
        except FileNotFoundError as exc:
            raise ClaudeError("Claude Code CLI не найден в окружении Worker") from exc
        except OSError as exc:
            raise ClaudeError("Claude Code не смог подготовить текст") from exc

        if truncated:
            raise ClaudeError("Ответ Claude Code превысил лимит")
        if status != 0:
            raise ClaudeError("Claude Code не смог подготовить текст")
        message = output.decode("utf-8", errors="replace").strip()
        if not message or len(message.encode("utf-8")) > output_limit or "\0" in message:
            raise ClaudeError("Claude Code вернул некорректный текст")
        return message
