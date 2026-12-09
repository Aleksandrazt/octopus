"""
Проверки общего AI-адаптера и OpenAI-совместимых провайдеров
"""

import json

import httpx
import pytest

from services.common.ai.base import AIAdapter, AIError, AIProvider
from services.common.ai.openai_compatible import DeepSeekAdapter, OpenAIAdapter
from services.execution_worker.claude import ClaudeClient, ClaudeError


def adapter_with(adapter_type, handler, **options):
    """
    Создать адаптер с подменённым HTTP-транспортом
    """
    return adapter_type(httpx.Client(transport=httpx.MockTransport(handler)), "key", **options)


def reply(text):
    """
    Ответ Chat Completions с текстом
    """
    return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})


@pytest.mark.parametrize(
    ("adapter_type", "host", "model"),
    [
        (OpenAIAdapter, "api.openai.com", "gpt-4.1-mini"),
        (DeepSeekAdapter, "api.deepseek.com", "deepseek-chat"),
    ],
)
def test_provider_request(adapter_type, host, model):
    """
    Отправить инструкцию и контекст в API провайдера с ключом и моделью по умолчанию
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить запрос провайдеру
        """
        seen["request"] = request
        return reply("  Исправленный текст \n")

    adapter = adapter_with(adapter_type, handle)
    assert isinstance(adapter, AIAdapter)
    assert adapter.generate("Проверь", "Текст".encode(), 10) == "Исправленный текст"
    request = seen["request"]
    body = json.loads(request.content)
    assert request.url.host == host and request.url.path.endswith("/chat/completions")
    assert request.headers["authorization"] == "Bearer key"
    assert body["model"] == model
    assert body["messages"] == [
        {"role": "system", "content": "Проверь"},
        {"role": "user", "content": "Текст"},
    ]
    assert "key" not in repr(adapter)


@pytest.mark.parametrize(
    ("response", "message"),
    [
        (httpx.Response(401), "ключ API не принят"),
        (httpx.Response(429), "лимит запросов"),
        (httpx.Response(500), "ошибка 500"),
        (httpx.Response(200, json={"choices": []}), "неизвестного формата"),
        (httpx.Response(200, json={"choices": [{"message": {"content": None}}]}), "некорректный"),
        (reply("   "), "некорректный"),
        (reply("x" * 100), "превысил лимит"),
    ],
)
def test_provider_errors(response, message):
    """
    Перевести ошибки и неверные ответы провайдера в AIError
    """
    adapter = adapter_with(DeepSeekAdapter, lambda request: response)
    with pytest.raises(AIError, match=message):
        adapter.generate("i", b"c", 10, output_limit=50)


def test_provider_transport_failures_and_disabled_budget():
    """
    Различить таймаут и недоступность провайдера и отказать без бюджета времени
    """

    def timeout(request):
        """
        Воспроизвести таймаут
        """
        raise httpx.ReadTimeout("slow")

    def offline(request):
        """
        Воспроизвести недоступность
        """
        raise httpx.ConnectError("offline")

    with pytest.raises(AIError, match="Истекло время"):
        adapter_with(OpenAIAdapter, timeout).generate("i", b"c", 10)
    with pytest.raises(AIError, match="недоступен"):
        adapter_with(OpenAIAdapter, offline).generate("i", b"c", 10)
    with pytest.raises(AIError, match="выключена"):
        adapter_with(OpenAIAdapter, offline).generate("i", b"c", 0)


def test_claude_is_ai_adapter():
    """
    Claude Code — наследник общего адаптера со своей ошибкой
    """
    client = ClaudeClient(lambda *args, **kwargs: (b"ok", False, 0))
    assert isinstance(client, AIAdapter) and client.provider == AIProvider.CLAUDE
    assert client.generate("i", b"c", 5) == "ok"
    with pytest.raises(ClaudeError, match="Claude Code выключена"):
        client.generate("i", b"c", 0)
    assert issubclass(ClaudeError, AIError)
