"""
Сообщения бота о заметках: карточка записи, списки и разбор тегов из текста
"""

import re
from collections.abc import Mapping, Sequence
from typing import Any, Final

from services.common.hashtags import without_trailing_hashtags
from services.telegram.callbacks import Action, Callback, pack_id
from services.telegram.contracts import Button, Reply
from services.telegram.text import MESSAGE_LIMIT, bold, fit, html, short

# Теги из текста: «#идея», «#план-2027»; решётка внутри слова тегом не считается
HASHTAG: Final = re.compile(r"(?<![\w#])#(\w[\w-]*)")
MAX_TAGS: Final = 20
TAG_LENGTH: Final = 50
LIST_LIMIT: Final = 10
BODY_PREVIEW: Final = 1500
KIND_ICONS: Final[Mapping[str, str]] = {"note": "📝", "idea": "💡", "goal": "🎯"}
KIND_LABELS: Final[Mapping[str, str]] = {"note": "Заметка", "idea": "Идея", "goal": "Цель"}
DAY_PLAN_ON: Final = "📌 В плане дня"
DAY_PLAN_OFF: Final = "📌 В план дня"
POST_BUTTON: Final = "✍️ Заготовка поста"
SORT_BUTTON: Final = "📂 В раздел"
RECENT_BUTTON: Final = "↩️ Последние заметки"
STEP_DONE: Final = "✅"
STEP_OPEN: Final = "⬜"


def hashtags(text: str) -> list[str]:
    """
    Теги из «#слов» текста в нижнем регистре, без повторов и не длиннее поля тега
    """
    tags = (match.lower() for match in HASHTAG.findall(text) if len(match) <= TAG_LENGTH)
    return list(dict.fromkeys(tags))[:MAX_TAGS]


def note_heading(note: Mapping[str, Any]) -> str:
    """
    Заголовок записи или первая непустая строка её текста без #тегов в конце, как
    называет запись сервис заметок
    """
    if note.get("title"):
        return note["title"]
    lines = (line.strip() for line in str(note.get("body", "")).splitlines())
    first = next((line for line in lines if line), None)
    return "Без названия" if first is None else without_trailing_hashtags(first)


def note_label(note: Mapping[str, Any]) -> str:
    """
    Подпись записи в списке: значок вида и заголовок
    """
    return f"{KIND_ICONS.get(note['kind'], '📝')} {note_heading(note)}"


def steps_progress(note: Mapping[str, Any]) -> str | None:
    """
    Сколько шагов сделано: «2/5»; без шагов — ничего
    """
    steps = note.get("steps") or []
    if not steps:
        return None
    return f"{sum(1 for step in steps if step['done'])}/{len(steps)}"


def note_text(note: Mapping[str, Any]) -> str:
    """
    Текст карточки: вид, заголовок, текст, шаги, теги и отметки
    """
    kind = note["kind"]
    lines = [f"{KIND_ICONS.get(kind, '📝')} {html(KIND_LABELS.get(kind, kind))}"]
    if note.get("title"):
        lines.append(bold(note["title"]))
    if body := str(note.get("body", "")).strip():
        lines.append(html(body[:BODY_PREVIEW] + ("…" if len(body) > BODY_PREVIEW else "")))
    if steps := note.get("steps"):
        lines += [
            "",
            *(f"{STEP_DONE if s['done'] else STEP_OPEN} {html(s['text'])}" for s in steps),
        ]
    marks = [" ".join(f"#{html(tag)}" for tag in note.get("tags") or [])]
    if note.get("day_plan"):
        marks.append("📌 в плане дня")
    if note.get("publication_id"):
        marks.append("✍️ есть заготовка поста")
    if marks := [mark for mark in marks if mark]:
        lines += ["", " · ".join(marks)]
    return fit("\n".join(lines), MESSAGE_LIMIT)


def note_reply(note: Mapping[str, Any], intro: str | None = None) -> Reply:
    """
    Карточка записи с кнопками: план дня, смена вида, выбор раздела, заготовка поста и список
    """
    packed = pack_id(note["id_"])
    day_plan = bool(note.get("day_plan"))
    kinds = [
        Button(
            f"{KIND_ICONS[kind]} {KIND_LABELS[kind]}",
            Callback(Action.NOTE_KIND, (packed, kind)).pack(),
        )
        for kind in KIND_LABELS
        if kind != note["kind"]
    ]
    buttons = [
        [
            Button(
                DAY_PLAN_ON if day_plan else DAY_PLAN_OFF,
                Callback(Action.NOTE_DAY, (packed, "0" if day_plan else "1")).pack(),
            )
        ],
        kinds,
        [
            Button(SORT_BUTTON, Callback(Action.SORT, (packed,)).pack()),
            Button(POST_BUTTON, Callback(Action.NOTE_POST, (packed,)).pack()),
        ],
        [Button(RECENT_BUTTON, Callback(Action.NOTES).pack())],
    ]
    text = note_text(note)
    return Reply(f"{intro}\n\n{text}" if intro else text, buttons)


def notes_reply(title: str, notes: Sequence[Mapping[str, Any]], empty: str) -> Reply:
    """
    Список записей кнопками: нажатие открывает карточку
    """
    if not notes:
        return Reply(f"{bold(title)}\n\n{html(empty)}")
    buttons = [
        [Button(short(note_label(note)), Callback(Action.NOTE, (pack_id(note["id_"]),)).pack())]
        for note in notes[:LIST_LIMIT]
    ]
    return Reply(f"{bold(title)}\n\nОткрой запись кнопкой ниже.", buttons)


def goals_reply(goals: Sequence[Mapping[str, Any]]) -> Reply:
    """
    Активные цели с прогрессом шагов; нажатие открывает карточку цели
    """
    if not goals:
        return Reply(f"{bold('Цели')}\n\nАктивных целей нет.")
    lines = [bold("Цели"), ""]
    buttons = []
    for goal in goals[:LIST_LIMIT]:
        progress = steps_progress(goal)
        label = note_heading(goal) + (f" · {progress}" if progress else "")
        lines.append(f"🎯 {html(label)}")
        buttons.append(
            [Button(short(label), Callback(Action.NOTE, (pack_id(goal["id_"]),)).pack())]
        )
    return Reply("\n".join(lines), buttons)
