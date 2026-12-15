"""
Выбор AI-адаптера для проверки публикаций
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Final

import httpx

from services.common.ai.base import AIAdapter, AIProvider
from services.common.ai.openai_compatible import (
    DeepSeekAdapter,
    OpenAIAdapter,
    OpenAICompatibleAdapter,
)
from services.common.errors import IntegrationError
from services.common.secrets import SecretSource

ADAPTERS: Final[Mapping[AIProvider, type[OpenAICompatibleAdapter]]] = {
    AIProvider.OPENAI: OpenAIAdapter,
    AIProvider.DEEPSEEK: DeepSeekAdapter,
}

# Названия в списке агентов: так их знает пользователь
PROVIDER_NAMES: Final[Mapping[AIProvider, str]] = {
    AIProvider.OPENAI: "ChatGPT",
    AIProvider.DEEPSEEK: "DeepSeek",
}

# Машинные ключи записей Credentials по порядку поиска: сначала общий, который подсказывает
# форма учётных данных, затем прежний ключ сервиса, чтобы заведённые раньше записи работали
API_KEY_SECRETS: Final[Mapping[AIProvider, tuple[str, ...]]] = {
    AIProvider.OPENAI: ("openai.api_key", "publications.openai_api_key"),
    AIProvider.DEEPSEEK: ("deepseek.api_key", "publications.deepseek_api_key"),
}
# Переменные начальной настройки: подходят под любой машинный ключ провайдера
PROVIDER_VARIABLES: Final[Mapping[AIProvider, str]] = {
    AIProvider.OPENAI: "OPENAI_API_KEY",
    AIProvider.DEEPSEEK: "DEEPSEEK_API_KEY",
}
API_KEY_VARIABLES: Final = {
    key: PROVIDER_VARIABLES[provider] for provider, keys in API_KEY_SECRETS.items() for key in keys
}


class ProviderNotConfiguredError(IntegrationError):
    """
    Для провайдера не настроен ключ API
    """

    def __init__(self, provider: AIProvider) -> None:
        """
        Сообщить, какой ключ нужно добавить
        """
        super().__init__(
            HTTPStatus.SERVICE_UNAVAILABLE,
            f"Для {provider} не настроен ключ: добавь в «Учётные данные» запись "
            f"с машинным ключом {API_KEY_SECRETS[provider][0]} и доступом для publications",
        )


@dataclass(frozen=True, slots=True)
class ProviderState:
    """
    Провайдер проверки, его название и наличие ключа
    """

    provider: AIProvider
    name: str
    configured: bool


@dataclass(frozen=True, slots=True)
class AIProviders:
    """
    Реестр адаптеров: создаёт адаптер с актуальным ключом при каждом запросе
    """

    client: httpx.Client
    secrets: SecretSource
    models: Mapping[AIProvider, str] = field(default_factory=dict)

    async def adapter(self, provider: AIProvider) -> AIAdapter:
        """
        Создать адаптер провайдера, получив ключ из источника секретов
        """
        adapter_type = ADAPTERS[provider]
        api_key = await self._api_key(provider)
        if not api_key:
            raise ProviderNotConfiguredError(provider)
        return adapter_type(self.client, api_key, self.models.get(provider))

    async def states(self) -> list[ProviderState]:
        """
        Перечислить провайдеры и отметить те, для которых задан ключ

        Недоступность Credentials не мешает показать список: такие провайдеры
        считаются ненастроенными, а причину покажет попытка проверки.
        """
        return [
            ProviderState(provider, PROVIDER_NAMES[provider], await self._configured(provider))
            for provider in ADAPTERS
        ]

    async def _configured(self, provider: AIProvider) -> bool:
        """
        Сообщить, задан ли ключ провайдера
        """
        try:
            return bool(await self._api_key(provider))
        except IntegrationError:
            return False

    async def _api_key(self, provider: AIProvider) -> str | None:
        """
        Найти ключ провайдера под любым из его машинных ключей
        """
        for key in API_KEY_SECRETS[provider]:
            if value := await self.secrets.get(key):
                return value
        return None
