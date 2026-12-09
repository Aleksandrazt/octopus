"""
Адаптеры провайдеров с OpenAI-совместимым API Chat Completions
"""

from dataclasses import dataclass, field
from http import HTTPStatus
from typing import ClassVar, Final, override

import httpx

from services.common.ai.base import AIAdapter, AIProvider

__all__ = ["DeepSeekAdapter", "OpenAIAdapter", "OpenAICompatibleAdapter"]

CHARS_PER_TOKEN_ESTIMATE: Final = 2

STATUS_MESSAGES: Final = {
    HTTPStatus.UNAUTHORIZED: "ключ API не принят",
    HTTPStatus.FORBIDDEN: "доступ к модели запрещён",
    HTTPStatus.TOO_MANY_REQUESTS: "превышен лимит запросов",
}


@dataclass(frozen=True, slots=True)
class OpenAICompatibleAdapter(AIAdapter):
    """
    Общий запрос Chat Completions; наследник задаёт адрес и модель по умолчанию
    """

    base_url: ClassVar[str]
    default_model: ClassVar[str]

    client: httpx.Client
    api_key: str = field(repr=False)
    model: str | None = None

    @override
    def _complete(self, instruction: str, context: bytes, timeout: float, output_limit: int) -> str:
        """
        Отправить инструкцию системным сообщением, а контекст — пользовательским
        """
        try:
            response = self.client.post(
                f"{self.base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={
                    "model": self.model or self.default_model,
                    "messages": [
                        {"role": "system", "content": instruction},
                        {"role": "user", "content": context.decode("utf-8")},
                    ],
                    "max_tokens": max(1, output_limit // CHARS_PER_TOKEN_ESTIMATE),
                },
                timeout=timeout,
            )
        except httpx.TimeoutException:
            raise self.error_type(f"Истекло время ожидания {self.display_name}") from None
        except httpx.RequestError:
            raise self.error_type(f"{self.display_name} недоступен") from None
        return self._content(response)

    def _content(self, response: httpx.Response) -> str:
        """
        Извлечь текст ответа или перевести код ошибки в понятную причину
        """
        if response.is_error:
            reason = STATUS_MESSAGES.get(response.status_code, f"ошибка {response.status_code}")
            raise self.error_type(f"{self.display_name}: {reason}")
        try:
            content = response.json()["choices"][0]["message"]["content"]
        except (ValueError, LookupError, TypeError):
            raise self.error_type(
                f"{self.display_name} вернул ответ неизвестного формата"
            ) from None
        if not isinstance(content, str):
            raise self.error_type(f"{self.display_name} вернул некорректный текст")
        return content


@dataclass(frozen=True, slots=True)
class OpenAIAdapter(OpenAICompatibleAdapter):
    """
    Генерация текста моделями OpenAI
    """

    provider: ClassVar[AIProvider] = AIProvider.OPENAI
    display_name: ClassVar[str] = "OpenAI"
    base_url: ClassVar[str] = "https://api.openai.com/v1"
    default_model: ClassVar[str] = "gpt-4.1-mini"


@dataclass(frozen=True, slots=True)
class DeepSeekAdapter(OpenAICompatibleAdapter):
    """
    Генерация текста моделями DeepSeek
    """

    provider: ClassVar[AIProvider] = AIProvider.DEEPSEEK
    display_name: ClassVar[str] = "DeepSeek"
    base_url: ClassVar[str] = "https://api.deepseek.com"
    default_model: ClassVar[str] = "deepseek-chat"
