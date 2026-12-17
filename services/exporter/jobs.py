"""
Фоновые задания экспортера: выгрузка, проверка, импорт и сборка установщика

Задания долгие (архив с файлами трекера весит гигабайты), поэтому HTTP-запрос только
ставит задание, а страница следит за его состоянием. Одновременно идёт одно задание:
выгрузка и импорт нагружают базу и не должны мешать друг другу. Пароль архива живёт
только в замыкании работы и в задании не хранится.
"""

import logging
import threading
from collections import deque
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from typing import Final
from uuid import UUID, uuid4

from services.common.constant.enums import TaskStatus

HISTORY: Final = 20
INTERNAL_ERROR: Final = "Внутренняя ошибка, подробности в журнале сервиса exporter"
ACTIVE: Final = frozenset({TaskStatus.QUEUED, TaskStatus.RUNNING})

logger = logging.getLogger("services.exporter")


class JobKind(StrEnum):
    """
    Что делает задание
    """

    EXPORT = "export"
    INSPECT = "inspect"
    IMPORT = "import"
    INSTALLER = "installer"


class JobBusyError(Exception):
    """
    Предыдущее задание ещё не закончилось
    """


class JobNotFoundError(Exception):
    """
    Задания с таким id нет: его не было или оно вытеснено из истории
    """


@dataclass(slots=True)
class Job:
    """
    Задание и его итог; result зависит от вида задания
    """

    id: UUID
    kind: JobKind
    title: str
    status: TaskStatus
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: str | None = None
    result: object = None


class JobRunner:
    """
    Выполняет задания по одному в фоновом потоке и помнит последние
    """

    def __init__(
        self,
        expected_errors: tuple[type[Exception], ...],
        *,
        history: int = HISTORY,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """
        expected_errors — ошибки, текст которых понятен пользователю и показывается как есть
        """
        self._expected = expected_errors
        self._clock = clock
        self._jobs: deque[Job] = deque(maxlen=history)
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="exporter-job")

    def submit(self, kind: JobKind, title: str, work: Callable[[], object]) -> Job:
        """
        Поставить задание, если другое не выполняется
        """
        with self._lock:
            if any(job.status in ACTIVE for job in self._jobs):
                raise JobBusyError("Дождись конца текущего задания")
            job = Job(uuid4(), kind, title, TaskStatus.QUEUED, self._clock())
            self._jobs.append(job)
        self._executor.submit(self._run, job, work)
        return job

    @property
    def busy(self) -> bool:
        """
        Идёт ли сейчас задание
        """
        with self._lock:
            return any(job.status in ACTIVE for job in self._jobs)

    def jobs(self) -> list[Job]:
        """
        Последние задания, сначала новые
        """
        with self._lock:
            return list(reversed(self._jobs))

    def get(self, job_id: UUID) -> Job:
        """
        Задание по id
        """
        with self._lock:
            found = next((job for job in self._jobs if job.id == job_id), None)
        if found is None:
            raise JobNotFoundError(f"Нет задания {job_id}")
        return found

    def shutdown(self) -> None:
        """
        Дождаться текущего задания и остановить поток
        """
        self._executor.shutdown(wait=True, cancel_futures=True)

    def _run(self, job: Job, work: Callable[[], object]) -> None:
        """
        Выполнить работу задания и записать итог или ошибку
        """
        job.started_at = self._clock()
        job.status = TaskStatus.RUNNING
        try:
            job.result = work()
            job.status = TaskStatus.SUCCEEDED
        except self._expected as error:
            logger.warning("Задание %s (%s) не выполнено: %s", job.id, job.kind, error)
            job.error = str(error)
            job.status = TaskStatus.FAILED
        except Exception:
            logger.exception("Задание %s (%s) упало", job.id, job.kind)
            job.error = INTERNAL_ERROR
            job.status = TaskStatus.FAILED
        finally:
            job.finished_at = self._clock()
