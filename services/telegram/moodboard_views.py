"""
Мудборды в боте: список папок, подписи картинок, выбор папки и итог добавления
"""

from collections.abc import Mapping, Sequence
from itertools import batched
from typing import Any, Final

from services.telegram.callbacks import Action, Callback, CallbackError, pack_id, unpack_id
from services.telegram.contracts import Button, Reply
from services.telegram.models import MoodboardFolder, MoodboardOverview
from services.telegram.pending import Target
from services.telegram.section_views import CANCEL_BUTTON, ask_button
from services.telegram.text import bold, html, short

# Название мудборда длиннее не принимает сервис Moodboards
TITLE_LIMIT: Final = 300
NOTES_PREVIEW: Final = 300
UNTITLED: Final = "Без названия"
UNFILED: Final = "Без папки"
# Место папки в данных кнопки, если мудборд лежит без папки
NO_FOLDER: Final = "-"
FOLDERS_PER_ROW: Final = 2
# Telegram не принимает больше 100 кнопок под сообщением
FOLDERS_LIMIT: Final = 90
# Картинок за раз: столько помещается в альбом Telegram
PAGE_SIZE: Final = 10
HEADING: Final = "🎨 Мудборды"
PHOTO_BUTTON: Final = "🎨 В мудборды"
ADD_BUTTON: Final = "➕ 🎨 Мудборд"
ADD_UNFILED_BUTTON: Final = "➕ 🎨 Без папки"
MORE_BUTTON: Final = "Ещё ▶️"
ALL_FOLDERS_BUTTON: Final = "🎨 Все папки"
OPEN_FOLDER_BUTTON: Final = "Открыть папку"
UNDO_BUTTON: Final = "🗑 Убрать"
HINT: Final = (
    "Открой папку, чтобы посмотреть картинки или добавить новые. Можно и просто прислать"
    " фото или альбом: бот спросит, в какую папку их положить."
)
FOLDER_GONE: Final = "Этой папки больше нет"
KEPT_ON_PLACE: Final = "они остались на прежнем месте"


def pack_folder(folder_id: str | None) -> str:
    """
    Папка для кнопки
    """
    return NO_FOLDER if folder_id is None else pack_id(folder_id)


def unpack_folder(value: str) -> str | None:
    """
    Папка из кнопки; None — мудборды без папки
    """
    return None if value == NO_FOLDER else unpack_id(value)


def unpack_skip(value: str) -> int:
    """
    Номер первой картинки страницы из кнопки
    """
    if not value.isdecimal():
        raise CallbackError("Неверный номер картинки")
    return int(value)


def folder_size(overview: MoodboardOverview, folder_id: str | None) -> tuple[str, int] | None:
    """
    Название и число мудбордов папки; None, если её нет
    """
    if folder_id is None:
        return UNFILED, overview["unfiled"]
    return next(
        (
            (item["title"], item["boards"])
            for item in overview["folders"]
            if item["id_"] == folder_id
        ),
        None,
    )


def folder_rows(buttons: Sequence[Button]) -> list[list[Button]]:
    """
    Кнопки папок по две в ряд
    """
    return [list(row) for row in batched(buttons, FOLDERS_PER_ROW, strict=False)]


def open_button(label: str, folder_id: str | None, skip: int = 0) -> Button:
    """
    Кнопка, которая присылает картинки папки начиная с номера skip
    """
    data = Callback(Action.MOODBOARD_FOLDER, (pack_folder(folder_id), str(skip)))
    return Button(short(label), data.pack())


def overview_reply(overview: MoodboardOverview) -> Reply:
    """
    Папки кнопками с числом картинок
    """
    folders = [
        open_button(f"{short(item['title'], 40)} · {item['boards']}", item["id_"])
        for item in overview["folders"][:FOLDERS_LIMIT]
    ]
    if overview["unfiled"]:
        folders.append(open_button(f"{UNFILED} · {overview['unfiled']}", None))
    add = ask_button(ADD_UNFILED_BUTTON, Target.MOODBOARD.value, NO_FOLDER)
    return Reply(f"{bold(HEADING)}\n\n{html(HINT)}", [*folder_rows(folders), [add]])


def board_caption(board: Mapping[str, Any]) -> str:
    """
    Подпись картинки: название и начало заметок
    """
    notes = html(short(str(board.get("notes") or ""), NOTES_PREVIEW))
    return "\n".join(line for line in (bold(board["title"]), notes) if line)


def page_reply(folder_id: str | None, title: str, total: int, skip: int, shown: int) -> Reply:
    """
    Сообщение под картинками папки: какие показаны, следующие, добавить и все папки
    """
    end = skip + shown
    state = f"{skip + 1}–{end} из {total}" if shown else "картинок пока нет"
    rows = [[open_button(MORE_BUTTON, folder_id, end)]] if shown and end < total else []
    rows.append([ask_button(ADD_BUTTON, Target.MOODBOARD.value, pack_folder(folder_id))])
    rows.append([Button(ALL_FOLDERS_BUTTON, Callback(Action.MOODBOARDS).pack())])
    return Reply(f"🎨 {bold(title)}: {state}", rows)


def choice_reply(folders: Sequence[MoodboardFolder], intro: str = "") -> Reply:
    """
    Выбор папки для присланных фото
    """
    buttons = [
        Button(
            short(item["title"]),
            Callback(Action.MOODBOARD_SAVE, (pack_folder(item["id_"]),)).pack(),
        )
        for item in folders[:FOLDERS_LIMIT]
    ]
    unfiled = Button(UNFILED, Callback(Action.MOODBOARD_SAVE, (NO_FOLDER,)).pack())
    cancel = Button(CANCEL_BUTTON, Callback(Action.CANCEL).pack())
    question = "🎨 В какую папку мудбордов положить?"
    return Reply(
        f"{html(intro)}. {question}" if intro else question,
        [*folder_rows([*buttons, unfiled]), [cancel]],
    )


def added_reply(
    folder_id: str | None, folder: str, title: str, added: Sequence[str], known: int, undo: bool
) -> Reply:
    """
    Итог: куда легли фото и сколько из них уже было в мудбордах

    undo — под сообщением есть кнопка, которая убирает единственный новый мудборд.
    """
    lines = []
    if added:
        count = "" if len(added) == 1 else f" · фото: {len(added)}"
        place = UNFILED.lower() if folder_id is None else f"в папке «{html(folder)}»"
        lines.append(f"✅ Добавлено в мудборды, {place}:\n{bold(title)}{count}")
    if known:
        lines.append(known_text(known))
    row = [open_button(OPEN_FOLDER_BUTTON, folder_id)]
    if undo and len(added) == 1:
        data = Callback(Action.MOODBOARD_UNDO, (pack_id(added[0]),)).pack()
        row.insert(0, Button(UNDO_BUTTON, data))
    return Reply("\n".join(lines), [row])


def known_text(count: int) -> str:
    """
    Сколько присланных картинок уже было в мудбордах
    """
    return f"Уже есть в мудбордах: {count}, {KEPT_ON_PLACE}"


def skipped_videos(count: int) -> str:
    """
    Сколько видео не попало в мудборды
    """
    return f"Видео пропущено: {count}, в мудборды кладутся только фото"


def board_text(caption: str | None, fallback: str) -> tuple[str, str]:
    """
    Название и заметки из подписи: первая строка и остальное; без подписи — запасное название
    """
    title, _, notes = (caption or "").strip().partition("\n")
    return short(title.strip() or fallback, TITLE_LIMIT), notes.strip()
