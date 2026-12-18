"""
Личный музей в боте: разбор подписи на поля работы, карточка работы и выбор зала
"""

from collections.abc import Mapping, Sequence
from itertools import batched
from typing import Any, Final

from services.telegram.callbacks import Action, Callback, pack_id
from services.telegram.capture import TITLE_END, Destination
from services.telegram.contracts import Button, Place, Reply
from services.telegram.notes_views import HASHTAG, hashtags
from services.telegram.section_views import ask_button
from services.telegram.text import bold, html, short

# Поля работы ограничены так же, как в сервисе Museum
TITLE_LIMIT: Final = 300
AUTHOR_LIMIT: Final = 200
PLACE_LIMIT: Final = 300
NOTES_PREVIEW: Final = 300
# Подпись разбирается так: «Название, автор, где увидела, заметка»
FIELD_COUNT: Final = 4
UNTITLED: Final = "Без названия"
KIND_LABELS: Final[Mapping[str, str]] = {
    "painting": "Картина",
    "photo": "Фотография",
    "drawing": "Рисунок",
    "sculpture": "Скульптура",
    "other": "Другое",
}
HALLS_PER_ROW: Final = 2
HUNG_MARK: Final = "✓ "
ANOTHER_BUTTON: Final = "🔀 Другая работа"
HALLS_BUTTON: Final = "🏛 В зал"
ADD_BUTTON: Final = "➕ 🖼 Работа"
OPEN_BUTTON: Final = "🖼 Открыть работу"
EMPTY_MUSEUM: Final = (
    f"{bold('🖼 Личный музей')}\n\nРабот с изображениями пока нет. Нажми «➕ Работа» и пришли"
    " фото с подписью «Название, автор, где увидела»."
)
NO_HALLS: Final = "Залов пока нет: создай зал в приложении, и работу можно будет повесить."
FORMAT_HINT: Final = "«Название, автор, где увидела, заметка»; #слова станут тегами"


def artwork_fields(text: str) -> dict[str, Any]:
    """
    Поля новой работы из текста: название, автор, где увидела и заметка через запятую

    #слова становятся тегами и убираются из названия, автора и места.
    """
    parts = [part.strip() for part in TITLE_END.split(text.strip(), FIELD_COUNT - 1)]
    title, author, place, notes = [*parts, "", "", ""][:FIELD_COUNT]
    fields: dict[str, Any] = {
        "title": short(without_tags(title), TITLE_LIMIT) or UNTITLED,
        "notes": notes,
        "tags": hashtags(text),
    }
    author, place = without_tags(author), without_tags(place)
    fields |= {"author": short(author, AUTHOR_LIMIT)} if author else {}
    fields |= {"seen_at": short(place, PLACE_LIMIT)} if place else {}
    return fields


def without_tags(text: str) -> str:
    """
    Текст без #слов
    """
    return " ".join(HASHTAG.sub("", text).split())


def artwork_caption(work: Mapping[str, Any]) -> str:
    """
    Подпись работы: название, автор и время, место, теги и начало заметки
    """
    made = " · ".join(str(part) for part in (work.get("author"), work.get("era")) if part)
    seen = " · ".join(
        part for part in (work.get("seen_at"), day_label(work.get("seen_on"))) if part
    )
    tags = " ".join(f"#{tag}" for tag in work.get("tags") or ())
    lines = [
        bold(work["title"]),
        html(made),
        html(KIND_LABELS.get(str(work.get("kind")), "")),
        f"📍 {html(seen)}" if seen else "",
        html(tags),
        html(short(str(work.get("notes") or ""), NOTES_PREVIEW)),
    ]
    return "\n".join(line for line in lines if line)


def day_label(value: object) -> str:
    """
    Дата «ДД.ММ.ГГГГ» из ISO-даты или пусто
    """
    text = str(value or "")
    return f"{text[8:10]}.{text[5:7]}.{text[:4]}" if len(text) >= 10 else text


def artwork_buttons(work: Mapping[str, Any], add: bool) -> list[list[Button]]:
    """
    Кнопки под работой: другая работа, повесить в зал и, если можно, добавить новую
    """
    packed = pack_id(str(work["id_"]))
    rows = [
        [
            Button(ANOTHER_BUTTON, Callback(Action.ARTWORK_RANDOM, (packed,)).pack()),
            Button(HALLS_BUTTON, Callback(Action.ARTWORK_HALLS, (packed,)).pack()),
        ]
    ]
    return [*rows, [ask_button(ADD_BUTTON, Destination.ARTWORK.value)]] if add else rows


def empty_reply(add: bool) -> Reply:
    """
    Музей без работ с изображениями и кнопка добавления
    """
    buttons = [[ask_button(ADD_BUTTON, Destination.ARTWORK.value)]] if add else []
    return Reply(EMPTY_MUSEUM, buttons)


def halls_reply(work: Mapping[str, Any], halls: Sequence[Place]) -> Reply:
    """
    Залы кнопками; залы, где работа уже висит, отмечены галочкой
    """
    title = bold(short(work["title"], TITLE_LIMIT))
    if not halls:
        return Reply(f"🏛 {title}\n\n{html(NO_HALLS)}")
    packed = pack_id(str(work["id_"]))
    hung = {str(hall_id) for hall_id in work.get("hall_ids") or ()}
    buttons = [
        Button(
            short(f"{HUNG_MARK if hall.place_id in hung else ''}{hall.title}"),
            Callback(Action.ARTWORK_HANG, (packed, pack_id(hall.place_id))).pack(),
        )
        for hall in halls
    ]
    rows = [list(row) for row in batched(buttons, HALLS_PER_ROW, strict=False)]
    return Reply(f"🏛 В какой зал повесить {title}?", rows)


def hung_reply(work: Mapping[str, Any], hall: str) -> Reply:
    """
    Работа повешена в зал, с кнопкой открыть её
    """
    packed = pack_id(str(work["id_"]))
    text = f"🏛 {bold(work['title'])} — в зале «{html(hall)}»"
    return Reply(text, [[Button(OPEN_BUTTON, Callback(Action.ARTWORK, (packed,)).pack())]])


def text_card(work: Mapping[str, Any], add: bool) -> Reply:
    """
    Карточка работы без изображения
    """
    return Reply(f"🖼 {artwork_caption(work)}", artwork_buttons(work, add))


def title_prompt() -> str:
    """
    Просьба назвать работу для фото без подписи
    """
    return f"Как называется работа? Напиши {FORMAT_HINT}."
