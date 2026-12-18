"""
Проверки раздела «Здоровье и уход»: правило расписания приёма, схемы, расписание ухода
за кожей, средства, лекарства с отметками о приёме и рецепты
"""

from dataclasses import dataclass, field
from datetime import date, time
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from services.care.dosing import due_on, due_times
from services.care.main import app
from services.care.schema.medicine import CreateMedicine, MarkIntake, UpdateMedicine
from services.care.schema.recipe import CreateRecipe
from services.common.db.config import database_url
from tests.postgres import migrate_service

CARE = "/care"
MEDICINES = f"{CARE}/medicines"
RECIPES = f"{CARE}/recipes"
PRODUCTS = f"{CARE}/skin/products"
# 18 декабря 2026 года — пятница
FRIDAY = date(2026, 12, 18)
SATURDAY = date(2026, 12, 19)


@dataclass
class Plan:
    """
    Расписание приёма для проверки правила без базы
    """

    times: list[time] = field(default_factory=lambda: [time(21), time(9)])
    weekdays: list[int] = field(default_factory=list)
    starts_on: date | None = None
    ends_on: date | None = None
    active: bool = True


@pytest.mark.parametrize(
    ("plan", "due"),
    [
        (Plan(), True),
        (Plan(active=False), False),
        (Plan(weekdays=[5]), True),
        (Plan(weekdays=[1, 3]), False),
        (Plan(starts_on=SATURDAY), False),
        (Plan(starts_on=FRIDAY, ends_on=FRIDAY), True),
        (Plan(ends_on=date(2026, 12, 17)), False),
    ],
)
def test_due_on_checks_course_weekdays_and_activity(plan, due):
    """
    Приём положен, только если лекарство принимается, курс идёт и день недели подходит
    """
    assert due_on(plan, FRIDAY) is due


def test_due_times_sorted_and_empty_when_not_due():
    """
    Время приёмов дня идёт по возрастанию, а в день без приёма список пуст
    """
    assert due_times(Plan(), FRIDAY) == [time(9), time(21)]
    assert due_times(Plan(weekdays=[1]), FRIDAY) == []


def test_medicine_times_rounded_to_minutes_without_repeats():
    """
    Время приёма хранится с точностью до минуты, без повторов и по порядку
    """
    record = CreateMedicine(title=" Витамин D ", times=["21:00:30", "09:00", "21:00"])
    assert record.title == "Витамин D"
    assert record.times == [time(9), time(21)]
    assert MarkIntake(day=FRIDAY, time="09:00:45").time == time(9)


@pytest.mark.parametrize(
    "payload",
    [
        {"title": " "},
        {"title": "x", "weekdays": [8]},
        {"title": "x", "kind": "candy"},
        {"title": "x", "starts_on": "2026-12-10", "ends_on": "2026-12-01"},
    ],
)
def test_medicine_rejects_invalid_values(payload):
    """
    Отклонить пустое название, неверный день недели, неизвестный вид и курс задом наперёд
    """
    with pytest.raises(ValidationError):
        CreateMedicine(**payload)


def test_patch_rejects_null_title():
    """
    Название лекарства нельзя стереть, а дозировку можно
    """
    with pytest.raises(ValidationError):
        UpdateMedicine(title=None)
    assert UpdateMedicine(dose=None).model_fields_set == {"dose"}


def test_recipe_rejects_blank_step_and_ingredient():
    """
    Пустой шаг и продукт без названия не сохраняются
    """
    with pytest.raises(ValidationError):
        CreateRecipe(title="Сырники", steps=[" "])
    with pytest.raises(ValidationError):
        CreateRecipe(title="Сырники", ingredients=[{"name": "", "amount": "1"}])


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Care в тестовой базе
    """
    migrate_service("care", "care")


@pytest.fixture
def empty_care(migrated_postgres):
    """
    Очистить раздел: расписание, средства, лекарства и рецепты
    """
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "TRUNCATE care.intakes, care.medicines, care.skin_steps,"
                    " care.skin_products, care.recipes"
                )
            )
    finally:
        engine.dispose()


@pytest.fixture
async def client(empty_care):
    """
    Запустить приложение Care с реальной базой
    """
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


async def create(client: httpx.AsyncClient, path: str, **payload) -> str:
    """
    Создать запись и вернуть её UUID
    """
    response = await client.post(path, json=payload)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def care_day(client: httpx.AsyncClient, day: date) -> dict:
    """
    Прочитать день ухода
    """
    response = await client.get(f"{CARE}/days/{day.isoformat()}")
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.anyio
async def test_schedule_has_all_week_slots_and_replaces_one(client):
    """
    Неделя — это 14 уходов; замена одного ухода не трогает соседние и повторяется без ошибок
    """
    steps = {"steps": [{"title": "Bioderma"}, {"title": "ретинол KatieMur", "accent": True}]}
    for _ in range(2):
        response = await client.put(f"{CARE}/skin/schedule/5/evening", json=steps)
        assert response.status_code == 200, response.text
    await client.put(f"{CARE}/skin/schedule/5/morning", json={"steps": [{"title": "SPF"}]})

    schedule = (await client.get(f"{CARE}/skin/schedule")).json()["slots"]
    assert [(slot["weekday"], slot["period"]) for slot in schedule[:2]] == [
        (1, "morning"),
        (1, "evening"),
    ]
    assert len(schedule) == 14
    friday = {slot["period"]: slot["steps"] for slot in schedule if slot["weekday"] == 5}
    assert [(step["title"], step["accent"]) for step in friday["evening"]] == [
        ("Bioderma", False),
        ("ретинол KatieMur", True),
    ]
    assert [step["title"] for step in friday["morning"]] == ["SPF"]

    day = await care_day(client, FRIDAY)
    assert [slot["period"] for slot in day["skin"]] == ["morning", "evening"]
    assert [step["title"] for step in day["skin"][1]["steps"]] == ["Bioderma", "ретинол KatieMur"]


@pytest.mark.anyio
async def test_schedule_rejects_wrong_weekday_and_blank_step(client):
    """
    Дня недели 8 нет, а пустой шаг не сохраняется
    """
    assert (
        await client.put(f"{CARE}/skin/schedule/8/morning", json={"steps": []})
    ).status_code == 422
    blank = {"steps": [{"title": "  "}]}
    assert (await client.put(f"{CARE}/skin/schedule/1/morning", json=blank)).status_code == 422


@pytest.mark.anyio
async def test_day_lists_due_doses_and_marks_intake(client):
    """
    День показывает положенные приёмы по времени, отметка идемпотентна и снимается
    """
    omega = await create(
        client, MEDICINES, title="Омега-3", times=["21:00", "09:00"], dose="1 капсула"
    )
    await create(client, MEDICINES, title="Магний", times=["21:00"], weekdays=[1])
    await create(client, MEDICINES, title="Железо", times=["13:00"], active=False)

    doses = (await care_day(client, FRIDAY))["doses"]
    assert [(dose["title"], dose["time"], dose["taken"]) for dose in doses] == [
        ("Омега-3", "09:00:00", False),
        ("Омега-3", "21:00:00", False),
    ]

    mark = {"day": FRIDAY.isoformat(), "time": "09:00", "taken": True}
    first = await client.put(f"{MEDICINES}/{omega}/intakes", json=mark)
    again = await client.put(f"{MEDICINES}/{omega}/intakes", json=mark)
    assert first.status_code == again.status_code == 200, first.text
    assert first.json()["taken_at"] == again.json()["taken_at"]

    doses = (await care_day(client, FRIDAY))["doses"]
    assert [dose["taken"] for dose in doses] == [True, False]
    assert not any(dose["taken"] for dose in (await care_day(client, SATURDAY))["doses"])

    undo = await client.put(f"{MEDICINES}/{omega}/intakes", json=mark | {"taken": False})
    assert undo.json()["taken"] is False
    assert not any(dose["taken"] for dose in (await care_day(client, FRIDAY))["doses"])


@pytest.mark.anyio
async def test_mark_rejects_unscheduled_dose_and_missing_medicine(client):
    """
    Отметка вне расписания отклоняется, а у несуществующего лекарства — не найдена
    """
    magnesium = await create(client, MEDICINES, title="Магний", times=["21:00"], weekdays=[1])
    mark = {"day": FRIDAY.isoformat(), "time": "21:00"}
    assert (await client.put(f"{MEDICINES}/{magnesium}/intakes", json=mark)).status_code == 422
    assert (await client.put(f"{MEDICINES}/{uuid4()}/intakes", json=mark)).status_code == 404


@pytest.mark.anyio
async def test_unmark_works_after_schedule_change(client):
    """
    Отметку снимают и после того, как время приёма убрали из расписания
    """
    omega = await create(client, MEDICINES, title="Омега-3", times=["09:00"])
    mark = {"day": FRIDAY.isoformat(), "time": "09:00"}
    await client.put(f"{MEDICINES}/{omega}/intakes", json=mark)
    await client.patch(f"{MEDICINES}/{omega}", json={"times": ["10:00"]})

    undo = await client.put(f"{MEDICINES}/{omega}/intakes", json=mark | {"taken": False})
    assert undo.status_code == 200, undo.text
    assert undo.json()["taken"] is False
    marked_again = await client.put(f"{MEDICINES}/{omega}/intakes", json=mark)
    assert marked_again.status_code == 422


@pytest.mark.anyio
async def test_deleting_medicine_removes_its_intakes(client):
    """
    Удалённое лекарство исчезает из дня вместе с отметками
    """
    omega = await create(client, MEDICINES, title="Омега-3", times=["09:00"])
    mark = {"day": FRIDAY.isoformat(), "time": "09:00"}
    await client.put(f"{MEDICINES}/{omega}/intakes", json=mark)
    deleted = await client.post(f"{MEDICINES}/bulk-delete", json=[omega])
    assert deleted.json() == {"deleted": 1}
    assert (await care_day(client, FRIDAY))["doses"] == []


@pytest.mark.anyio
async def test_medicine_patch_and_list_filters(client):
    """
    Изменение сохраняет непереданные поля, список фильтруется по виду и приёму
    """
    vitamin = await create(client, MEDICINES, title="Витамин D", times=["09:00"])
    await create(client, MEDICINES, title="Ибупрофен", kind="medicine", active=False)
    response = await client.patch(f"{MEDICINES}/{vitamin}", json={"dose": "2000 МЕ"})
    assert response.status_code == 200
    read = (await client.get(f"{MEDICINES}/{vitamin}")).json()
    assert (read["dose"], read["times"]) == ("2000 МЕ", ["09:00:00"])

    listed = await client.get(MEDICINES, params={"kind": "medicine", "sort_by": "title"})
    assert [item["title"] for item in listed.json()["items"]] == ["Ибупрофен"]
    active = await client.get(MEDICINES, params={"active": "true"})
    assert [item["title"] for item in active.json()["items"]] == ["Витамин D"]
    assert (await client.patch(f"{MEDICINES}/{uuid4()}", json={"dose": "1"})).status_code == 404


@pytest.mark.anyio
async def test_recipe_keeps_ingredients_and_steps_in_order(client):
    """
    Рецепт хранит продукты и шаги по порядку, ищется по продукту и меняет списки целиком
    """
    recipe = await create(
        client,
        RECIPES,
        title="Сырники",
        servings=2,
        cook_minutes=25,
        ingredients=[{"name": "Творог", "amount": "400 г"}, {"name": "Яйцо", "amount": "1 шт."}],
        steps=["Смешать творог с яйцом", "Сформировать сырники", "Обжарить с двух сторон"],
    )
    await create(client, RECIPES, title="Овсянка", ingredients=[{"name": "Овсяные хлопья"}])

    read = (await client.get(f"{RECIPES}/{recipe}")).json()
    assert [item["name"] for item in read["ingredients"]] == ["Творог", "Яйцо"]
    assert read["steps"][0] == "Смешать творог с яйцом"

    found = await client.get(RECIPES, params={"search": "творог"})
    assert [item["title"] for item in found.json()["items"]] == ["Сырники"]

    await client.patch(f"{RECIPES}/{recipe}", json={"steps": ["Всё смешать и запечь"]})
    read = (await client.get(f"{RECIPES}/{recipe}")).json()
    assert (read["steps"], len(read["ingredients"])) == (["Всё смешать и запечь"], 2)
    assert (await client.get(f"{RECIPES}/{uuid4()}")).status_code == 404


@pytest.mark.anyio
async def test_products_filter_in_use(client):
    """
    Средства можно отложить и найти только те, что в ходу
    """
    await create(client, PRODUCTS, title="Bioderma", purpose="очищение")
    await create(client, PRODUCTS, title="Старый тоник", in_use=False)
    listed = await client.get(PRODUCTS, params={"in_use": "true", "sort_by": "title"})
    assert [item["title"] for item in listed.json()["items"]] == ["Bioderma"]
