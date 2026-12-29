"""
Аудиокнига в боте: подписи глав, список глав по страницам и кнопки закладки
"""

from collections.abc import Mapping, Sequence
from itertools import takewhile
from typing import Any, Final

from services.telegram.buttons import button
from services.telegram.callbacks import Action, pack_id
from services.telegram.contracts import Button, Reply
from services.telegram.text import bold, html

AUDIOBOOK_KIND: Final = "audiobook"
AUDIO_KIND: Final = "audio"
FRONT_MATTER: Final = "Вступление"
CHAPTERS_PAGE: Final = 20
# Глава из множества мелких файлов приходит частями, чтобы не упереться в лимиты Telegram
CHAPTER_FILES_LIMIT: Final = 10
HEARD_MARK: Final = "✅"
PLAY_MARK: Final = "▶️"
# Последний аргумент кнопки закладки: только отметить или сразу прислать следующую главу
STAY: Final = "0"
GO_ON: Final = "1"

type Media = Mapping[str, Any]


def audio_files(item: Mapping[str, Any]) -> list[Media]:
    """
    Аудиофайлы позиции в порядке прослушивания
    """
    return [media for media in item.get("media") or [] if media.get("kind") == AUDIO_KIND]


def keeps_bookmark(item: Mapping[str, Any]) -> bool:
    """
    Закладка есть только у аудиокниги: у бумажной книги прогресс в страницах
    """
    return item.get("kind") == AUDIOBOOK_KIND


def chapter_label(media: Media) -> str:
    """
    «Том 2 · Глава 5 · фрагмент 3»; файл без номера главы — своё название или имя файла
    """
    chapter = media.get("episode")
    if chapter is None:
        return media.get("title") or media.get("file_name") or "файл"
    parts = [
        f"Том {media['season']}" if media.get("season") is not None else None,
        f"Глава {chapter}" if chapter else FRONT_MATTER,
        f"фрагмент {media['part']}" if media.get("part") is not None else None,
        media.get("title"),
    ]
    return " · ".join(part for part in parts if part)


def _index(files: Sequence[Media], media_id: str | None) -> int | None:
    """
    Место файла в списке или None
    """
    return next((index for index, file in enumerate(files) if file["id_"] == media_id), None)


def _place(media: Media) -> tuple[int | None, int | None]:
    """
    Том и глава файла
    """
    return media.get("season"), media.get("episode")


def chapter_from(files: Sequence[Media], media_id: str) -> list[Media]:
    """
    Файлы той же главы начиная с указанного; файл без номера главы идёт один
    """
    start = _index(files, media_id)
    if start is None:
        return []
    first = files[start]
    if first.get("episode") is None:
        return [first]
    same = takewhile(lambda file: _place(file) == _place(first), files[start:])
    return list(same)[:CHAPTER_FILES_LIMIT]


def listen_rows(item: Mapping[str, Any]) -> list[list[Button]]:
    """
    Кнопки карточки: слушать дальше с закладки и список глав
    """
    files = audio_files(item)
    if not files:
        return []
    item_id = pack_id(item["id_"])
    rows = [[button(f"🎧 Главы и файлы ({len(files)})", Action.CHAPTERS, item_id)]]
    following = _index(files, item.get("next_listen_id"))
    if following is not None:
        media = files[following]
        label = f"{PLAY_MARK} Слушать: {chapter_label(media)}"
        rows.insert(0, [button(label, Action.LISTEN, item_id, pack_id(media["id_"]))])
    return rows


def bookmark_line(item: Mapping[str, Any]) -> str | None:
    """
    «Дослушала до: Глава 5 · фрагмент 2 (файл 12 из 40)» или None без закладки
    """
    files = audio_files(item)
    index = _index(files, item.get("last_listened_id"))
    if index is None:
        return None
    return f"Дослушала до: {chapter_label(files[index])} (файл {index + 1} из {len(files)})"


def bookmark_rows(item: Mapping[str, Any], media: Media, last: bool) -> list[list[Button]]:
    """
    Кнопки под присланным файлом; «дальше» — только под последним из присланных

    Файл без номера главы трекер закладкой не отметит, поэтому кнопок под ним нет.
    """
    if not keeps_bookmark(item) or media.get("episode") is None:
        return []
    args = (pack_id(item["id_"]), pack_id(media["id_"]))
    rows = [[button(f"{HEARD_MARK} Дослушала досюда", Action.HEARD, *args, STAY)]]
    if last and audio_files(item)[-1]["id_"] != media["id_"]:
        rows.append([button("⏭ Дослушала, дальше", Action.HEARD, *args, GO_ON)])
    return rows


def chapters_reply(item: Mapping[str, Any], page: int | None = None) -> Reply:
    """
    Страница списка файлов: прослушанные с галочкой, нажатие присылает главу

    Без номера открывается страница, на которой остановилась.
    """
    files = audio_files(item)
    item_id = pack_id(item["id_"])
    heard = _index(files, item.get("last_listened_id"))
    following = _index(files, item.get("next_listen_id"))
    last_page = max(0, (len(files) - 1) // CHAPTERS_PAGE)
    wanted = (following or 0) // CHAPTERS_PAGE if page is None else page
    shown = min(wanted, last_page)
    start = shown * CHAPTERS_PAGE
    buttons = [
        [
            button(
                f"{HEARD_MARK if heard is not None and index <= heard else PLAY_MARK}"
                f" {chapter_label(media)}",
                Action.LISTEN,
                item_id,
                pack_id(media["id_"]),
            )
        ]
        for index, media in enumerate(files[start : start + CHAPTERS_PAGE], start)
    ]
    around = [("◀️", shown - 1), ("▶️", shown + 1)]
    if turns := [
        button(text, Action.CHAPTERS, item_id, str(target))
        for text, target in around
        if 0 <= target <= last_page
    ]:
        buttons.append(turns)
    buttons.append([button("⬅️ К карточке", Action.ITEM, item_id)])
    lines = [f"🎧 {bold(item['title'])}", html(bookmark_line(item) or f"Файлов: {len(files)}")]
    if last_page:
        lines.append(f"Страница {shown + 1} из {last_page + 1}")
    return Reply("\n".join(lines), buttons)
