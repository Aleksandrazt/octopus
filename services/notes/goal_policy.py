"""
Правило полей долгосрочного плана при смене вида записи
"""

from services.notes.enums import GoalStatus, NoteKind
from services.notes.schema.note import GOAL_FIELDS, UpdateNote


def with_goal_fields(record: UpdateNote, current_kind: NoteKind) -> UpdateNote:
    """
    Согласовать поля плана с новым видом записи

    Запись, переставшая быть целью, теряет состояние, горизонт и срок. Запись, ставшая
    целью, получает состояние «активна», если его не передали. Без смены вида запись
    не меняется: согласованность проверяет база.
    """
    if "kind" not in record.model_fields_set:
        return record
    if record.kind != NoteKind.GOAL:
        return record.model_copy(update=dict.fromkeys(GOAL_FIELDS))
    if record.goal_status is None and (
        current_kind != NoteKind.GOAL or "goal_status" in record.model_fields_set
    ):
        return record.model_copy(update={"goal_status": GoalStatus.ACTIVE})
    return record
