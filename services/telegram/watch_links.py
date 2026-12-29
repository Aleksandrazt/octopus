"""
Подписанные ссылки на просмотр файлов трекера с телефона

Ссылку выдаёт бот, проверяет сервис просмотра. Оба знают общий ключ из тома секретов,
поэтому ссылка переживает перезапуск, а подделать или продлить её без ключа нельзя.
"""

import hashlib
import hmac
import json
from base64 import urlsafe_b64decode, urlsafe_b64encode
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Final

SIGNATURE_BYTES: Final = 16
# Хватает на фильм вечером, но утёкшая ссылка к утру уже не работает
LINK_LIFETIME: Final = timedelta(hours=12)
SEPARATOR: Final = "."


def _encode(raw: bytes) -> str:
    """
    base64url без «=»: токен целиком помещается в путь адреса
    """
    return urlsafe_b64encode(raw).decode().rstrip("=")


def _decode(value: str) -> bytes:
    """
    Обратное к _encode; мусор — ValueError
    """
    return urlsafe_b64decode(value + "=" * (-len(value) % 4))


@dataclass(frozen=True, slots=True)
class WatchGrant:
    """
    Что разрешает ссылка: какой файл, как его отдавать, подпись на странице и срок
    """

    media_id: str
    video: bool
    title: str
    expires_at: datetime
    audio: bool = False


@dataclass(frozen=True, slots=True)
class WatchLink:
    """
    Выданная ссылка и до какого времени она действует
    """

    url: str
    expires_at: datetime


@dataclass(frozen=True, slots=True)
class WatchTokens:
    """
    Подпись и проверка токенов просмотра ключом HMAC-SHA256
    """

    key: bytes = field(repr=False)
    now: Callable[[], datetime] = lambda: datetime.now(UTC)

    def sign(self, grant: WatchGrant) -> str:
        """
        Токен: данные разрешения и укороченная подпись
        """
        payload = json.dumps(
            {
                "m": grant.media_id,
                "v": grant.video,
                "a": grant.audio,
                "t": grant.title,
                "e": int(grant.expires_at.timestamp()),
            },
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode()
        return f"{_encode(payload)}{SEPARATOR}{_encode(self._signature(payload))}"

    def verify(self, token: str) -> WatchGrant | None:
        """
        Разрешение из токена; чужая подпись, мусор и истёкший срок — None
        """
        body, _, signature = token.partition(SEPARATOR)
        try:
            payload, given = _decode(body), _decode(signature)
        except ValueError:
            return None
        if not hmac.compare_digest(given, self._signature(payload)):
            return None
        try:
            data = json.loads(payload)
            grant = WatchGrant(
                media_id=str(data["m"]),
                video=bool(data["v"]),
                title=str(data["t"]),
                expires_at=datetime.fromtimestamp(int(data["e"]), UTC),
                # Ссылки, выданные до появления аудио, этого признака не несут
                audio=bool(data.get("a")),
            )
        except (ValueError, KeyError, TypeError):
            return None
        return grant if grant.expires_at > self.now() else None

    def _signature(self, payload: bytes) -> bytes:
        """
        Подпись данных токена
        """
        return hmac.new(self.key, payload, hashlib.sha256).digest()[:SIGNATURE_BYTES]


class WatchLinks:
    """
    Выдаёт ссылки на страницу просмотра с заданным сроком
    """

    def __init__(self, tokens: WatchTokens, lifetime: timedelta = LINK_LIFETIME) -> None:
        """
        Запомнить подпись и срок ссылки
        """
        self._tokens = tokens
        self._lifetime = lifetime

    def issue(
        self, base_url: str, media_id: str, title: str, video: bool, audio: bool = False
    ) -> WatchLink:
        """
        Ссылка на просмотр или скачивание файла по адресу, с которого её откроет телефон
        """
        expires_at = self._tokens.now() + self._lifetime
        token = self._tokens.sign(WatchGrant(media_id, video, title, expires_at, audio))
        return WatchLink(f"{base_url.rstrip('/')}/watch/{token}", expires_at)
