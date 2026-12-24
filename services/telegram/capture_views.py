"""
Сообщения быстрой записи: выбор раздела, выбор места внутри раздела и итог с «Не туда»
"""

from collections.abc import Mapping, Sequence
from itertools import batched
from typing import Final

from services.telegram.callbacks import Action, Callback, pack_id, pack_place
from services.telegram.capture import Destination
from services.telegram.contracts import Button, DestinationHandler, Place, Reply, Saved
from services.telegram.text import bold, html, short

BUTTONS_PER_ROW: Final = 3
PREVIEW_LIMIT: Final = 300
CHOOSE_QUESTION: Final = "Куда положить?"
KEEP_BUTTON: Final = "📝 Оставить заметкой"
BACK_BUTTON: Final = "↩️ Назад"
UNDO_BUTTON: Final = "↩️ Не туда"
OPEN_BUTTON: Final = "Открыть"
NO_PLACES: Final = (
    "выбрать пока не из чего: в разделе нет мест. Запись осталась во «Входящих» — добавь"
    " место в приложении или выбери другой раздел."
)


def preview(text: str) -> str:
    """
    Начало записанного текста для сообщения
    """
    return html(short(text.strip(), PREVIEW_LIMIT))


def choose_reply(
    note_id: str, text: str, handlers: Mapping[Destination, DestinationHandler], intro: str
) -> Reply:
    """
    Запись во «Входящих» и кнопки разделов; «Оставить заметкой» открывает её карточку
    """
    packed = pack_id(note_id)
    choices = [
        Button(handler.label, Callback(Action.MOVE, (packed, key.value)).pack())
        for key, handler in handlers.items()
    ]
    rows = [list(row) for row in batched(choices, BUTTONS_PER_ROW, strict=False)]
    rows.append([Button(KEEP_BUTTON, Callback(Action.NOTE, (packed,)).pack())])
    question = f"\n\n{CHOOSE_QUESTION}" if handlers else ""
    return Reply(f"{intro}\n\n{preview(text)}{question}", rows)


def places_reply(
    note_id: str,
    text: str,
    key: Destination,
    handler: DestinationHandler,
    places: Sequence[Place],
    *,
    inner: bool = False,
) -> Reply:
    """
    Места внутри раздела кнопками и возврат к выбору раздела

    inner — показаны места внутри другого места: возврат ведёт к списку мест раздела.
    """
    packed = pack_id(note_id)
    rows = [[Button(short(place.title), place_data(packed, place, key))] for place in places]
    back = Callback(Action.MOVE, (packed, key.value)) if inner else Callback(Action.SORT, (packed,))
    rows.append([Button(BACK_BUTTON, back.pack())])
    question = "куда именно?" if places else html(NO_PLACES)
    return Reply(f"{html(handler.label)}: {question}\n\n{preview(text)}", rows)


def place_data(packed_note: str, place: Place, key: Destination) -> str:
    """
    Данные кнопки места: запись «Входящих», место и раздел; место с местами внутри их открывает
    """
    action = Action.PLACES if place.nested else Action.PLACE
    return Callback(action, (packed_note, pack_place(place.place_id), key.value)).pack()


def saved_reply(key: Destination, handler: DestinationHandler, saved: Saved) -> Reply:
    """
    Что и куда положено, с кнопкой «Не туда» и, если раздел умеет, «Открыть»
    """
    packed = pack_id(saved.record_id)
    undo = Callback(Action.UNDO, (key.value, packed, *saved.context)).pack()
    row = [Button(UNDO_BUTTON, undo)]
    if handler.open_action is not None:
        row.append(Button(OPEN_BUTTON, Callback(handler.open_action, (packed,)).pack()))
    return Reply(f"✅ Добавлено {html(handler.target)}:\n{bold(saved.title)}", [row])
