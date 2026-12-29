"""
Адаптер Bot API Telegram: длинный опрос, сообщения, кнопки, картинки и файлы
"""

import json
from collections.abc import Mapping, Sequence
from http import HTTPStatus
from typing import Any, Final

import httpx

from services.telegram.contracts import (
    Chat,
    Incoming,
    Photo,
    Reply,
    TelegramError,
    TelegramRejected,
    TelegramTimeout,
    TelegramUnavailable,
    Upload,
)
from services.telegram.files import content_type
from services.telegram.text import CAPTION_LIMIT, MESSAGE_LIMIT, fit

PARSE_MODE: Final = "HTML"
PRIVATE_CHAT: Final = "private"
# Запас сверх длинного опроса, чтобы ответ Telegram успел прийти
POLL_MARGIN_SECONDS: Final = 10
REQUEST_SECONDS: Final = 15
UPLOAD_SECONDS: Final = 300
MEDIA_GROUP_LIMIT: Final = 10
ALLOWED_UPDATES: Final = ("message", "callback_query")
# Поля сообщения с голосом: голосовое, аудиофайл и кружок
VOICE_KEYS: Final = ("voice", "audio", "video_note")
# Отказ Telegram, когда того же бота опрашивает ещё кто-то
OTHER_RECEIVER: Final = "other getUpdates request"
# Повторная правка тем же текстом — не ошибка: пользователь нажал кнопку дважды
NOT_MODIFIED: Final = "message is not modified"


def upload_request(upload: Upload) -> tuple[str, str, dict[str, str]]:
    """
    Метод Bot API, поле файла и свои параметры: видео и аудио играют прямо в чате
    """
    if upload.video:
        return "sendVideo", "video", {"supports_streaming": "true"}
    if (audio := upload.audio) is not None:
        fields = {"title": audio.title, "performer": audio.performer}
        if audio.duration is not None:
            fields["duration"] = str(audio.duration)
        return "sendAudio", "audio", fields
    return "sendDocument", "document", {}


def keyboard(reply: Reply) -> dict[str, str]:
    """
    Клавиатура в формате Bot API: меню под полем ввода или кнопки под сообщением
    """
    if reply.menu:
        rows = [[{"text": text} for text in row] for row in reply.menu]
        markup = {"keyboard": rows, "resize_keyboard": True, "is_persistent": True}
        return {"reply_markup": json.dumps(markup, ensure_ascii=False)}
    if not reply.buttons:
        return {}
    rows = [
        [{"text": button.text, "callback_data": button.data} for button in row]
        for row in reply.buttons
    ]
    return {"reply_markup": json.dumps({"inline_keyboard": rows}, ensure_ascii=False)}


def largest_photo(sizes: Sequence[Mapping[str, Any]] | None) -> str | None:
    """
    Идентификатор самого крупного размера фото; Telegram присылает их по возрастанию
    """
    return sizes[-1].get("file_id") if sizes else None


def media_size(message: Mapping[str, Any]) -> int | None:
    """
    Размер присланного видео или самого крупного фото, если Telegram его указал
    """
    if (video := message.get("video")) is not None:
        return video.get("file_size")
    sizes = message.get("photo") or []
    return sizes[-1].get("file_size") if sizes else None


def parse_update(update: Mapping[str, Any]) -> Incoming:
    """
    Входящее событие: сообщение или нажатие кнопки; прочее — пустое событие
    """
    update_id = int(update["update_id"])
    if (callback := update.get("callback_query")) is not None:
        message = callback.get("message") or {}
        chat = message.get("chat") or {}
        return Incoming(
            update_id=update_id,
            user_id=(callback.get("from") or {}).get("id"),
            chat_id=chat.get("id"),
            private=chat.get("type") == PRIVATE_CHAT,
            callback_id=callback.get("id"),
            callback_data=callback.get("data"),
            message_id=message.get("message_id"),
        )
    message = update.get("message") or {}
    chat = message.get("chat") or {}
    return Incoming(
        update_id=update_id,
        user_id=(message.get("from") or {}).get("id"),
        chat_id=chat.get("id"),
        private=chat.get("type") == PRIVATE_CHAT,
        text=message.get("text"),
        voice=any(key in message for key in VOICE_KEYS),
        photo=largest_photo(message.get("photo")),
        video=(message.get("video") or {}).get("file_id"),
        caption=message.get("caption"),
        file_size=media_size(message),
        media_group=message.get("media_group_id"),
        message_id=message.get("message_id"),
    )


class TelegramBotApi:
    """
    Вызовы Bot API по токену бота

    Токен входит в адрес запроса, поэтому текст ошибок httpx в сообщения не попадает.
    """

    def __init__(self, http: httpx.AsyncClient, api_url: str, poll_seconds: int) -> None:
        """
        Запомнить HTTP-клиент, адрес Bot API и длительность длинного опроса
        """
        self._http = http
        self._api_url = api_url.rstrip("/")
        self._poll_seconds = poll_seconds

    async def updates(self, token: str, offset: int | None) -> list[Incoming]:
        """
        События после offset; Telegram держит запрос, пока их нет, до конца опроса
        """
        payload: dict[str, Any] = {
            "timeout": self._poll_seconds,
            "allowed_updates": list(ALLOWED_UPDATES),
        }
        if offset is not None:
            payload["offset"] = offset
        result = await self._call(
            token, "getUpdates", json=payload, timeout=self._poll_seconds + POLL_MARGIN_SECONDS
        )
        return [parse_update(update) for update in result]

    async def confirm(self, token: str, offset: int) -> None:
        """
        Подтвердить события до offset; следующие Telegram оставит другому получателю
        """
        await self._call(token, "getUpdates", json={"offset": offset, "limit": 1, "timeout": 0})

    async def set_commands(self, token: str, commands: Mapping[str, str]) -> None:
        """
        Заменить меню команд бота
        """
        listed = [{"command": name, "description": text} for name, text in commands.items()]
        await self._call(token, "setMyCommands", json={"commands": listed})

    async def username(self, token: str) -> str | None:
        """
        Имя бота для ссылки t.me
        """
        return (await self._call(token, "getMe")).get("username")

    async def send(self, token: str, chat_id: int, reply: Reply) -> None:
        """
        Отправить сообщение с кнопками
        """
        await self._call(token, "sendMessage", data=self._message(chat_id, reply))

    async def edit(self, token: str, chat: Chat, reply: Reply) -> None:
        """
        Заменить текст и кнопки сообщения; без сообщения отправить новое
        """
        if chat.message_id is None:
            await self.send(token, chat.chat_id, reply)
            return
        data = self._message(chat.chat_id, reply) | {"message_id": str(chat.message_id)}
        try:
            await self._call(token, "editMessageText", data=data)
        except TelegramError as error:
            if NOT_MODIFIED not in str(error):
                raise

    async def answer_callback(self, token: str, callback_id: str, text: str | None) -> None:
        """
        Подтвердить нажатие кнопки, иначе Telegram показывает на ней часики
        """
        data = {"callback_query_id": callback_id} | ({"text": text} if text else {})
        await self._call(token, "answerCallbackQuery", data=data)

    async def send_photos(self, token: str, chat_id: int, photos: Sequence[Photo]) -> None:
        """
        Отправить картинку с кнопками или альбомы по десять картинок; у альбома кнопок нет
        """
        if len(photos) == 1:
            photo = photos[0]
            data = {"chat_id": str(chat_id), "parse_mode": PARSE_MODE}
            if photo.caption:
                data["caption"] = fit(photo.caption, CAPTION_LIMIT)
            data |= keyboard(Reply("", photo.buttons))
            files = {"photo": ("photo", photo.content, photo.content_type)}
            await self._call(token, "sendPhoto", data=data, files=files, timeout=UPLOAD_SECONDS)
            return
        for start in range(0, len(photos), MEDIA_GROUP_LIMIT):
            await self._send_album(token, chat_id, photos[start : start + MEDIA_GROUP_LIMIT])

    async def send_file(self, token: str, chat_id: int, upload: Upload) -> None:
        """
        Отправить видео или аудио с проигрывателем Telegram либо файл документом
        """
        method, field_name, fields = upload_request(upload)
        data = {"chat_id": str(chat_id), "parse_mode": PARSE_MODE} | fields
        data |= keyboard(Reply("", upload.buttons))
        if upload.caption:
            data["caption"] = fit(upload.caption, CAPTION_LIMIT)
        files = {field_name: (upload.file_name, upload.file, upload.content_type)}
        await self._call(token, method, data=data, files=files, timeout=UPLOAD_SECONDS)

    async def download(self, token: str, file_id: str) -> tuple[bytes, str]:
        """
        Скачать присланный файл: сначала узнать его путь, затем забрать содержимое

        Bot API отдаёт ботам файлы не больше 20 МБ; больший getFile отклоняет.
        """
        path = (await self._call(token, "getFile", data={"file_id": file_id})).get("file_path")
        if not path:
            raise TelegramRejected("Telegram не отдал файл")
        try:
            response = await self._http.get(
                f"{self._api_url}/file/bot{token}/{path}", timeout=UPLOAD_SECONDS
            )
        except httpx.RequestError:
            raise TelegramUnavailable("Telegram недоступен") from None
        if response.is_error:
            raise TelegramRejected(f"Telegram не отдал файл: статус {response.status_code}")
        return response.content, content_type(path)

    async def _send_album(self, token: str, chat_id: int, photos: Sequence[Photo]) -> None:
        """
        Отправить до десяти картинок одним альбомом
        """
        media = [
            {"type": "photo", "media": f"attach://photo{index}"}
            | (
                {"caption": fit(photo.caption, CAPTION_LIMIT), "parse_mode": PARSE_MODE}
                if photo.caption
                else {}
            )
            for index, photo in enumerate(photos)
        ]
        files = {
            f"photo{index}": (f"photo{index}", photo.content, photo.content_type)
            for index, photo in enumerate(photos)
        }
        data = {"chat_id": str(chat_id), "media": json.dumps(media, ensure_ascii=False)}
        await self._call(token, "sendMediaGroup", data=data, files=files, timeout=UPLOAD_SECONDS)

    @staticmethod
    def _message(chat_id: int, reply: Reply) -> dict[str, str]:
        """
        Поля сообщения: чат, текст в HTML без превью ссылок и кнопки
        """
        return {
            "chat_id": str(chat_id),
            "text": fit(reply.text, MESSAGE_LIMIT),
            "parse_mode": PARSE_MODE,
            "link_preview_options": json.dumps({"is_disabled": True}),
        } | keyboard(reply)

    async def _call(
        self, token: str, method: str, *, timeout: float = REQUEST_SECONDS, **kwargs: Any
    ) -> Any:
        """
        Вызвать метод Bot API и вернуть его result; отказ Telegram — TelegramError
        """
        try:
            response = await self._http.post(
                f"{self._api_url}/bot{token}/{method}", timeout=timeout, **kwargs
            )
        except httpx.TimeoutException:
            raise TelegramTimeout("Telegram не ответил вовремя") from None
        except httpx.RequestError:
            raise TelegramUnavailable("Telegram недоступен") from None
        try:
            body = response.json()
        except ValueError:
            raise TelegramRejected(f"Telegram ответил статусом {response.status_code}") from None
        if not body.get("ok"):
            raise TelegramRejected(self._refusal(response, body))
        return body.get("result")

    @staticmethod
    def _refusal(response: httpx.Response, body: Mapping[str, Any]) -> str:
        """
        Понятная причина отказа; неверный токен называется прямо
        """
        if response.status_code == HTTPStatus.UNAUTHORIZED:
            return "Telegram не принял токен бота: проверь запись в учётных данных"
        if response.status_code == HTTPStatus.FORBIDDEN:
            return "Telegram не дал написать пользователю: сначала отправь боту /start с телефона"
        description = body.get("description") or f"статус {response.status_code}"
        if OTHER_RECEIVER in description:
            return "Бот уже работает на другом компьютере: выключи его там или здесь"
        return f"Telegram отказал: {description}"
