"""
Маршруты Gateway для Workflow: сценарии, решения и фоновые задачи
"""

from pathlib import Path
from typing import Final
from uuid import UUID

from fastapi.responses import FileResponse

from services.common.timeouts import decision_timeout
from services.gateway.passthrough import ACCEPTED, GET, PUT, Route, service_router
from services.gateway.service_name import Service

RUN_PAGE: Final = Path(__file__).resolve().parent.parent / "workflow_run.html"

router = service_router(
    Service.WORKFLOW,
    "Workflow",
    [
        Route("/runs/{run_id}", PUT, ACCEPTED),
        Route("/runs/{run_id}", GET),
        Route("/runs/{run_id}/decision", PUT, timeout=decision_timeout),
        Route("/tasks/{task_id}", PUT, ACCEPTED),
        Route("/tasks/{task_id}", GET),
    ],
)


@router.get("/workflow/runs/{run_id}", response_class=FileResponse, include_in_schema=False)
async def workflow_run_page(run_id: UUID) -> FileResponse:
    """
    Открывает экран состояния запуска и решения конфликта
    """
    return FileResponse(RUN_PAGE, media_type="text/html")
