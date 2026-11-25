"""
Публикация сохранённых команд Workflow
"""

from services.common.scheduling import periodically
from services.common.task_queue import TaskQueueRepository
from services.workflow.repository import RunRepository


@periodically(interval=1)
async def publish(runs: RunRepository, queue: TaskQueueRepository) -> None:
    """
    Доставляет очередную порцию команд в Redis
    """
    await runs.deliver(queue.enqueue)
