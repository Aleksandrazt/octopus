"""
Кадры и файлы позиций трекера в виде, готовом к отправке в Telegram
"""

import io
from collections.abc import Mapping, Sequence
from typing import Any, Final

from services.telegram.audiobook_views import AUDIO_KIND, chapter_label
from services.telegram.contracts import (
    AudioInfo,
    Button,
    FileTooLargeError,
    Photo,
    Tracker,
    Upload,
)
from services.telegram.text import html

# Bot API принимает от бота файлы до 50 МБ
UPLOAD_LIMIT: Final = 50 * 1024 * 1024
PHOTOS_LIMIT: Final = 30
PHONE_VIDEO_TYPE: Final = "video/mp4"
# Остальной звук sendAudio не принимает: он уходит документом
PHONE_AUDIO_TYPES: Final = frozenset({"audio/mpeg", "audio/mp4"})
VIDEO_KIND: Final = "video"
READY_PLAYBACK: Final = "ready"
TOO_LARGE: Final = (
    "Файл больше 50 МБ: Telegram не даёт ботам отправлять такие. Открой его в приложении"
)


async def item_photos(
    tracker: Tracker, item: Mapping[str, Any], limit: int = PHOTOS_LIMIT
) -> list[Photo]:
    """
    Кадры позиции по порядку; подпись кадра становится подписью картинки
    """
    photos = []
    for image in (item.get("images") or [])[:limit]:
        content, content_type = await tracker.image(image["id_"])
        caption = html(image["caption"]) if image.get("caption") else None
        photos.append(Photo(content, content_type, caption))
    return photos


def find_media(item: Mapping[str, Any], media_id: str) -> Mapping[str, Any] | None:
    """
    Файл позиции по идентификатору
    """
    return next((media for media in item.get("media") or [] if media["id_"] == media_id), None)


def audio_info(item: Mapping[str, Any], media: Mapping[str, Any]) -> AudioInfo:
    """
    Подпись главы в проигрывателе Telegram: глава и название книги вместо тегов файла
    """
    duration = media.get("duration")
    return AudioInfo(
        chapter_label(media), item["title"], None if duration is None else round(duration)
    )


async def media_upload(
    tracker: Tracker,
    item: Mapping[str, Any],
    media: Mapping[str, Any],
    caption: str,
    buttons: Sequence[Sequence[Button]] = (),
) -> Upload:
    """
    Скачать файл позиции в память, не больше лимита Telegram

    Готовое видео берётся в той версии, что играет браузер: это MP4, который Telegram
    показывает со встроенным проигрывателем. Размер проверяется и заранее по сведениям
    трекера, и по ходу чтения: перепакованное видео может оказаться больше исходного.
    """
    if media.get("size", 0) > UPLOAD_LIMIT:
        raise FileTooLargeError(TOO_LARGE)
    is_video = media.get("kind") == VIDEO_KIND
    stream = is_video and media.get("playback") == READY_PLAYBACK
    buffer = io.BytesIO()
    async with tracker.media(media["id_"], stream) as download:
        async for chunk in download.chunks:
            if buffer.tell() + len(chunk) > UPLOAD_LIMIT:
                raise FileTooLargeError(TOO_LARGE)
            buffer.write(chunk)
        content_type = download.content_type
    buffer.seek(0)
    playable_audio = media.get("kind") == AUDIO_KIND and content_type in PHONE_AUDIO_TYPES
    return Upload(
        file=buffer,
        file_name=media.get("file_name") or "file",
        content_type=content_type,
        video=content_type == PHONE_VIDEO_TYPE,
        caption=caption,
        audio=audio_info(item, media) if playable_audio else None,
        buttons=buttons,
    )
