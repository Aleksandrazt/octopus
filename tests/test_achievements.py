"""
Проверки ачивок: каталоги разделов, метрики, опрос разделов и записи в дневник
"""

import importlib
from dataclasses import dataclass, field
from datetime import date, timedelta
from http import HTTPStatus
from uuid import UUID, uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import Date, Integer, String, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.achievements.config import SOURCES
from services.achievements.contracts import SourceAchievement, SourceUnavailableError
from services.achievements.db.repository import AchievementRepository
from services.achievements.main import app as achievements_app
from services.achievements.schema.achievement import AchievementBoard as BoardView
from services.achievements.service import AchievementService
from services.achievements.source_client import HttpAchievementSource
from services.achievements.unlock_policy import SOURCE_TITLES, diary_text, unlock_day
from services.common.achievements.board import AchievementBoard
from services.common.achievements.catalog import (
    Achievement,
    AchievementCatalogError,
    check_catalog,
)
from services.common.achievements.queries import (
    MetricReader,
    count_distinct,
    count_rows,
    longest_streak,
)
from services.common.achievements.routes import ACHIEVEMENTS_PATH
from services.common.achievements.schema import AchievementProgress
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.unit_of_work import UnitOfWork
from services.common.diary.client import (
    ACHIEVEMENT_SECTION_FIELD,
    DiaryUnavailableError,
    HttpDiary,
)
from services.diary.achievements import Metric as DiaryMetric
from services.diary.db.achievement_metrics import METRICS as DIARY_METRICS
from services.diary.models.entry import DiaryEntry
from tests.postgres import migrate_service

TODAY = date(2026, 12, 19)
SOURCE_NAMES = [source.value for source in SOURCES]


def catalog_of(service: str) -> tuple[tuple[Achievement, ...], dict]:
    """
    Каталог ачивок раздела и его запросы метрик
    """
    achievements = importlib.import_module(f"services.{service}.achievements").ACHIEVEMENTS
    metrics = importlib.import_module(f"services.{service}.db.achievement_metrics").METRICS
    return achievements, metrics


@pytest.mark.parametrize("service", SOURCE_NAMES)
def test_service_catalog_is_consistent(service):
    """
    У раздела уникальные коды, объявленные метрики и поля, которые примет Achievements
    """
    achievements, metrics = catalog_of(service)

    check_catalog(achievements, metrics.keys())
    assert set(metrics) == {achievement.metric for achievement in achievements}
    for achievement in achievements:
        AchievementProgress(
            code=achievement.code,
            title=achievement.title,
            description=achievement.description,
            icon=achievement.icon,
            goal=achievement.goal,
            progress=0,
        )


def test_every_source_has_title_for_diary():
    """
    У каждого опрашиваемого раздела есть название для записи в дневнике
    """
    assert set(SOURCE_TITLES) == set(SOURCES)


@pytest.mark.parametrize(
    ("achievements", "message"),
    [
        ([Achievement("a", "A", "a", "*", "m"), Achievement("a", "B", "b", "*", "m")], "Повтор"),
        ([Achievement("a", "A", "a", "*", "unknown")], "Нет метрик"),
        ([Achievement("a", "A", "a", "*", "m", 0)], "больше нуля"),
    ],
)
def test_catalog_errors(achievements, message):
    """
    Отклонить повтор кода, неизвестную метрику и нулевую цель
    """
    with pytest.raises(AchievementCatalogError, match=message):
        check_catalog(achievements, {"m"})


def item(code: str, progress: int, goal: int = 1) -> SourceAchievement:
    """
    Ачивка раздела с прогрессом
    """
    return SourceAchievement(code, f"Название {code}", f"Описание {code}", "🏅", goal, progress)


def test_unlock_day_only_when_goal_reached():
    """
    Ачивка открывается днём опроса, только когда прогресс достиг цели
    """
    assert unlock_day(item("a", 3, 3), TODAY) == TODAY
    assert unlock_day(item("a", 2, 3), TODAY) is None


def test_locked_achievement_stays_secret():
    """
    Закрытая ачивка показывает только раздел, открытая — название, условие и день
    """

    @dataclass
    class Stored:
        id_: UUID
        source: str
        code: str
        title: str
        description: str
        icon: str
        goal: int
        progress: int
        unlocked_on: date | None
        diary_entry_id: UUID | None = None

    locked = Stored(uuid4(), "tracker", "a", "Тайна", "Условие", "🎬", 5, 4, None)
    opened = Stored(uuid4(), "diary", "b", "Явь", "Сделано", "📖", 1, 1, TODAY)

    view = BoardView.from_data([opened, locked])

    assert (view.unlocked, view.total) == (1, 2)
    assert view.items[1].model_dump(exclude={"id_"}) == {
        "source": "tracker",
        "unlocked": False,
        "unlocked_on": None,
        "title": None,
        "description": None,
        "icon": None,
    }
    assert view.items[0].title == "Явь" and view.items[0].unlocked_on == TODAY
    assert diary_text(opened, with_section=True).endswith("\n\nРаздел: Дневник")
    assert "Раздел" not in diary_text(opened, with_section=False)


def source_client(handler) -> tuple[HttpAchievementSource, httpx.AsyncClient]:
    """
    Клиент раздела поверх подставного транспорта
    """
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return HttpAchievementSource(http, "http://tracker.test", "tracker"), http


@pytest.mark.anyio
async def test_source_client_reads_progress():
    """
    Клиент читает ачивки раздела по общему адресу
    """
    body = [
        {
            "code": "a",
            "title": "A",
            "description": "Сделать",
            "icon": "*",
            "goal": 2,
            "progress": 1,
        }
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == ACHIEVEMENTS_PATH
        return httpx.Response(HTTPStatus.OK, json=body)

    source, http = source_client(handler)
    async with http:
        assert await source.achievements() == [SourceAchievement("a", "A", "Сделать", "*", 2, 1)]


@pytest.mark.anyio
@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(HTTPStatus.INTERNAL_SERVER_ERROR),
        httpx.Response(HTTPStatus.OK, json={"items": []}),
        httpx.Response(HTTPStatus.OK, json=[{"code": "a"}]),
    ],
)
async def test_source_client_reports_unavailable(response):
    """
    Ошибка раздела и непонятный ответ — SourceUnavailableError с именем раздела
    """
    source, http = source_client(lambda request: response)
    async with http:
        with pytest.raises(SourceUnavailableError, match="tracker"):
            await source.achievements()


@dataclass
class FakeSource:
    """
    Раздел с подменяемым каталогом; None — раздел не отвечает
    """

    items: list[SourceAchievement] | None

    async def achievements(self) -> list[SourceAchievement]:
        """
        Вернуть каталог или сообщить о недоступности
        """
        if self.items is None:
            raise SourceUnavailableError("раздел недоступен")
        return list(self.items)


ACHIEVEMENT_TEMPLATE = UUID("0d1a0000-0000-4000-8000-000000000007")


@dataclass
class FakeDiary:
    """
    Дневник, который запоминает записи и может быть недоступен
    """

    available: bool = True
    template: UUID | None = ACHIEVEMENT_TEMPLATE
    entries: dict[UUID, tuple[date, str, str]] = field(default_factory=dict)
    typed: dict[UUID, tuple[UUID | None, dict[str, str] | None]] = field(default_factory=dict)

    async def create_entry(self, entry_date, title, text, template_id=None, values=None) -> UUID:
        """
        Сохранить запись или сообщить о недоступности
        """
        self._check_available()
        entry_id = uuid4()
        self.entries[entry_id] = (entry_date, title, text)
        self.typed[entry_id] = (template_id, values)
        return entry_id

    async def achievement_template(self) -> UUID | None:
        """
        Вернуть тип записи «Ачивка», если он есть
        """
        self._check_available()
        return self.template

    def _check_available(self) -> None:
        """
        Сообщить о недоступности дневника
        """
        if not self.available:
            raise DiaryUnavailableError("Diary недоступен")


def own_entries(diary: FakeDiary, source: str) -> list[tuple[date, str, str]]:
    """
    Записи дневника об ачивках одного раздела

    Опрос пишет в дневник все ждущие записи, в том числе оставшиеся от других тестов.
    """
    return [
        entry
        for entry_id, entry in diary.entries.items()
        if entry[2].endswith(source)
        or (diary.typed[entry_id][1] or {}).get(ACHIEVEMENT_SECTION_FIELD) == source
    ]


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Achievements и очистить ачивки прошлых запусков
    """
    migrate_service("achievements", "achievements")
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM achievements.achievements"))
    finally:
        engine.dispose()


@pytest.fixture
async def database(migrated_postgres):
    """
    Движок тестовой базы
    """
    engine = DatabaseEngine(database_url())
    try:
        yield engine
    finally:
        await engine.dispose()


class Clock:
    """
    Подменяемая сегодняшняя дата
    """

    def __init__(self) -> None:
        """
        Начать с TODAY
        """
        self.today = TODAY

    def __call__(self) -> date:
        """
        Текущая дата теста
        """
        return self.today


def make_service(database, sources, diary, clock) -> AchievementService:
    """
    Сервис ачивок с реальной базой и подставными разделами
    """
    return AchievementService(UnitOfWork(database, AchievementRepository), sources, diary, clock)


@pytest.mark.anyio
async def test_sync_unlocks_once_and_writes_diary_entry(database):
    """
    Достигнутая цель открывает ачивку днём опроса, а дневник получает одну запись о ней
    """
    name, broken = f"src-{uuid4().hex[:8]}", f"src-{uuid4().hex[:8]}"
    source = FakeSource([item("first", 1), item("big", 1, 3)])
    diary, clock = FakeDiary(), Clock()
    service = make_service(database, {name: source, broken: FakeSource(None)}, diary, clock)

    report = await service.sync()

    assert [a.code for a in report.unlocked] == ["first"]
    assert report.unreachable == [broken]
    assert own_entries(diary, name) == [(TODAY, "Ачивка «Название first»", "🏅 Описание first.")]

    clock.today = TODAY + timedelta(days=1)
    source.items = [item("first", 0), item("big", 3, 3)]
    report = await service.sync()

    assert [a.code for a in report.unlocked] == ["big"]
    board = {a.code: a for a in await service.board() if a.source == name}
    assert board["first"].unlocked_on == TODAY
    assert board["big"].unlocked_on == TODAY + timedelta(days=1)
    assert len(own_entries(diary, name)) == 2
    assert (await service.sync()).unlocked == []
    assert len(own_entries(diary, name)) == 2
    section = {ACHIEVEMENT_SECTION_FIELD: name}
    typed = [typed for typed in diary.typed.values() if typed[1] == section]
    assert typed == [(ACHIEVEMENT_TEMPLATE, section)] * 2


@pytest.mark.anyio
async def test_diary_without_achievement_type_gets_plain_entry(database):
    """
    Без типа «Ачивка» в дневнике запись об ачивке всё равно создаётся, обычной
    """
    name = f"src-{uuid4().hex[:8]}"
    diary = FakeDiary(template=None)
    service = make_service(database, {name: FakeSource([item("plain", 1)])}, diary, Clock())

    await service.sync()

    plain = [entry for entry in diary.entries.values() if entry[2].endswith(name)]
    assert [entry[2] for entry in plain] == ["🏅 Описание plain.\n\nРаздел: " + name]


@pytest.mark.anyio
async def test_diary_client_finds_achievement_type_by_flag_and_field():
    """
    Тип «Ачивка» ищется по признаку активности и полю раздела, а не по названию
    """
    renamed = {
        "id_": str(ACHIEVEMENT_TEMPLATE),
        "name": "Награды",
        "counts_as_activity": False,
        "fields": [{"id": ACHIEVEMENT_SECTION_FIELD, "kind": "text"}],
    }
    counted = {**renamed, "id_": str(uuid4()), "counts_as_activity": True}
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=[counted, renamed]))
    async with httpx.AsyncClient(transport=transport) as http:
        assert await HttpDiary(http, "http://diary").achievement_template() == ACHIEVEMENT_TEMPLATE

    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=[counted]))
    async with httpx.AsyncClient(transport=transport) as http:
        assert await HttpDiary(http, "http://diary").achievement_template() is None


@pytest.mark.anyio
async def test_catalog_changes_and_disconnected_sources(database):
    """
    Исчезнувшая закрытая ачивка удаляется, открытая остаётся и без раздела
    """
    name = f"src-{uuid4().hex[:8]}"
    source = FakeSource([item("kept", 1), item("gone", 0, 5), item("later", 0, 5)])
    service = make_service(database, {name: source}, None, Clock())
    await service.sync()

    source.items = [item("later", 1, 5)]
    await service.sync()
    board = {a.code: a.progress for a in await service.board() if a.source == name}
    assert board == {"kept": 1, "later": 1}

    disconnected = make_service(database, {}, None, Clock())
    assert [a.code for a in await disconnected.board() if a.source == name] == ["kept"]


@pytest.mark.anyio
async def test_diary_entry_waits_for_diary(database):
    """
    Пока дневник недоступен, запись ждёт и потом появляется за день получения
    """
    name = f"src-{uuid4().hex[:8]}"
    diary, clock = FakeDiary(available=False), Clock()
    service = make_service(database, {name: FakeSource([item("a", 1)])}, diary, clock)

    assert [a.code for a in (await service.sync()).unlocked] == ["a"]
    assert own_entries(diary, name) == []

    diary.available, clock.today = True, TODAY + timedelta(days=3)
    await service.sync()

    assert [day for day, _, _ in own_entries(diary, name)] == [TODAY]


@pytest.mark.anyio
async def test_achievements_api_hides_locked(migrated_postgres, monkeypatch):
    """
    API показывает раздел закрытой ачивки без названия и считает открытые
    """
    for source in SOURCES:
        monkeypatch.setenv(f"{source.name}_URL", "")
    monkeypatch.setenv("DIARY_URL", "")
    async with (
        achievements_app.router.lifespan_context(achievements_app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=achievements_app), base_url="http://test"
        ) as client,
    ):
        synced = await client.post("/achievements/sync")
        board = await client.get("/achievements")

    assert synced.status_code == HTTPStatus.OK
    assert synced.json() == {"unlocked": [], "unreachable": []}
    assert board.status_code == HTTPStatus.OK
    body = board.json()
    assert body["unlocked"] == sum(entry["unlocked"] for entry in body["items"])
    assert all(entry["title"] is None for entry in body["items"] if not entry["unlocked"])


class MetricBase(DeclarativeBase):
    """
    Таблица для проверки общих запросов метрик
    """


class MetricRow(MetricBase):
    """
    Строка с днём и видом
    """

    __tablename__ = "rows"
    __table_args__ = {"schema": "achievement_metrics_test"}

    id_: Mapped[int] = mapped_column("id", Integer, primary_key=True)
    day: Mapped[date] = mapped_column(Date)
    kind: Mapped[str | None] = mapped_column(String(20))


@pytest.mark.anyio
async def test_common_metric_queries(migrated_postgres):
    """
    Подсчёт строк, разных значений и самой длинной серии дней подряд
    """
    engine = create_engine(database_url())
    days = [0, 1, 1, 2, 5, 6, 9, 10, 11, 12]
    try:
        with engine.begin() as connection:
            connection.execute(text("CREATE SCHEMA IF NOT EXISTS achievement_metrics_test"))
            MetricBase.metadata.drop_all(connection)
            MetricBase.metadata.create_all(connection)
            connection.execute(
                MetricRow.__table__.insert(),
                [
                    {"day": TODAY + timedelta(days=offset), "kind": kind}
                    for offset, kind in zip(days, ["a", "b", None, "a"] * 3, strict=False)
                ],
            )
    finally:
        engine.dispose()

    database = DatabaseEngine(database_url())
    try:
        async with database.transaction() as session:
            values = await MetricReader(session).values(
                {
                    "rows": count_rows(MetricRow, MetricRow.kind == "a"),
                    "kinds": count_distinct(MetricRow.kind),
                    "streak": longest_streak(MetricRow.day),
                    "streak_of_a": longest_streak(MetricRow.day, MetricRow.kind == "a"),
                    "empty": longest_streak(MetricRow.day, MetricRow.kind == "none"),
                }
            )
    finally:
        await database.dispose()

    assert values == {"rows": 5, "kinds": 2, "streak": 4, "streak_of_a": 2, "empty": 0}


@pytest.mark.anyio
@pytest.mark.parametrize("service", SOURCE_NAMES)
async def test_service_metrics_run_in_postgres(service):
    """
    Запросы метрик каждого раздела выполняются на его схеме, прогресс не больше цели
    """
    migrate_service(service, service)
    achievements, metrics = catalog_of(service)
    database = DatabaseEngine(database_url())
    try:
        states = await AchievementBoard(database, achievements, metrics).progress()
    finally:
        await database.dispose()

    assert [state.achievement for state in states] == list(achievements)
    assert all(0 <= state.progress <= state.achievement.goal for state in states)


@pytest.mark.anyio
async def test_diary_metrics_skip_achievement_entries():
    """
    Записи с типом «Ачивка» не засчитываются в ачивки дневника, обычные засчитываются
    """
    migrate_service("diary", "diary")
    day = date(1990, 1, 1)
    database = DatabaseEngine(database_url())
    metrics = {
        key: DIARY_METRICS[key]
        for key in (DiaryMetric.ENTRIES, DiaryMetric.DAYS_WITH_ENTRIES, DiaryMetric.ENTRY_TYPES)
    }
    added: list[UUID] = []
    try:
        async with database.transaction() as session:
            before = await MetricReader(session).values(metrics)
        async with database.transaction() as session:
            entries = [
                DiaryEntry(entry_date=day, text="обычная"),
                DiaryEntry(
                    entry_date=day + timedelta(days=1),
                    text="ачивка",
                    template_id=ACHIEVEMENT_TEMPLATE,
                    values={ACHIEVEMENT_SECTION_FIELD: "Дневник"},
                ),
            ]
            session.add_all(entries)
            await session.flush()
            added = [entry.id_ for entry in entries]
        async with database.transaction() as session:
            after = await MetricReader(session).values(metrics)
    finally:
        async with database.transaction() as session:
            await session.execute(DiaryEntry.__table__.delete().where(DiaryEntry.id_.in_(added)))
        await database.dispose()

    assert after[DiaryMetric.ENTRIES] - before[DiaryMetric.ENTRIES] == 1
    assert after[DiaryMetric.DAYS_WITH_ENTRIES] - before[DiaryMetric.DAYS_WITH_ENTRIES] == 1
    assert after[DiaryMetric.ENTRY_TYPES] == before[DiaryMetric.ENTRY_TYPES]


@pytest.mark.anyio
async def test_service_serves_progress_route():
    """
    Раздел отдаёт прогресс по общему маршруту: покупки считают свои позиции
    """
    migrate_service("wishlist", "wishlist")
    from services.wishlist.main import app

    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        before = {a["code"]: a for a in (await client.get(ACHIEVEMENTS_PATH)).json()}
        created = await client.post(
            "/wishlist/items", json={"title": "Лампа", "status": "purchased"}
        )
        after = {a["code"]: a for a in (await client.get(ACHIEVEMENTS_PATH)).json()}
        await client.post("/wishlist/items/bulk-delete", json=[created.json()["id"]])

    assert after["wish_granted"]["progress"] == 1
    assert after["dreamer"]["progress"] == min(before["dreamer"]["progress"] + 1, 10)
    with pytest.raises(ValidationError):
        AchievementProgress(**{**after["dreamer"], "goal": 0})
