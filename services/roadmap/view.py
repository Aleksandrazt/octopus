"""
Сборка планов для ответа API из записей хранилища
"""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from datetime import datetime

from services.roadmap.contracts import Changed, ItemData, PartData, SectionData, StageData
from services.roadmap.schema import PlanItem, PlanPart, PlanSection, Roadmap, Stage


def last_change(records: Iterable[Changed]) -> datetime | None:
    """
    Время последней правки среди записей или None, если записей нет
    """
    return max((record.updated_at for record in records), default=None)


def build_roadmap(
    parts: Sequence[PartData],
    sections: Sequence[SectionData],
    items: Sequence[ItemData],
    stages: Sequence[StageData],
) -> Roadmap:
    """
    Разложить пункты по разделам, разделы по частям; записи уже идут по порядку
    """
    items_of: defaultdict[object, list[PlanItem]] = defaultdict(list)
    for item in items:
        items_of[item.section_id].append(
            PlanItem(id_=item.id_, text=item.text, status=item.status, priority=item.priority)
        )
    sections_of: defaultdict[object, list[PlanSection]] = defaultdict(list)
    for section in sections:
        sections_of[section.part_id].append(
            PlanSection(id_=section.id_, title=section.title, items=items_of[section.id_])
        )
    return Roadmap(
        modified_at=last_change([*parts, *sections, *items]),
        stages=[Stage(title=s.title, status=s.status, result=s.result) for s in stages],
        parts=[
            PlanPart(id_=part.id_, title=part.title, sections=sections_of[part.id_])
            for part in parts
        ],
    )
