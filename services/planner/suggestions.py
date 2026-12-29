"""
Подсказки для конструктора дня из трекера, публикаций, планов проекта, заметок и рецептов
через их HTTP API
"""

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, ClassVar, Final

from services.common.service_client import ServiceClient
from services.planner.contracts import (
    MALFORMED_ANSWER_ERRORS,
    SourceUnavailableError,
    Suggestion,
    SuggestionGroup,
)
from services.planner.enums import PlanSource
from services.planner.schema.plan import TITLE_LENGTH

# Наибольшая страница списков Tracker и Publications
PAGE_LIMIT: Final = 100
# Бюджет одного запроса подсказок к соседнему сервису
SUGGESTIONS_HTTP_TIMEOUT: Final = 10
NEWEST_FIRST: Final = {"sort_by": "updated_at", "direction": "desc", "limit": PAGE_LIMIT}


class SuggestionClient(ServiceClient):
    """
    Источник подсказок по HTTP: непонятный ответ раздела считается его недоступностью
    """

    name: ClassVar[str]
    unavailable_error = SourceUnavailableError

    @contextmanager
    def _understood(self) -> Iterator[None]:
        """
        Перевести ошибку разбора ответа раздела в SourceUnavailableError
        """
        try:
            yield
        except MALFORMED_ANSWER_ERRORS:
            raise self._malformed() from None

    async def _answer(self, path: str) -> Any:
        """
        Ответ раздела в JSON; ответ не в JSON — недоступность раздела
        """
        response = await self._send("GET", path)
        with self._understood():
            return response.json()


@dataclass(frozen=True, slots=True)
class KindWording:
    """
    Как назвать дело по виду позиции трекера: группа «сейчас», глагол и единица прогресса
    """

    group_key: str
    group_title: str
    verb: str
    unit: str | None = None


WATCHING: Final = ("watching", "Смотрю")
KIND_WORDING: Final[Mapping[str, KindWording]] = {
    "book": KindWording("reading", "Читаю", "Почитать", "стр."),
    "game": KindWording("playing", "Играю", "Поиграть в"),
    "movie": KindWording(*WATCHING, "Посмотреть"),
    "cartoon": KindWording(*WATCHING, "Посмотреть"),
    "series": KindWording(*WATCHING, "Посмотреть", "серия"),
    "anime": KindWording(*WATCHING, "Посмотреть", "серия"),
    "playlist": KindWording(*WATCHING, "Посмотреть", "ролик"),
    "audiobook": KindWording("listening", "Слушаю", "Послушать", "глава"),
}
DEFAULT_WORDING: Final = KindWording(*WATCHING, "Посмотреть")
# Порядок групп «сейчас» в подсказках
CURRENT_GROUPS: Final = ("reading", "listening", "watching", "playing")
WANTED_GROUP: Final = ("wanted", "Хочу")


def progress_hint(item: Mapping[str, Any], unit: str | None) -> str | None:
    """
    Где остановилась: «стр. 120 из 300», «серия 5»; без единицы или прогресса — ничего
    """
    progress = item.get("progress")
    if unit is None or progress is None:
        return None
    total = item.get("progress_total")
    return f"{unit} {progress}" + (f" из {total}" if total else "")


HINT_SEPARATOR: Final = " · "
# Составная ссылка дела: владелец и его часть, например запись и её шаг
REF_SEPARATOR: Final = ":"


def tracker_hint(item: Mapping[str, Any], unit: str | None) -> str | None:
    """
    Пометка позиции трекера: автор и где остановилась, например «Фрэнк Герберт · стр. 120»

    Автор различает позиции с одинаковым названием, например два фильма «Солярис».
    """
    creator = (item.get("creator") or "").strip()
    parts = [part for part in (creator, progress_hint(item, unit)) if part]
    return HINT_SEPARATOR.join(parts) or None


def tracker_suggestion(item: Mapping[str, Any]) -> tuple[KindWording, Suggestion]:
    """
    Дело из позиции трекера, например «Почитать «Дюна»», и формулировка её вида
    """
    wording = KIND_WORDING.get(item["kind"], DEFAULT_WORDING)
    suggestion = Suggestion(
        title=f"{wording.verb} «{item['title']}»",
        source=PlanSource.TRACKER,
        source_ref=item["id_"],
        hint=tracker_hint(item, wording.unit),
    )
    return wording, suggestion


class HttpTracker(SuggestionClient):
    """
    Предлагает то, что сейчас читаю, смотрю и играю, и то, что хочу
    """

    name: ClassVar[str] = "tracker"
    service_name = "Трекер"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группы «Читаю», «Смотрю», «Играю» из позиций в процессе и группа «Хочу»
        """
        current = await self._items("in_progress")
        wanted = await self._items("planned")
        groups: dict[str, tuple[str, list[Suggestion]]] = {}
        with self._understood():
            for item in current:
                wording, suggestion = tracker_suggestion(item)
                groups.setdefault(wording.group_key, (wording.group_title, []))[1].append(
                    suggestion
                )
            wanted_items = [tracker_suggestion(item)[1] for item in wanted]
        ordered = [SuggestionGroup(key, *groups[key]) for key in CURRENT_GROUPS if key in groups]
        return [*ordered, SuggestionGroup(*WANTED_GROUP, wanted_items)]

    async def _items(self, status: str) -> Sequence[Mapping[str, Any]]:
        """
        Позиции трекера в статусе, сначала недавно изменённые
        """
        return await self._page_items("/tracker/items", {"status": status, **NEWEST_FIRST})


@dataclass(frozen=True, slots=True)
class PublicationStage:
    """
    Стадия публикации, её группа в подсказках и глагол дела
    """

    status: str
    key: str
    title: str
    verb: str


PUBLICATION_STAGES: Final = (
    PublicationStage(
        "in_progress", "publications_in_progress", "Публикации в работе", "Доработать"
    ),
    PublicationStage("draft", "publication_drafts", "Заготовки", "Написать"),
)
UNTITLED_POST: Final = "пост без названия"


def publication_suggestion(stage: PublicationStage, item: Mapping[str, Any]) -> Suggestion:
    """
    Дело из публикации: «Доработать «Заголовок»» или «Написать пост без названия»
    """
    title = item.get("title")
    return Suggestion(
        title=f"{stage.verb} «{title}»" if title else f"{stage.verb} {UNTITLED_POST}",
        source=PlanSource.PUBLICATION,
        source_ref=item["id_"],
    )


class HttpPublications(SuggestionClient):
    """
    Предлагает публикации в работе и заготовки
    """

    name: ClassVar[str] = "publications"
    service_name = "Публикации"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группы «Публикации в работе» и «Заготовки», сначала недавно изменённые
        """
        return [await self._stage(stage) for stage in PUBLICATION_STAGES]

    async def _stage(self, stage: PublicationStage) -> SuggestionGroup:
        """
        Подсказки одной стадии
        """
        listed = await self._page_items("/publications", {"status": stage.status, **NEWEST_FIRST})
        with self._understood():
            items = [publication_suggestion(stage, item) for item in listed]
        return SuggestionGroup(stage.key, stage.title, items)


# Подсказки из командного центра: все несделанные пункты планов по сервисам
ROADMAP_NEXT: Final = ("roadmap_next", "Следующее по планам")
# Несделанные пункты планов остальных проектов
PROJECT_PLANS: Final = ("project_plans", "Из проектов")
PLAN_KIND: Final = "plan"
ELLIPSIS: Final = "…"


def plan_title(text: str) -> str:
    """
    Название дела из текста пункта: без обратных кавычек кода и не длиннее поля дела
    """
    title = " ".join(text.replace("`", "").split())
    if len(title) <= TITLE_LENGTH:
        return title
    return title[: TITLE_LENGTH - len(ELLIPSIS)].rstrip() + ELLIPSIS


def roadmap_suggestions(answer: Mapping[str, Any]) -> list[Suggestion]:
    """
    Все несделанные пункты планов в порядке сервисов командного центра; подсказка — сервис

    Внутри сервиса пункты идут по важности, как в ответе. Пункты сервиса, которого нет в
    списке разделов, идут в конце.
    """
    titles = {area["area"]: area["title"] for area in answer["areas"]}
    order = {area: index for index, area in enumerate(titles)}
    plans = [task for task in answer["tasks"] if task["kind"] == PLAN_KIND and not task["done"]]
    plans.sort(key=lambda task: order.get(task["area"], len(order)))
    return [
        Suggestion(
            title=plan_title(task["text"]),
            source=PlanSource.ROADMAP,
            source_ref=task["id_"],
            hint=titles.get(task["area"]),
        )
        for task in plans
    ]


def project_suggestions(answer: Mapping[str, Any]) -> list[Suggestion]:
    """
    Пункты планов проектов в порядке ответа; подсказка — проект и его часть

    Ссылка дела — «проект:пункт»: по ней интерфейс открывает нужный проект.
    """
    return [
        Suggestion(
            title=plan_title(plan["text"]),
            source=PlanSource.ROADMAP,
            source_ref=f"{plan['project_id']}{REF_SEPARATOR}{plan['id_']}",
            hint=HINT_SEPARATOR.join((plan["project"], plan["area"])),
        )
        for plan in answer["plans"]
    ]


class HttpRoadmap(SuggestionClient):
    """
    Предлагает несделанные пункты планов командного центра
    """

    name: ClassVar[str] = "roadmap"
    service_name = "Командный центр"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Следующее по планам»: все несделанные пункты планов
        """
        answer = await self._answer("/roadmap")
        with self._understood():
            return [SuggestionGroup(*ROADMAP_NEXT, roadmap_suggestions(answer))]


class HttpProjects(SuggestionClient):
    """
    Предлагает несделанные пункты планов проектов; сбой не мешает планам командного центра
    """

    name: ClassVar[str] = "projects"
    service_name = "Раздел проектов"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Из проектов»: все несделанные пункты планов
        """
        answer = await self._answer("/roadmap/open-plans")
        with self._understood():
            return [SuggestionGroup(*PROJECT_PLANS, project_suggestions(answer))]


# Группы подсказок из заметок: отмеченные записи и шаги любых записей, не только целей
NOTES_GROUP: Final = ("notes", "Из заметок")
NOTE_STEPS_GROUP: Final = ("note_steps", "Шаги из заметок")
NOTE_KIND_HINTS: Final[Mapping[str, str]] = {"note": "Заметка", "idea": "Идея", "goal": "Цель"}


def note_suggestions(picks: Mapping[str, Any]) -> tuple[list[Suggestion], list[Suggestion]]:
    """
    Дела из отмеченных записей и шагов; подсказка записи — её вид, шага — его запись
    """
    notes = [
        Suggestion(
            title=plan_title(note["title"]),
            source=PlanSource.NOTES,
            source_ref=note["id_"],
            hint=NOTE_KIND_HINTS.get(note["kind"]),
        )
        for note in picks["notes"]
    ]
    steps = [
        Suggestion(
            title=plan_title(step["text"]),
            source=PlanSource.NOTES,
            source_ref=f"{step['note_id']}{REF_SEPARATOR}{step['id_']}",
            hint=step["note_title"],
        )
        for step in picks["steps"]
    ]
    return notes, steps


class HttpNotes(SuggestionClient):
    """
    Предлагает записи и шаги целей, которые пользователь отметил «в план дня»
    """

    name: ClassVar[str] = "notes"
    service_name = "Заметки"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Из заметок» и группа «Шаги из заметок»
        """
        answer = await self._answer("/notes/day-plan")
        with self._understood():
            notes, steps = note_suggestions(answer)
        return [SuggestionGroup(*NOTES_GROUP, notes), SuggestionGroup(*NOTE_STEPS_GROUP, steps)]


# Группа подсказок из рецептов раздела «Здоровье и уход»
RECIPES_GROUP: Final = ("recipes", "Рецепты")
RECIPE_VERB: Final = "Приготовить"
BY_TITLE: Final = {"sort_by": "title", "limit": PAGE_LIMIT}


def recipe_suggestion(recipe: Mapping[str, Any]) -> Suggestion:
    """
    Дело «Приготовить «Сырники»»; в подсказке время готовки, если оно известно
    """
    minutes = recipe.get("cook_minutes")
    return Suggestion(
        title=plan_title(f"{RECIPE_VERB} «{recipe['title']}»"),
        source=PlanSource.RECIPE,
        source_ref=recipe["id_"],
        hint=f"{minutes} мин" if minutes else None,
    )


class HttpCare(SuggestionClient):
    """
    Предлагает приготовить блюдо по одному из рецептов
    """

    name: ClassVar[str] = "care"
    service_name = "Здоровье и уход"

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Рецепты» по алфавиту
        """
        recipes = await self._page_items("/care/recipes", BY_TITLE)
        with self._understood():
            items = [recipe_suggestion(recipe) for recipe in recipes]
        return [SuggestionGroup(*RECIPES_GROUP, items)]
