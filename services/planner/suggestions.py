"""
Подсказки для конструктора дня из трекера, публикаций, планов проекта, заметок и рецептов
через их HTTP API
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, ClassVar, Final

import httpx

from services.common.service_client import ServiceClient
from services.planner.contracts import SourceUnavailableError, Suggestion, SuggestionGroup
from services.planner.enums import PlanSource
from services.planner.schema.plan import TITLE_LENGTH

# Наибольшая страница списков Tracker и Publications
PAGE_LIMIT: Final = 100
# Бюджет одного запроса подсказок к соседнему сервису
SUGGESTIONS_HTTP_TIMEOUT: Final = 10
NEWEST_FIRST: Final = {"sort_by": "updated_at", "direction": "desc", "limit": PAGE_LIMIT}


def listed_items(response: httpx.Response, service: str) -> list[Mapping[str, Any]]:
    """
    Позиции страницы списка; непонятный ответ раздела считается его недоступностью
    """
    try:
        items = response.json()["items"]
    except (ValueError, KeyError, TypeError):
        raise SourceUnavailableError(f"{service} прислал непонятный ответ") from None
    if not isinstance(items, list):
        raise SourceUnavailableError(f"{service} прислал непонятный ответ")
    return items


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
}
DEFAULT_WORDING: Final = KindWording(*WATCHING, "Посмотреть")
# Порядок групп «сейчас» в подсказках
CURRENT_GROUPS: Final = ("reading", "watching", "playing")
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


def tracker_suggestion(item: Mapping[str, Any]) -> tuple[KindWording, Suggestion]:
    """
    Дело из позиции трекера, например «Почитать «Дюна»», и формулировка её вида
    """
    wording = KIND_WORDING.get(item["kind"], DEFAULT_WORDING)
    suggestion = Suggestion(
        title=f"{wording.verb} «{item['title']}»",
        source=PlanSource.TRACKER,
        source_ref=item["id_"],
        hint=progress_hint(item, wording.unit),
    )
    return wording, suggestion


class HttpTracker(ServiceClient):
    """
    Предлагает то, что сейчас читаю, смотрю и играю, и то, что хочу
    """

    name: ClassVar[str] = "tracker"
    service_name = "Трекер"
    unavailable_error = SourceUnavailableError

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группы «Читаю», «Смотрю», «Играю» из позиций в процессе и группа «Хочу»
        """
        current = await self._items("in_progress")
        wanted = await self._items("planned")
        groups: dict[str, tuple[str, list[Suggestion]]] = {}
        for item in current:
            wording, suggestion = tracker_suggestion(item)
            groups.setdefault(wording.group_key, (wording.group_title, []))[1].append(suggestion)
        ordered = [SuggestionGroup(key, *groups[key]) for key in CURRENT_GROUPS if key in groups]
        wanted_items = [tracker_suggestion(item)[1] for item in wanted]
        return [*ordered, SuggestionGroup(*WANTED_GROUP, wanted_items)]

    async def _items(self, status: str) -> Sequence[Mapping[str, Any]]:
        """
        Позиции трекера в статусе, сначала недавно изменённые
        """
        response = await self._send(
            "GET", "/tracker/items", params={"status": status, **NEWEST_FIRST}
        )
        return listed_items(response, self.service_name)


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


class HttpPublications(ServiceClient):
    """
    Предлагает публикации в работе и заготовки
    """

    name: ClassVar[str] = "publications"
    service_name = "Публикации"
    unavailable_error = SourceUnavailableError

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группы «Публикации в работе» и «Заготовки», сначала недавно изменённые
        """
        return [await self._stage(stage) for stage in PUBLICATION_STAGES]

    async def _stage(self, stage: PublicationStage) -> SuggestionGroup:
        """
        Подсказки одной стадии
        """
        response = await self._send(
            "GET", "/publications", params={"status": stage.status, **NEWEST_FIRST}
        )
        items = [
            Suggestion(
                title=f"{stage.verb} «{item['title']}»"
                if item.get("title")
                else f"{stage.verb} {UNTITLED_POST}",
                source=PlanSource.PUBLICATION,
                source_ref=item["id_"],
            )
            for item in listed_items(response, self.service_name)
        ]
        return SuggestionGroup(stage.key, stage.title, items)


@dataclass(frozen=True, slots=True)
class RoadmapEntry:
    """
    Несделанный пункт планов проекта с разделом, в котором он лежит
    """

    item: Mapping[str, Any]
    section: str


# Группы подсказок из планов: что уже в работе и что взять следующим
ROADMAP_IN_PROGRESS: Final = ("roadmap_in_progress", "Планы в работе")
ROADMAP_NEXT: Final = ("roadmap_next", "Следующее по планам")
# Порядок «Следующего»: сначала важные, пункты без приоритета в конце
PRIORITY_RANK: Final[Mapping[str | None, int]] = {"high": 0, "medium": 1, "low": 2, None: 3}
PRIORITY_HINTS: Final[Mapping[str, str]] = {
    "high": "высокий приоритет",
    "medium": "средний приоритет",
    "low": "низкий приоритет",
}
ELLIPSIS: Final = "…"


def plan_title(text: str) -> str:
    """
    Название дела из текста пункта: без обратных кавычек кода и не длиннее поля дела
    """
    title = " ".join(text.replace("`", "").split())
    if len(title) <= TITLE_LENGTH:
        return title
    return title[: TITLE_LENGTH - len(ELLIPSIS)].rstrip() + ELLIPSIS


def roadmap_suggestion(entry: RoadmapEntry) -> Suggestion:
    """
    Дело из пункта планов; в подсказке раздел и приоритет пункта
    """
    priority = PRIORITY_HINTS.get(entry.item.get("priority") or "")
    return Suggestion(
        title=plan_title(entry.item["text"]),
        source=PlanSource.ROADMAP,
        source_ref=entry.item["id_"],
        hint=" · ".join(part for part in (entry.section, priority) if part),
    )


def roadmap_entries(response: httpx.Response, service: str) -> list[RoadmapEntry]:
    """
    Пункты планов в порядке документа; непонятный ответ считается недоступностью раздела
    """
    try:
        return [
            RoadmapEntry(item, section["title"])
            for part in response.json()["parts"]
            for section in part["sections"]
            for item in section["items"]
        ]
    except (ValueError, KeyError, TypeError):
        raise SourceUnavailableError(f"{service} прислал непонятный ответ") from None


class HttpRoadmap(ServiceClient):
    """
    Предлагает пункты планов проекта: те, что в работе, и следующие по важности
    """

    name: ClassVar[str] = "roadmap"
    service_name = "Раздел «Планы»"
    unavailable_error = SourceUnavailableError

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Планы в работе» и группа «Следующее по планам», сначала важные
        """
        entries = roadmap_entries(await self._send("GET", "/roadmap"), self.service_name)
        current = [entry for entry in entries if entry.item.get("status") == "in_progress"]
        planned = sorted(
            (entry for entry in entries if entry.item.get("status") == "planned"),
            key=lambda entry: PRIORITY_RANK.get(entry.item.get("priority"), len(PRIORITY_RANK)),
        )
        return [
            SuggestionGroup(*ROADMAP_IN_PROGRESS, [roadmap_suggestion(e) for e in current]),
            SuggestionGroup(*ROADMAP_NEXT, [roadmap_suggestion(e) for e in planned[:PAGE_LIMIT]]),
        ]


# Группы подсказок из заметок: отмеченные записи и шаги любых записей, не только целей
NOTES_GROUP: Final = ("notes", "Из заметок")
NOTE_STEPS_GROUP: Final = ("note_steps", "Шаги из заметок")
NOTE_KIND_HINTS: Final[Mapping[str, str]] = {"note": "Заметка", "idea": "Идея", "goal": "Цель"}
# Ссылка дела на шаг: UUID записи и UUID шага, чтобы по ней можно было открыть запись
STEP_REF_SEPARATOR: Final = ":"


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
            source_ref=f"{step['note_id']}{STEP_REF_SEPARATOR}{step['id_']}",
            hint=step["note_title"],
        )
        for step in picks["steps"]
    ]
    return notes, steps


class HttpNotes(ServiceClient):
    """
    Предлагает записи и шаги целей, которые пользователь отметил «в план дня»
    """

    name: ClassVar[str] = "notes"
    service_name = "Заметки"
    unavailable_error = SourceUnavailableError

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Из заметок» и группа «Шаги из заметок»
        """
        response = await self._send("GET", "/notes/day-plan")
        try:
            notes, steps = note_suggestions(response.json())
        except (ValueError, KeyError, TypeError, AttributeError):
            raise SourceUnavailableError(f"{self.service_name} прислал непонятный ответ") from None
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


class HttpCare(ServiceClient):
    """
    Предлагает приготовить блюдо по одному из рецептов
    """

    name: ClassVar[str] = "care"
    service_name = "Здоровье и уход"
    unavailable_error = SourceUnavailableError

    async def suggestions(self) -> list[SuggestionGroup]:
        """
        Группа «Рецепты» по алфавиту
        """
        response = await self._send("GET", "/care/recipes", params=BY_TITLE)
        try:
            items = [
                recipe_suggestion(recipe) for recipe in listed_items(response, self.service_name)
            ]
        except (KeyError, TypeError, AttributeError):
            raise SourceUnavailableError(f"{self.service_name} прислал непонятный ответ") from None
        return [SuggestionGroup(*RECIPES_GROUP, items)]
