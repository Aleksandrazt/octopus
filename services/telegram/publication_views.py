"""
Публикации в боте: список заготовок и публикаций в работе, карточка публикации с кнопками
«➕ Картинка», «➕ Цитата» и «➕ Заметка»
"""

from collections.abc import Mapping, Sequence
from typing import Any, Final

from services.common.post_html import html_to_text
from services.telegram.callbacks import Action, Callback, pack_id
from services.telegram.capture import Destination
from services.telegram.contracts import Button, Reply
from services.telegram.pending import Target
from services.telegram.section_views import ask_button
from services.telegram.text import bold, html, short

SECTION_TITLE: Final = "✍️ Публикации"
UNTITLED: Final = "Без названия"
STATUS_LABELS: Final[Mapping[str, str]] = {
    "draft": "заготовка",
    "in_progress": "в работе",
    "published": "выложено",
}
TEXT_PREVIEW: Final = 400
QUOTE_PREVIEW: Final = 200
QUOTES_SHOWN: Final = 3
# Строка цитаты, с которой начинается источник: «— Толстой»
SOURCE_MARKS: Final = ("—", "–", "-")


def publication_title(publication: Mapping[str, Any]) -> str:
    """
    Заголовок публикации или первая строка её текста
    """
    if publication.get("title"):
        return str(publication["title"])
    lines = (line.strip() for line in html_to_text(publication.get("text") or "").splitlines())
    return next((line for line in lines if line), UNTITLED)


def open_button(publication: Mapping[str, Any]) -> Button:
    """
    Кнопка карточки публикации
    """
    callback = Callback(Action.POST, (pack_id(str(publication["id_"])),))
    return Button(short(f"✍️ {publication_title(publication)}"), callback.pack())


def publications_reply(items: Sequence[Mapping[str, Any]], can_create: bool) -> Reply:
    """
    Заготовки и публикации в работе кнопками; «➕ Публикация» — если бот умеет создавать
    """
    rows = [[open_button(item)] for item in items]
    if can_create:
        rows.append([ask_button("➕ Публикация", Destination.POST.value)])
    if not items:
        empty = "Заготовок и публикаций в работе нет."
        return Reply(f"{bold(SECTION_TITLE)}\n\n{empty}", rows)
    hint = "Открой публикацию, чтобы добавить к ней картинку, цитату или заметку."
    return Reply(f"{bold(SECTION_TITLE)}\n\n{hint}", rows)


def quote_line(quote: Mapping[str, Any]) -> str:
    """
    Цитата в карточке: начало текста и источник
    """
    text = f"«{html(short(str(quote.get('text', '')), QUOTE_PREVIEW))}»"
    return f"💬 {text} — {html(quote['source'])}" if quote.get("source") else f"💬 {text}"


def publication_reply(publication: Mapping[str, Any]) -> Reply:
    """
    Карточка публикации: стадия, число картинок, цитат и пунктов плана, начало текста и
    последние цитаты
    """
    status = publication.get("status", "")
    illustrations = publication.get("illustrations") or []
    quotes = publication.get("quotes") or []
    plan = publication.get("plan") or []
    lines = [
        bold(f"✍️ {publication_title(publication)}"),
        html(STATUS_LABELS.get(status, status)),
        f"🖼 картинок: {len(illustrations)} · 💬 цитат: {len(quotes)} · 📝 в плане: {len(plan)}",
    ]
    text = html_to_text(publication.get("text") or "")
    if text:
        lines += ["", html(short(text, TEXT_PREVIEW))]
    if quotes:
        lines += ["", *(quote_line(quote) for quote in quotes[-QUOTES_SHOWN:])]
    packed = pack_id(str(publication["id_"]))
    buttons = [
        [
            ask_button("➕ Картинка", Target.ILLUSTRATION.value, packed),
            ask_button("➕ Цитата", Target.POST_QUOTE.value, packed),
        ],
        [ask_button("➕ Заметка", Target.POST_NOTE.value, packed)],
        [Button(SECTION_TITLE, Callback(Action.POSTS).pack())],
    ]
    return Reply("\n".join(lines), buttons)


def split_quote(text: str) -> tuple[str, str | None]:
    """
    Текст цитаты и источник из последней строки, начатой тире: «…\\n— Толстой»
    """
    *body, last = text.strip().splitlines() or [""]
    source = last.strip().lstrip("".join(SOURCE_MARKS)).strip()
    if body and last.strip().startswith(SOURCE_MARKS) and source:
        return "\n".join(body).strip(), source
    return text.strip(), None
