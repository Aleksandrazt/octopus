"""
Правило дат начала и окончания по статусу позиции
"""

from datetime import date

from services.tracker.enums import FINISHED_STATUSES, TrackStatus
from services.tracker.schema.item import CreateItem, UpdateItem


def with_status_dates[RecordT: (CreateItem, UpdateItem)](
    record: RecordT, today: date, started_at: date | None = None
) -> RecordT:
    """
    Согласовать даты начала и окончания с новым статусом

    Завершённое и брошенное без даты окончания получает текущую дату, другие статусы
    её очищают. Начатое без даты начала получает текущую дату; started_at — дата начала,
    уже сохранённая у позиции. Правка без смены статуса не меняется.
    """
    if isinstance(record, UpdateItem) and "status" not in record.model_fields_set:
        return record
    changes: dict[str, date | None] = {}
    if record.status not in FINISHED_STATUSES:
        changes["finished_at"] = None
    elif record.finished_at is None:
        changes["finished_at"] = today
    if record.status == TrackStatus.IN_PROGRESS and record.started_at is started_at is None:
        changes["started_at"] = today
    return record.model_copy(update=changes)
