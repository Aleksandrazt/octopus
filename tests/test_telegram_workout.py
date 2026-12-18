"""
Тесты тренировки из бота: разбор подходов и сборка записи «Спорт» за день
"""

from collections.abc import Mapping
from datetime import date
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from services.telegram.bot import BotService
from services.telegram.sections import Sections
from services.telegram.workout import (
    NO_EXERCISE,
    NO_TEMPLATE,
    WorkoutLog,
    WorkoutSet,
    add_set,
    parse_set,
    summary,
    workout_text,
)
from tests.test_telegram import SETTINGS, FakeMessenger, message

DAY = date(2026, 12, 18)
SPORT = "sport-template"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("жим лёжа 40х10", WorkoutSet("жим лёжа", reps=10, weight=40.0)),
        ("жим 42,5кг x 8 x 3", WorkoutSet("жим", reps=8, sets=3, weight=42.5)),
        ("присед 60 3×8", WorkoutSet("присед", reps=8, sets=3, weight=60.0)),
        ("подтягивания 10", WorkoutSet("подтягивания", reps=10)),
        ("планка", None),
        ("жим 40х0", None),
        ("40х10", None),
    ],
)
def test_parse_set(text, expected):
    """
    Узнавать вес × повторы, вес и подходы × повторы и повторы без веса
    """
    assert parse_set(text) == expected


def test_workout_prefix():
    """
    Сообщение о подходе начинается со слова «зал» в любом регистре
    """
    assert workout_text("Зал жим 40х10") == "жим 40х10"
    assert workout_text("зал") == ""
    assert workout_text("зальная лампа") is None


def test_same_sets_are_summed():
    """
    Такой же подход прибавляется к строке, другой вес или упражнение — новая строка
    """
    rows = add_set([], WorkoutSet("Жим", reps=10, weight=40.0))
    rows = add_set(rows, WorkoutSet("жим", reps=10, weight=40.0))
    rows = add_set(rows, WorkoutSet("жим", reps=8, weight=45.0))
    rows = add_set(rows, WorkoutSet("подтягивания", reps=10))
    assert rows == [
        {"name": "Жим", "sets": 2, "reps": 10, "weight": 40.0},
        {"name": "жим", "sets": 1, "reps": 8, "weight": 45.0},
        {"name": "подтягивания", "sets": 1, "reps": 10},
    ]


class FakeDiary:
    """
    Дневник в памяти с типом «Спорт» или без него
    """

    def __init__(self, template: str | None = SPORT) -> None:
        self.template = template
        self.entries: list[dict[str, Any]] = []

    async def sport_template(self) -> str | None:
        return self.template

    async def template_entries(self, day: date, template_id: str) -> list[Mapping[str, Any]]:
        return [
            entry
            for entry in reversed(self.entries)
            if entry["entry_date"] == day and entry["template_id"] == template_id
        ]

    async def template_history(self, template_id: str, limit: int) -> list[Mapping[str, Any]]:
        return [entry for entry in reversed(self.entries) if entry["template_id"] == template_id][
            :limit
        ]

    async def add_template_entry(
        self, day: date, title: str, template_id: str, values: Mapping[str, Any]
    ) -> str:
        entry_id = f"entry-{len(self.entries)}"
        self.entries.append(
            {
                "id_": entry_id,
                "entry_date": day,
                "title": title,
                "text": "после работы",
                "template_id": template_id,
                "values": dict(values),
            }
        )
        return entry_id

    async def save_values(self, entry: Mapping[str, Any], values: Mapping[str, Any]) -> None:
        stored = next(item for item in self.entries if item["id_"] == entry["id_"])
        stored["values"] = dict(values)


PAST = date(2026, 12, 16)
PAST_ROWS = [
    {"name": "Болгарские выпады", "group": "Ноги", "sets": 2.0, "reps": 10.0, "weight": 1.0},
    {"name": "Мертвый жук", "group": "Пресс", "sets": 4.0, "reps": 15.0},
]


async def diary_with_history() -> FakeDiary:
    """
    Дневник с прошлой тренировкой
    """
    diary = FakeDiary()
    await diary.add_template_entry(PAST, "Тренировка", SPORT, {"exercises": PAST_ROWS})
    return diary


@pytest.mark.anyio
async def test_numbered_list_then_numbers_build_todays_entry():
    """
    Список из прошлых тренировок, номер выбирает упражнение, числа пишут подходы
    """
    diary = await diary_with_history()
    log = WorkoutLog(diary, now=lambda: 0.0)

    listed = await log.start(1, DAY)
    assert "1. Болгарские выпады · Ноги — было 1 кг · 2×10" in listed.text
    assert "2. Мертвый жук · Пресс — было 4×15" in listed.text
    assert (await log.numbers(1, DAY, "40 10")).text == NO_EXERCISE
    assert "В прошлый раз: 1 кг · 2×10" in (await log.numbers(1, DAY, "1")).text
    await log.numbers(1, DAY, "2 10 3")
    await log.numbers(1, DAY, "2х10")
    await log.numbers(1, DAY, "2")
    reply = await log.numbers(1, DAY, "0 15")

    today = [entry for entry in diary.entries if entry["entry_date"] == DAY]
    assert len(today) == 1 and today[0]["text"] == "после работы"
    assert today[0]["values"]["exercises"] == [
        {"name": "Болгарские выпады", "group": "Ноги", "sets": 4, "reps": 10, "weight": 2.0},
        {"name": "Мертвый жук", "group": "Пресс", "sets": 1, "reps": 15},
    ]
    assert "Мертвый жук — 1×15" in reply.text
    assert "Нет упражнения с номером 9" in (await log.numbers(1, DAY, "9")).text
    assert "Не поняла числа" in (await log.numbers(1, DAY, "2 0")).text
    assert await log.numbers(1, DAY, "купить хлеб") is None
    assert await log.numbers(2, DAY, "1") is None


@pytest.mark.anyio
async def test_session_expires_after_silence():
    """
    После долгой тишины числа снова уходят в обычную запись, а не в тренировку
    """
    clock = [0.0]
    log = WorkoutLog(await diary_with_history(), now=lambda: clock[0])
    await log.start(1, DAY)
    assert log.active(1)
    clock[0] = 5 * 60 * 60
    assert not log.active(1)
    assert await log.numbers(1, DAY, "1") is None


@pytest.mark.anyio
async def test_one_line_set_and_missing_template():
    """
    «зал жим 40х10» пишет подход сразу; без типа «Спорт» бот объясняет, что создать
    """
    diary = FakeDiary()
    log = WorkoutLog(diary)
    assert "жим — 40 кг · 1×10" in (await log.add(DAY, "жим 40х10")).text
    assert "Не поняла" in (await log.add(DAY, "планка")).text
    assert (await WorkoutLog(FakeDiary(None)).start(1, DAY)).text == NO_TEMPLATE
    assert "Прошлых тренировок в дневнике нет" in (await WorkoutLog(FakeDiary()).start(1, DAY)).text


@pytest.mark.anyio
async def test_bot_runs_workout_from_menu_button():
    """
    «🏋 Зал» присылает список, номер и числа уходят в тренировку, а не во «Входящие»
    """
    diary = await diary_with_history()
    messenger = FakeMessenger()
    service = BotService(
        messenger, Sections(workout=diary), ZoneInfo("Europe/Moscow"), clock=lambda zone: DAY
    )

    for text in ("🏋 Зал", "2", "0 15 2", "зал жим 40х10"):
        await service.handle(SETTINGS, message(text))

    assert "1. Болгарские выпады" in messenger.sent[0][1].text
    today = [entry for entry in diary.entries if entry["entry_date"] == DAY]
    assert today[0]["values"]["exercises"] == [
        {"name": "Мертвый жук", "group": "Пресс", "sets": 2, "reps": 15},
        {"name": "жим", "sets": 1, "reps": 10, "weight": 40.0},
    ]


def test_numbers_from_diary_are_shown_without_fraction():
    """
    Дневник отдаёт числа дробными: 3.0 подхода показываются как «3»
    """
    rows = [{"name": "жим", "sets": 3.0, "reps": 10.0, "weight": 42.5}]
    assert "жим — 42.5 кг · 3×10" in summary(rows).text
    merged = add_set(rows, WorkoutSet("жим", reps=10, weight=42.5))
    assert merged[0]["sets"] == 4
