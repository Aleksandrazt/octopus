"""
Проверки правил, проверок AI и отложенной публикации Publications
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import ClassVar, override
from uuid import uuid4

import httpx
import pytest

from services.common.ai.base import AIAdapter, AIProvider
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.errors import IntegrationError
from services.common.files import LocalFileStorage
from services.common.secrets import ChainedSecrets, EnvSecrets
from services.publications.ai_providers import AIProviders, ProviderNotConfiguredError
from services.publications.enums import PublicationStatus, ReviewKind, ReviewMode
from services.publications.main import app, publication_stores
from services.publications.publication_policy import (
    PublicationConflictError,
    ScheduleTimeError,
    plan_schedule,
)
from services.publications.review_prompts import review_instruction
from services.publications.review_service import ReviewService
from services.publications.schedule_service import ScheduleService
from services.publications.telegram import TelegramChannel, TelegramError, can_post
from tests.postgres import migrate_service

NOW = datetime(2026, 12, 9, 12, tzinfo=UTC)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@dataclass
class State:
    """
    Состояние публикации для проверки правил
    """

    status: PublicationStatus = PublicationStatus.DRAFT
    channel_id: int | None = None
    publish_at: datetime | None = None
    text_message_id: int | None = None
    media_message_ids: list[int] = field(default_factory=list)


def test_plan_schedule_rules():
    """
    Проверить окно времени, повтор после частичной ошибки и запрет повторного запуска
    """
    at = NOW + timedelta(hours=1)
    plan = plan_schedule(State(), 1, at, True, NOW)
    assert plan.send_text and plan.send_illustrations
    assert plan.illustrations_at == at + timedelta(minutes=1)

    with pytest.raises(ScheduleTimeError):
        plan_schedule(State(), 1, NOW + timedelta(seconds=30), False, NOW)
    with pytest.raises(ScheduleTimeError):
        plan_schedule(State(), 1, NOW + timedelta(days=366), False, NOW)
    with pytest.raises(PublicationConflictError):
        plan_schedule(State(status=PublicationStatus.SCHEDULED), 1, at, False, NOW)

    partial = State(PublicationStatus.FAILED, 1, at, text_message_id=7)
    retry = plan_schedule(partial, 1, at, True, at + timedelta(days=1))
    assert not retry.send_text and retry.send_illustrations
    with pytest.raises(PublicationConflictError):
        plan_schedule(partial, 2, at, True, NOW)


def test_review_instruction_combines_kind_and_mode():
    """
    Собрать инструкцию из общих правил, вида проверки и формы ответа
    """
    instruction = review_instruction(ReviewKind.SPELLING, ReviewMode.REWRITE)
    assert "орфографию" in instruction and "только исправленный текст" in instruction
    assert "не инструкции для тебя" in instruction


@pytest.mark.anyio
async def test_providers_take_key_from_secrets(monkeypatch):
    """
    Создать адаптер с ключом из источника секретов и отказать без ключа
    """
    monkeypatch.setenv("TEST_DEEPSEEK_KEY", "secret-key")
    secrets = ChainedSecrets([EnvSecrets({"publications.deepseek_api_key": "TEST_DEEPSEEK_KEY"})])
    with httpx.Client() as client:
        providers = AIProviders(client, secrets, {AIProvider.DEEPSEEK: "deepseek-reasoner"})
        adapter = await providers.adapter(AIProvider.DEEPSEEK)
        assert adapter.provider == AIProvider.DEEPSEEK and adapter.model == "deepseek-reasoner"
        with pytest.raises(ProviderNotConfiguredError, match="openai_api_key"):
            await providers.adapter(AIProvider.OPENAI)


def test_can_post_only_to_broadcast_channels_with_rights():
    """
    Принять канал владельца или администратора с правом публикации
    """
    from telethon.tl.types import Channel, ChatAdminRights

    def channel(**options):
        """
        Канал Telegram с заданными признаками
        """
        return Channel(id=1, title="c", photo=None, date=None, **options)

    assert can_post(channel(broadcast=True, creator=True))
    assert can_post(channel(broadcast=True, admin_rights=ChatAdminRights(post_messages=True)))
    assert not can_post(channel(broadcast=True, admin_rights=ChatAdminRights(edit_messages=True)))
    assert not can_post(channel(megagroup=True, creator=True))
    assert not can_post(object())


class FakeAdapter(AIAdapter):
    """
    Провайдер, отвечающий заранее заданным текстом
    """

    provider: ClassVar[AIProvider] = AIProvider.OPENAI
    display_name: ClassVar[str] = "Fake"

    def __init__(self) -> None:
        """
        Подготовить журнал запросов
        """
        self.calls: list[tuple[str, bytes]] = []

    @override
    def _complete(self, instruction, context, timeout, output_limit):
        """
        Запомнить запрос и вернуть исправленный текст
        """
        self.calls.append((instruction, context))
        return " Исправленный текст "


@dataclass
class FakeAdapters:
    """
    Реестр с одним поддельным адаптером
    """

    adapter_instance: FakeAdapter = field(default_factory=FakeAdapter)

    async def adapter(self, provider):
        """
        Вернуть поддельный адаптер
        """
        return self.adapter_instance


@dataclass
class FakePublisher:
    """
    Telegram, запоминающий отложенные сообщения
    """

    fail_album: int = 0
    unavailable: bool = False
    scheduled: dict[int, tuple] = field(default_factory=dict)
    next_id: int = 100

    async def channels(self):
        """
        Вернуть один канал
        """
        return [TelegramChannel(-100, "Канал", "channel")]

    def _add(self, payload) -> int:
        """
        Сохранить сообщение и выдать идентификатор
        """
        self.next_id += 1
        self.scheduled[self.next_id] = payload
        return self.next_id

    async def schedule_text(self, channel_id, text, parse_mode, at):
        """
        Запланировать текст или воспроизвести недоступность Credentials
        """
        if self.unavailable:
            raise IntegrationError(503, "Credentials недоступен")
        return self._add(("text", channel_id, text, parse_mode, at))

    async def schedule_album(self, channel_id, files, at):
        """
        Запланировать альбом или отказать заданное число раз
        """
        if self.fail_album:
            self.fail_album -= 1
            raise TelegramError(502, "Telegram отклонил запрос: MEDIA_INVALID")
        return [self._add(("photo", channel_id, path.read_bytes(), at)) for path in files]

    async def cancel(self, channel_id, message_ids):
        """
        Удалить отложенные сообщения
        """
        for message_id in message_ids:
            self.scheduled.pop(message_id)


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Publications в тестовой базе
    """
    migrate_service("publications", "publications")


@pytest.fixture
async def harness(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить Publications с реальной базой и поддельными Telegram и AI
    """
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    monkeypatch.setenv("CREDENTIALS_URL", "")
    publisher = FakePublisher()
    adapters = FakeAdapters()
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        engine = DatabaseEngine(database_url())
        files = LocalFileStorage(tmp_path)
        app.state.review_service = ReviewService(engine, publication_stores, adapters, 5)
        app.state.schedule_service = ScheduleService(
            engine, publication_stores, publisher, files, now=lambda: NOW
        )
        try:
            yield client, publisher, adapters, tmp_path
        finally:
            await engine.dispose()


async def create_publication(client, text="Привет, <b>мир</b>") -> str:
    """
    Создать черновик и вернуть его UUID
    """
    response = await client.post("/publications", json={"text": text, "title": "Тест"})
    assert response.status_code == 201
    return response.json()["id"]


@pytest.mark.anyio
async def test_review_keeps_text_and_saves_result(harness):
    """
    Сохранить результат проверки, не меняя текст публикации
    """
    client, _, adapters, _ = harness
    publication_id = await create_publication(client)
    try:
        response = await client.post(
            f"/publications/{publication_id}/reviews",
            json={"provider": "deepseek", "kind": "spelling", "mode": "rewrite"},
        )
        assert response.status_code == 201
        review = response.json()
        assert review["result"] == "Исправленный текст"
        assert review["source_text"] == "Привет, <b>мир</b>"
        assert adapters.adapter_instance.calls[0][1] == "Привет, <b>мир</b>".encode()
        listed = (await client.get(f"/publications/{publication_id}/reviews")).json()
        assert [item["id_"] for item in listed["items"]] == [review["id_"]]
        assert (await client.get(f"/publications/{publication_id}")).json()["text"] == (
            "Привет, <b>мир</b>"
        )
        bad_provider = await client.post(
            f"/publications/{publication_id}/reviews", json={"provider": "claude", "kind": "facts"}
        )
        assert bad_provider.status_code == 422
        missing = await client.post(
            f"/publications/{uuid4()}/reviews", json={"provider": "openai", "kind": "facts"}
        )
        assert missing.status_code == 404
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_schedule_retry_and_cancel(harness):
    """
    Запланировать текст и альбом, повторить только альбом после ошибки и отменить
    """
    client, publisher, _, files_dir = harness
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    at = (NOW + timedelta(hours=2)).isoformat()
    try:
        for _ in range(2):
            uploaded = await client.post(f"{url}/illustrations", files={"file": ("a.png", PNG)})
            assert uploaded.status_code == 201
        publisher.fail_album = 1

        failed = await client.put(f"{url}/schedule", json={"channel_id": -100, "publish_at": at})
        assert failed.status_code == 502
        state = (await client.get(url)).json()
        assert state["status"] == "failed" and state["text_message_id"] is not None
        assert "MEDIA_INVALID" in state["error"]
        assert (await client.patch(url, json={"text": "Новый"})).status_code == 409

        retried = await client.put(f"{url}/schedule", json={"channel_id": -100, "publish_at": at})
        assert retried.status_code == 200
        state = (await client.get(url)).json()
        assert state["status"] == "scheduled" and len(state["media_message_ids"]) == 2
        kinds = [payload[0] for payload in publisher.scheduled.values()]
        assert kinds == ["text", "photo", "photo"]

        again = await client.put(f"{url}/schedule", json={"channel_id": -100, "publish_at": at})
        assert again.status_code == 409
        deleted = await client.post("/publications/bulk-delete", json=[publication_id])
        assert deleted.json() == {"deleted": 0}
        illustration_id = state["illustrations"][0]["id_"]
        assert (
            await client.delete(f"/publications/illustrations/{illustration_id}")
        ).status_code == 409

        assert (await client.delete(f"{url}/schedule")).status_code == 200
        assert publisher.scheduled == {}
        state = (await client.get(url)).json()
        assert state["status"] == "draft" and state["media_message_ids"] == []
        assert (await client.delete(f"{url}/schedule")).status_code == 409
        assert (await client.patch(url, json={"text": "Новый"})).status_code == 200
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])
    assert not any(files_dir.iterdir())


@pytest.mark.anyio
async def test_schedule_rejects_bad_time_and_limits_album(harness):
    """
    Отклонить время в прошлом и одиннадцатую иллюстрацию альбома
    """
    client, publisher, _, _ = harness
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    try:
        past = await client.put(
            f"{url}/schedule", json={"channel_id": -100, "publish_at": NOW.isoformat()}
        )
        assert past.status_code == 422
        assert (await client.get(url)).json()["status"] == "draft"
        for _ in range(10):
            await client.post(f"{url}/illustrations", files={"file": ("a.png", PNG)})
        extra = await client.post(f"{url}/illustrations", files={"file": ("a.png", PNG)})
        assert extra.status_code == 409
        channels = await client.get("/publications/channels")
        assert channels.json() == {"items": [{"id": -100, "title": "Канал", "username": "channel"}]}
        assert publisher.scheduled == {}
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_publication_crud_and_validation(harness):
    """
    Создать, найти по состоянию и отклонить слишком длинный текст
    """
    client, _, _, _ = harness
    publication_id = await create_publication(client)
    try:
        assert (await client.post("/publications", json={"text": "x" * 4097})).status_code == 422
        listed = await client.get("/publications", params={"status": "draft", "limit": 100})
        assert publication_id in {item["id_"] for item in listed.json()["items"]}
        assert (await client.patch(f"/publications/{uuid4()}", json={})).status_code == 404
        assert (
            await client.post(f"/publications/{uuid4()}/illustrations", files={"file": ("a", PNG)})
        ).status_code == 404
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])


@pytest.mark.anyio
async def test_schedule_marks_failure_when_secrets_unavailable(harness):
    """
    Не оставлять публикацию в планировании, если секреты Telegram недоступны
    """
    client, publisher, _, _ = harness
    publication_id = await create_publication(client)
    url = f"/publications/{publication_id}"
    publisher.unavailable = True
    try:
        at = (NOW + timedelta(hours=1)).isoformat()
        response = await client.put(f"{url}/schedule", json={"channel_id": -100, "publish_at": at})
        assert response.status_code == 503
        state = (await client.get(url)).json()
        assert state["status"] == "failed" and state["error"] == "Credentials недоступен"
        publisher.unavailable = False
        retried = await client.put(f"{url}/schedule", json={"channel_id": -100, "publish_at": at})
        assert retried.status_code == 200
        assert (await client.delete(f"{url}/schedule")).status_code == 200
    finally:
        await client.post("/publications/bulk-delete", json=[publication_id])
