"""
Запросы метрик ачивок командного центра
"""

from typing import Final

from services.common.achievements.queries import MetricQueries, count_distinct, count_rows
from services.roadmap.achievements import Metric
from services.roadmap.enums import TaskKind
from services.roadmap.models.plan import Task, TaskImage

METRICS: Final[MetricQueries] = {
    Metric.BUGS: count_rows(Task, Task.kind == TaskKind.BUG),
    Metric.BUGS_FIXED: count_rows(Task, Task.kind == TaskKind.BUG, Task.done),
    Metric.PLANS_DONE: count_rows(Task, Task.kind == TaskKind.PLAN, Task.done),
    Metric.SCREENSHOTS: count_rows(TaskImage),
    # Части своих проектов не считаются: ачивка про разделы «Осьминога»
    Metric.AREAS: count_distinct(Task.area, Task.project_id.is_(None)),
}
