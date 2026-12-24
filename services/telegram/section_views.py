"""
Экраны разделов в боте: списки покупок, дневника и планов, кнопки «Добавить» и подсказки
"""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from itertools import batched
from typing import Any, Final

from services.telegram.callbacks import Action, Callback, pack_place
from services.telegram.capture import Destination
from services.telegram.contracts import Button, Place, Reply
from services.telegram.text import bold, html, short

ADD_PER_ROW: Final = 3
LIST_LIMIT: Final = 10
ENTRY_PREVIEW: Final = 80
CANCEL_BUTTON: Final = "✖️ Отмена"
BACK_TO_PLANS: Final = "↩️ Все планы"
PRIORITY_MARKS: Final[Mapping[str, str]] = {"high": "🔥 ", "medium": "", "low": "· "}


def ask_button(label: str, target: str, *args: str) -> Button:
    """
    Кнопка «Добавить»: следующее сообщение уйдёт в цель target
    """
    return Button(short(label), Callback(Action.ASK, (target, *args)).pack())


def ask_rows(buttons: Sequence[Button]) -> list[list[Button]]:
    """
    Кнопки «Добавить» рядами по три
    """
    return [list(row) for row in batched(buttons, ADD_PER_ROW, strict=False)]


def with_rows(reply: Reply, rows: Sequence[Sequence[Button]]) -> Reply:
    """
    То же сообщение с дополнительными рядами кнопок внизу
    """
    return replace(reply, buttons=[*reply.buttons, *rows]) if rows else reply


def prompt_reply(text: str) -> Reply:
    """
    Просьба прислать текст или фото с кнопкой отмены
    """
    return Reply(f"✍️ {text}", [[Button(CANCEL_BUTTON, Callback(Action.CANCEL).pack())]])


def purchases_reply(items: Sequence[Mapping[str, Any]]) -> Reply:
    """
    Планируемые покупки: высокий приоритет отмечен, цена — если указана
    """
    lines = [bold("🛒 Покупки")]
    if not items:
        return Reply("\n".join([*lines, "", "Планируемых покупок нет."]))
    lines.append("")
    for item in items[:LIST_LIMIT]:
        mark = PRIORITY_MARKS.get(item.get("priority", ""), "")
        price = (
            f" · {item['price']} {item.get('currency') or ''}".rstrip() if item.get("price") else ""
        )
        lines.append(f"{mark}{html(item['title'])}{html(price)}")
    return Reply("\n".join(lines))


def diary_reply(entries: Sequence[Mapping[str, Any]]) -> Reply:
    """
    Последние записи дневника: дата и начало текста
    """
    lines = [bold("📔 Дневник")]
    if not entries:
        return Reply("\n".join([*lines, "", "Записей пока нет."]))
    lines.append("")
    for entry in entries[:LIST_LIMIT]:
        text = entry.get("title") or entry.get("text") or "📷 фото"
        day = str(entry.get("entry_date", ""))
        when = f"{day[8:10]}.{day[5:7]}" if len(day) >= 10 else day
        lines.append(f"<b>{html(when)}</b> {html(short(str(text).splitlines()[0], ENTRY_PREVIEW))}")
    return Reply("\n".join(lines))


def plan_button(place: Place) -> Button:
    """
    Кнопка места: добавляет пункт в его план, а проект со своими частями — открывает
    """
    packed = pack_place(place.place_id)
    if place.nested:
        return Button(short(place.title), Callback(Action.PROJECT, (packed,)).pack())
    return ask_button(f"➕ {place.title}", Destination.ROADMAP.value, packed)


def plans_reply(places: Sequence[Place]) -> Reply:
    """
    Проекты и сервисы командного центра; кнопка у каждого ведёт к его плану
    """
    if not places:
        return Reply(f"{bold('🧭 Планы развития')}\n\nСервисов пока нет.")
    lines = [bold("🧭 Планы развития"), "", *(f"• {html(place.title)}" for place in places)]
    lines += [
        "",
        "Кнопка с «➕» добавит пункт в план, кнопка проекта без «➕» покажет его части.",
        "Баг запиши сообщением «Баг …»: бот спросит, к чему он относится.",
    ]
    return Reply("\n".join(lines), ask_rows([plan_button(place) for place in places]))


def project_reply(title: str, parts: Sequence[Place]) -> Reply:
    """
    Части проекта с кнопками добавления пункта и возврат ко всем планам
    """
    lines = [bold(title), "", *(f"• {html(part.title)}" for part in parts)]
    lines += ["", "Кнопка с частью добавит пункт в её план."]
    back = Button(BACK_TO_PLANS, Callback(Action.PLANS).pack())
    return Reply("\n".join(lines), [*ask_rows([plan_button(part) for part in parts]), [back]])
