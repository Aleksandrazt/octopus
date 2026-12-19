"""
Запросы метрик ачивок заметок
"""

from typing import Final

from sqlalchemy import func, select

from services.common.achievements.queries import MetricQueries, count_rows
from services.notes.achievements import Metric
from services.notes.enums import GoalStatus, NoteKind
from services.notes.models.note import Folder, Note, Step

# Каждый тег заметки — отдельная строка, разные теги считаются по ним
_NOTE_TAGS: Final = select(func.unnest(Note.tags).label("tag")).subquery()

METRICS: Final[MetricQueries] = {
    Metric.NOTES: count_rows(Note, Note.kind == NoteKind.NOTE),
    Metric.IDEAS: count_rows(Note, Note.kind == NoteKind.IDEA),
    Metric.GOALS: count_rows(Note, Note.kind == NoteKind.GOAL),
    Metric.GOALS_DONE: count_rows(
        Note, Note.kind == NoteKind.GOAL, Note.goal_status == GoalStatus.DONE
    ),
    Metric.STEPS_DONE: count_rows(Step, Step.done),
    Metric.FOLDERS: count_rows(Folder),
    Metric.TAGS: select(func.count(func.distinct(_NOTE_TAGS.c.tag))),
}
