"""
Здоровье и уход в боте: день ухода с отметками приёма, список рецептов и карточка рецепта
"""

from collections.abc import Mapping, Sequence
from datetime import date, time, timedelta
from itertools import batched
from typing import Any, Final

from services.telegram.callbacks import Action, pack_day, pack_id
from services.telegram.contracts import Button, Place, Reply
from services.telegram.text import MESSAGE_LIMIT, bold, fit, html
from services.telegram.views import DONE_MARK, OPEN_MARK, button, day_title

TIME_FORMAT: Final = "%H%M"
PERIOD_TITLES: Final[Mapping[str, str]] = {"morning": "☀️ Утро", "evening": "🌙 Вечер"}
STEP_ARROW: Final = " → "
RECIPES_PER_ROW: Final = 2
RECIPES_BUTTON: Final = "🍳 Рецепты"
PLAN_BUTTON: Final = "📅 В план на сегодня"
NO_DOSES: Final = "Приёмов по расписанию нет"
NO_STEPS: Final = "шагов нет"
NO_RECIPES: Final = "Рецептов пока нет: добавь их в приложении."


def pack_time(value: time) -> str:
    """
    Время приёма без двоеточия: 09:00 → 0900
    """
    return value.strftime(TIME_FORMAT)


def unpack_time(value: str) -> time:
    """
    Время приёма из кнопки
    """
    return time(int(value[:2]), int(value[2:4]))


def dose_time(dose: Mapping[str, Any]) -> time:
    """
    Время приёма из ответа сервиса
    """
    return time.fromisoformat(dose["time"])


def step_text(step: Mapping[str, Any]) -> str:
    """
    Шаг ухода; особое средство дня выделено жирным
    """
    return bold(step["title"]) if step.get("accent") else html(step["title"])


def skin_lines(slots: Sequence[Mapping[str, Any]]) -> list[str]:
    """
    Уход утром и вечером: шаги через стрелку
    """
    lines = [bold("🧴 Уход за кожей")]
    for slot in slots:
        steps = slot.get("steps") or []
        text = STEP_ARROW.join(step_text(step) for step in steps) if steps else NO_STEPS
        lines.append(f"{PERIOD_TITLES.get(slot['period'], slot['period'])}: {text}")
    return lines


def dose_line(dose: Mapping[str, Any]) -> str:
    """
    «✅ 09:00 Омега-3 · 1 капсула»; выпитое зачёркнуто
    """
    mark = DONE_MARK if dose.get("taken") else OPEN_MARK
    what = " · ".join(html(part) for part in (dose["title"], dose.get("dose")) if part)
    what = f"<s>{what}</s>" if dose.get("taken") else what
    return f"{mark} {dose_time(dose).strftime('%H:%M')} {what}"


def dose_lines(doses: Sequence[Mapping[str, Any]]) -> list[str]:
    """
    Приёмы дня по времени и итог
    """
    lines = [bold("💊 Лекарства и витамины")]
    if not doses:
        return [*lines, NO_DOSES]
    taken = sum(1 for dose in doses if dose.get("taken"))
    return [*lines, *(dose_line(dose) for dose in doses), f"Выпито {taken} из {len(doses)}"]


def dose_button(dose: Mapping[str, Any], day: date) -> Button:
    """
    Кнопка отметки приёма; хранит нужное значение, а не «переключить»
    """
    taken = bool(dose.get("taken"))
    at = dose_time(dose)
    return button(
        f"{DONE_MARK if taken else OPEN_MARK} {at.strftime('%H:%M')} {dose['title']}",
        Action.DOSE,
        pack_id(dose["medicine_id"]),
        pack_time(at),
        "0" if taken else "1",
        pack_day(day),
    )


def care_day_reply(care: Mapping[str, Any], day: date) -> Reply:
    """
    День ухода: шаги ухода за кожей, приёмы с кнопками отметки, соседние дни и рецепты
    """
    doses: Sequence[Mapping[str, Any]] = care.get("doses") or []
    lines = [
        f"🌿 {bold(day_title(day))}",
        "",
        *skin_lines(care.get("skin") or []),
        "",
        *dose_lines(doses),
    ]
    buttons: list[list[Button]] = [[dose_button(dose, day)] for dose in doses]
    buttons.append(
        [
            button("◀️", Action.CARE, pack_day(day - timedelta(days=1))),
            button("🔄", Action.CARE, pack_day(day)),
            button("▶️", Action.CARE, pack_day(day + timedelta(days=1))),
        ]
    )
    buttons.append([button(RECIPES_BUTTON, Action.RECIPES)])
    return Reply(fit("\n".join(lines), MESSAGE_LIMIT), buttons)


def recipes_reply(recipes: Sequence[Place]) -> Reply:
    """
    Рецепты кнопками по два в ряд
    """
    if not recipes:
        return Reply(f"{bold(RECIPES_BUTTON)}\n\n{NO_RECIPES}")
    buttons = [
        [button(recipe.title, Action.RECIPE, pack_id(recipe.place_id)) for recipe in row]
        for row in batched(recipes, RECIPES_PER_ROW, strict=False)
    ]
    return Reply(f"{bold(RECIPES_BUTTON)}\n\nВыбери рецепт:", buttons)


def recipe_facts(recipe: Mapping[str, Any]) -> str | None:
    """
    «⏱ 25 мин · 🍽 2 порции» из того, что указано
    """
    facts = []
    if minutes := recipe.get("cook_minutes"):
        facts.append(f"⏱ {minutes} мин")
    if servings := recipe.get("servings"):
        facts.append(f"🍽 порций: {servings}")
    return " · ".join(facts) or None


def ingredient_line(ingredient: Mapping[str, Any]) -> str:
    """
    «• Творог — 400 г»
    """
    amount = ingredient.get("amount")
    return f"• {html(ingredient['name'])}" + (f" — {html(amount)}" if amount else "")


def recipe_reply(recipe: Mapping[str, Any], can_plan: bool) -> Reply:
    """
    Карточка рецепта: продукты, шаги по порядку и кнопка «В план на сегодня»
    """
    lines = [bold(f"🍳 {recipe['title']}")]
    if facts := recipe_facts(recipe):
        lines.append(facts)
    if description := recipe.get("description"):
        lines += ["", html(description)]
    if ingredients := recipe.get("ingredients"):
        lines += ["", bold("Продукты"), *(ingredient_line(item) for item in ingredients)]
    if steps := recipe.get("steps"):
        lines += ["", bold("Как готовить")]
        lines += [f"{number}. {html(step)}" for number, step in enumerate(steps, start=1)]
    row = [button(RECIPES_BUTTON, Action.RECIPES)]
    if can_plan:
        row.insert(0, button(PLAN_BUTTON, Action.RECIPE_PLAN, pack_id(recipe["id_"])))
    return Reply(fit("\n".join(lines), MESSAGE_LIMIT), [row])
