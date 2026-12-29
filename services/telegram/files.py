"""
Типы и имена файлов, которые бот скачивает из Telegram и загружает в разделы
"""

from typing import Final

# Сколько Bot API разрешает боту скачать
DOWNLOAD_LIMIT: Final = 20 * 1024 * 1024
DEFAULT_TYPE: Final = "image/jpeg"
# Картинку тяжелее Bot API не принимает как фото, её можно отправить только файлом
PHOTO_LIMIT: Final = 10 * 1024 * 1024
# Тип файла по расширению пути в Telegram
TYPES: Final = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "mp4": "video/mp4",
    "mov": "video/quicktime",
    "webm": "video/webm",
}
EXTENSIONS: Final = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
}
UPLOAD_PREFIX: Final = "telegram"


def content_type(path: str) -> str:
    """
    Тип файла по расширению; без знакомого расширения — JPEG, как у фото Telegram
    """
    return TYPES.get(path.rpartition(".")[2].lower(), DEFAULT_TYPE)


def upload_name(kind: str) -> str:
    """
    Имя для загрузки в раздел с расширением, соответствующим типу
    """
    return f"{UPLOAD_PREFIX}.{EXTENSIONS.get(kind, 'bin')}"
