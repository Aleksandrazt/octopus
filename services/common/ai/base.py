"""
Общий контракт генерации текста AI-провайдером
"""

from abc import ABC, abstractmethod
from enum import StrEnum
from typing import ClassVar, Final

__all__ = ["TEXT_OUTPUT_LIMIT", "AIAdapter", "AIError", "AIProvider"]

TEXT_OUTPUT_LIMIT: Final = 32 * 1024


class AIProvider(StrEnum):
    """
    Поддерживаемые AI-провайдеры
    """

    CLAUDE = "claude"
    OPENAI = "openai"
    DEEPSEEK = "deepseek"


class AIError(Exception):
    """
    Провайдер не смог подготовить текст
    """


class AIAdapter(ABC):
    """
    Генерация текста по инструкции и контексту

    Шаблонный метод generate проверяет бюджет времени и ответ провайдера;
    наследник реализует только обращение к провайдеру в _complete.
    """

    __slots__ = ()

    provider: ClassVar[AIProvider]
    display_name: ClassVar[str]
    error_type: ClassVar[type[AIError]] = AIError

    def generate(
        self,
        instruction: str,
        context: bytes,
        timeout: float,
        *,
        output_limit: int = TEXT_OUTPUT_LIMIT,
    ) -> str:
        """
        Подготовить текст и проверить, что ответ непустой и укладывается в лимит
        """
        self._ensure_enabled(timeout)
        return self._validated(
            self._complete(instruction, context, timeout, output_limit), output_limit
        )

    @abstractmethod
    def _complete(self, instruction: str, context: bytes, timeout: float, output_limit: int) -> str:
        """
        Получить ответ провайдера без общей проверки
        """
        raise NotImplementedError

    def _ensure_enabled(self, timeout: float) -> None:
        """
        Отказать, если бюджет времени не задан
        """
        if timeout <= 0:
            raise self.error_type(f"Генерация текста через {self.display_name} выключена")

    def _validated(self, text: str, output_limit: int) -> str:
        """
        Обрезать пробелы и отклонить пустой, слишком длинный или двоичный ответ
        """
        if len(text.encode("utf-8")) > output_limit:
            raise self.error_type(f"Ответ {self.display_name} превысил лимит")
        message = text.strip()
        if not message or "\0" in message:
            raise self.error_type(f"{self.display_name} вернул некорректный текст")
        return message
