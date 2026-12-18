"""
Тренировка из бота: подходы приходят сообщениями и собираются в запись «Спорт» за день

Кнопка «🏋 Зал» присылает нумерованный список упражнений из прошлых тренировок. Номер
выбирает упражнение, дальше числа «вес повторы подходы» записывают подход. Одинаковые
подходы (то же упражнение, вес и повторы) складываются в одну строку с числом подходов.
Можно и одной строкой: «зал жим лёжа 40×10».
"""

import re
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Final, Protocol

from services.telegram.contracts import Reply
from services.telegram.models import TemplateEntry
from services.telegram.text import bold, html

EXERCISES_FIELD: Final = "exercises"
NAME: Final = "name"
SETS: Final = "sets"
REPS: Final = "reps"
WEIGHT: Final = "weight"
# Столько строк упражнений принимает список дневника
MAX_ROWS: Final = 50
NAME_LIMIT: Final = 200
WORKOUT_TITLE: Final = "Тренировка"
# Слова, с которых начинается сообщение о подходе одной строкой
PREFIXES: Final = ("зал",)
# Столько прошлых тренировок просматривается для списка упражнений
HISTORY_LIMIT: Final = 30
# Тренировка в боте забывается после стольких секунд тишины
SESSION_SECONDS: Final = 4 * 60 * 60

_NUMBER: Final = r"\d+(?:[.,]\d+)?"
_TIMES: Final = r"\s*[xх×*]\s*"
_KG: Final = r"\s*(?:кг)?"
# Вес×повторы[×подходы]: «40×10», «40кг x 10 x 3»
_WEIGHT_REPS: Final = re.compile(
    rf"^(?P<weight>{_NUMBER}){_KG}{_TIMES}(?P<reps>\d+)(?:{_TIMES}(?P<sets>\d+))?$", re.IGNORECASE
)
# Вес и подходы×повторы: «40 3×10», «40кг 3x10»
_WEIGHT_SETS: Final = re.compile(
    rf"^(?P<weight>{_NUMBER}){_KG}\s+(?P<sets>\d+){_TIMES}(?P<reps>\d+)$", re.IGNORECASE
)
# Только повторы, без веса: «подтягивания 10»
_REPS_ONLY: Final = re.compile(r"^(?P<reps>\d+)$")
_PATTERNS: Final = (_WEIGHT_REPS, _WEIGHT_SETS, _REPS_ONLY)
# Название — всё до первой цифры
_SPLIT: Final = re.compile(r"^(?P<name>[^\d]+?)\s+(?P<numbers>\d.*)$")
# Одно-три числа через пробел или «х»: номер упражнения или вес, повторы, подходы
_NUMBERS: Final = re.compile(rf"^{_NUMBER}(?:(?:\s+|{_TIMES}){_NUMBER}){{0,2}}$", re.IGNORECASE)
_SEPARATORS: Final = re.compile(rf"\s+|{_TIMES}", re.IGNORECASE)

INPUT_HINT: Final = (
    "Пиши числами: <code>вес повторы подходы</code>, например <code>40 10 3</code>."
    " Без подходов — один подход, без веса — <code>0 10</code>."
)
LIST_HINT: Final = "Выбери упражнение: пришли его номер."
LINE_HINT: Final = (
    "Нового упражнения нет в списке? Напиши одной строкой: <code>зал название 40х10</code>."
)


@dataclass(frozen=True, slots=True)
class WorkoutSet:
    """
    Подход или несколько одинаковых подходов упражнения
    """

    name: str
    reps: int
    sets: int = 1
    weight: float | None = None


@dataclass(frozen=True, slots=True)
class Exercise:
    """
    Упражнение из прошлых тренировок: название, прочие колонки строки и прошлый результат
    """

    name: str
    # Колонки кроме подходов, повторов и веса: группа мышц, как указан вес
    extras: Mapping[str, Any] = field(default_factory=dict)
    last: Mapping[str, Any] | None = None


@dataclass(slots=True)
class Session:
    """
    Тренировка в чате: показанный список и выбранное упражнение
    """

    exercises: Sequence[Exercise]
    current: Exercise | None = None
    touched: float = 0.0


def workout_text(text: str) -> str | None:
    """
    Текст после слова «зал» или None, если сообщение не о тренировке
    """
    head, _, rest = text.strip().partition(" ")
    return rest.strip() if head.casefold() in PREFIXES else None


def parse_set(text: str) -> WorkoutSet | None:
    """
    Разобрать «жим лёжа 40×10» в подход; None — формат не узнан
    """
    split = _SPLIT.match(text.strip())
    if split is None:
        return None
    numbers = split["numbers"].strip()
    for pattern in _PATTERNS:
        if (found := pattern.match(numbers)) is None:
            continue
        values = found.groupdict()
        reps = int(values["reps"])
        sets = int(values.get("sets") or 1)
        if reps <= 0 or sets <= 0:
            return None
        weight = values.get("weight")
        return WorkoutSet(
            name=split["name"].strip()[:NAME_LIMIT],
            reps=reps,
            sets=sets,
            weight=float(weight.replace(",", ".")) if weight else None,
        )
    return None


def parse_numbers(text: str) -> list[float] | None:
    """
    Числа сообщения «40 10 3» или «40х10х3»; None — это не числа
    """
    text = text.strip()
    if not _NUMBERS.match(text):
        return None
    return [float(part.replace(",", ".")) for part in _SEPARATORS.split(text) if part]


def set_from_numbers(exercise: Exercise, numbers: Sequence[float]) -> WorkoutSet | None:
    """
    Вес, повторы и подходы по порядку; ноль веса — упражнение без веса
    """
    weight, reps, *rest = numbers
    sets = rest[0] if rest else 1
    if reps <= 0 or sets <= 0 or reps != int(reps) or sets != int(sets):
        return None
    return WorkoutSet(exercise.name, reps=int(reps), sets=int(sets), weight=weight or None)


def known_exercises(entries: Sequence[Mapping[str, Any]]) -> list[Exercise]:
    """
    Упражнения прошлых тренировок без повторов по группам мышц, внутри — от свежих
    """
    found: dict[str, Exercise] = {}
    for entry in entries:
        for row in entry.get("values", {}).get(EXERCISES_FIELD) or []:
            name = str(row.get(NAME, "")).strip()
            if not name or name.casefold() in found:
                continue
            extras = {key: value for key, value in row.items() if key not in _OWN_COLUMNS}
            found[name.casefold()] = Exercise(name, extras, row)
    # Одна группа мышц подряд: так нужное упражнение легче найти глазами
    return sorted(found.values(), key=lambda item: str(item.extras.get("group") or "￿"))


_OWN_COLUMNS: Final = frozenset({NAME, SETS, REPS, WEIGHT})


def _same(row: Mapping[str, Any], item: WorkoutSet) -> bool:
    """
    Та же строка: упражнение без учёта регистра, вес и повторы
    """
    return (
        str(row.get(NAME, "")).casefold() == item.name.casefold()
        and row.get(REPS) == item.reps
        and row.get(WEIGHT) == item.weight
    )


def add_set(
    rows: Sequence[Mapping[str, Any]],
    item: WorkoutSet,
    extras: Mapping[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """
    Добавить подход: к такой же строке прибавляются подходы, иначе строка встаёт в конец

    extras — колонки новой строки из прошлых тренировок, например группа мышц.
    """
    result = [dict(row) for row in rows]
    for row in result:
        if _same(row, item):
            row[SETS] = int(row.get(SETS) or 0) + item.sets
            return result
    row: dict[str, Any] = {**(extras or {}), NAME: item.name, SETS: item.sets, REPS: item.reps}
    return [*result, row | ({WEIGHT: item.weight} if item.weight is not None else {})]


def _number(value: object) -> str:
    """
    Число без лишнего «.0»: 40.0 → «40», 42.5 → «42.5»
    """
    return f"{value:g}" if isinstance(value, float) else str(value)


def result_text(row: Mapping[str, Any]) -> str:
    """
    Результат строки: «40 кг · 3×10»
    """
    weight = row.get(WEIGHT)
    load = f"{_number(weight)} кг · " if weight else ""
    return f"{load}{_number(row.get(SETS, 1))}×{_number(row.get(REPS, ''))}"


def row_line(row: Mapping[str, Any]) -> str:
    """
    Строка упражнения: «• Жим лёжа — 40 кг · 3×10»
    """
    return f"• {html(str(row.get(NAME, '')))} — {result_text(row)}"


def workout_lines(rows: Sequence[Mapping[str, Any]]) -> str:
    """
    Тренировка за сегодня или «подходов пока нет»
    """
    if not rows:
        return "Сегодня подходов пока нет."
    return bold("Тренировка сегодня") + "\n" + "\n".join(row_line(row) for row in rows)


def summary(rows: Sequence[Mapping[str, Any]], added: WorkoutSet | None = None) -> Reply:
    """
    Ответ с тренировкой за сегодня; added — только что записанный подход
    """
    head = f"✅ {html(added.name)}: записала\n\n" if added else ""
    return Reply(f"{head}{workout_lines(rows)}")


def list_reply(exercises: Sequence[Exercise], rows: Sequence[Mapping[str, Any]]) -> Reply:
    """
    Нумерованный список упражнений с прошлым результатом и тренировка за сегодня
    """
    lines = [
        f"{index}. {html(item.name)}"
        + (f" · {html(str(item.extras['group']))}" if item.extras.get("group") else "")
        + (f" — было {result_text(item.last)}" if item.last else "")
        for index, item in enumerate(exercises, start=1)
    ]
    head = (
        f"🏋 {LIST_HINT}\n\n" + "\n".join(lines) if lines else "🏋 Прошлых тренировок в дневнике нет."
    )
    return Reply(f"{head}\n\n{LINE_HINT}\n\n{workout_lines(rows)}")


class WorkoutDiary(Protocol):
    """
    Дневник глазами тренировки: тип «Спорт» и записи по нему
    """

    async def sport_template(self) -> str | None:
        """
        Id типа записи со списком упражнений или None, если такого типа нет
        """
        ...

    async def template_entries(self, day: date, template_id: str) -> list[TemplateEntry]:
        """
        Записи этого типа за день, сначала новые
        """
        ...

    async def template_history(self, template_id: str, limit: int) -> list[TemplateEntry]:
        """
        Последние записи этого типа за все дни, сначала новые
        """
        ...

    async def add_template_entry(
        self, day: date, title: str, template_id: str, values: Mapping[str, Any]
    ) -> str:
        """
        Новая особая запись за день; вернуть её id
        """
        ...

    async def save_values(self, entry: Mapping[str, Any], values: Mapping[str, Any]) -> None:
        """
        Заменить значения полей записи, сохранив её заголовок и текст
        """
        ...


NO_TEMPLATE: Final = (
    "В дневнике нет типа записи со списком упражнений «Спорт». Создай его во вкладке "
    "«Прогресс» дневника: список «Упражнения» с колонками упражнение, подходы, повторы и вес."
)
FULL: Final = f"В записи уже {MAX_ROWS} упражнений: больше дневник не примет."
UNKNOWN: Final = (
    "Не поняла подход. Одной строкой пиши так: <code>зал жим лёжа 40х10</code>,"
    " <code>зал присед 60 3х8</code> или <code>зал подтягивания 10</code>."
)
NO_EXERCISE: Final = "Сначала выбери упражнение: открой «🏋 Зал» и пришли его номер."
BAD_NUMBERS: Final = "Не поняла числа. " + INPUT_HINT


class WorkoutLog:
    """
    Собирает подходы из сообщений в одну запись «Спорт» за день
    """

    def __init__(self, diary: WorkoutDiary, now: Callable[[], float] = time.monotonic) -> None:
        """
        Запомнить дневник и часы, по которым тренировка забывается после тишины
        """
        self._diary = diary
        self._now = now
        self._sessions: dict[int, Session] = {}

    def active(self, chat_id: int) -> bool:
        """
        Идёт ли в чате тренировка: список показан и тишина не дольше SESSION_SECONDS
        """
        session = self._sessions.get(chat_id)
        if session is None or self._now() - session.touched > SESSION_SECONDS:
            self._sessions.pop(chat_id, None)
            return False
        return True

    async def start(self, chat_id: int, day: date) -> Reply:
        """
        Показать нумерованный список упражнений и начать тренировку в чате
        """
        template_id = await self._diary.sport_template()
        if template_id is None:
            return Reply(NO_TEMPLATE)
        history = await self._diary.template_history(template_id, HISTORY_LIMIT)
        exercises = known_exercises(history)
        self._sessions[chat_id] = Session(exercises, touched=self._now())
        return list_reply(exercises, await self._rows(day, template_id))

    async def numbers(self, chat_id: int, day: date, text: str) -> Reply | None:
        """
        Номер упражнения или «вес повторы подходы»; None — сообщение не про тренировку
        """
        numbers = parse_numbers(text)
        if numbers is None or not self.active(chat_id):
            return None
        session = self._sessions[chat_id]
        session.touched = self._now()
        if len(numbers) == 1:
            return self._choose(session, numbers[0])
        if session.current is None:
            return Reply(NO_EXERCISE)
        item = set_from_numbers(session.current, numbers)
        if item is None:
            return Reply(BAD_NUMBERS)
        return await self._record(day, item, session.current.extras)

    def _choose(self, session: Session, number: float) -> Reply:
        """
        Выбрать упражнение по номеру из показанного списка
        """
        index = int(number) - 1
        if number != int(number) or not 0 <= index < len(session.exercises):
            return Reply(f"Нет упражнения с номером {_number(number)}. {LIST_HINT}")
        session.current = session.exercises[index]
        last = session.current.last
        before = f"\nВ прошлый раз: {result_text(last)}." if last else ""
        return Reply(f"🏋 {bold(html(session.current.name))}{before}\n\n{INPUT_HINT}")

    async def add(self, day: date, text: str) -> Reply:
        """
        Записать подход одной строкой «жим 40×10»
        """
        item = parse_set(text)
        if item is None:
            return Reply(UNKNOWN)
        return await self._record(day, item, {})

    async def _record(self, day: date, item: WorkoutSet, extras: Mapping[str, Any]) -> Reply:
        """
        Дописать подход в последнюю запись «Спорт» за день или создать её
        """
        template_id = await self._diary.sport_template()
        if template_id is None:
            return Reply(NO_TEMPLATE)
        entries = await self._diary.template_entries(day, template_id)
        if not entries:
            rows = add_set([], item, extras)
            await self._diary.add_template_entry(
                day, WORKOUT_TITLE, template_id, {EXERCISES_FIELD: rows}
            )
            return summary(rows, item)
        entry = entries[0]
        values = entry.get("values", {})
        rows = add_set(values.get(EXERCISES_FIELD) or [], item, extras)
        if len(rows) > MAX_ROWS:
            return Reply(FULL)
        await self._diary.save_values(entry, {**values, EXERCISES_FIELD: rows})
        return summary(rows, item)

    async def _rows(self, day: date, template_id: str) -> Sequence[Mapping[str, Any]]:
        """
        Упражнения последней записи «Спорт» за день
        """
        entries = await self._diary.template_entries(day, template_id)
        return (entries[0].get("values", {}).get(EXERCISES_FIELD) or []) if entries else []
