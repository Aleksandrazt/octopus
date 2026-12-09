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

# Машинные ключи записей Credentials и переменные начальной настройки
API_KEY_SECRETS: Final = {
    AIProvider.OPENAI: "publications.openai_api_key",
    AIProvider.DEEPSEEK: "publications.deepseek_api_key",
}
API_KEY_VARIABLES: Final = {
    API_KEY_SECRETS[AIProvider.OPENAI]: "OPENAI_API_KEY",
    API_KEY_SECRETS[AIProvider.DEEPSEEK]: "DEEPSEEK_API_KEY",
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
            f"Для {provider} не настроен ключ {API_KEY_SECRETS[provider]}",
        )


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
        api_key = await self.secrets.get(API_KEY_SECRETS[provider])
        if not api_key:
            raise ProviderNotConfiguredError(provider)
        return adapter_type(self.client, api_key, self.models.get(provider))
