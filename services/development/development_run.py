"""
Шаблон сценария разработки и его регистрация в Workflow
"""

from uuid import UUID

import httpx

from services.development.schema.bitrix import BitrixTask
from services.development.schema.project import ReadProject
from services.development.schema.run import DevelopmentRunAccepted, StartDevelopmentRun


class RunRegistrationError(Exception):
    """
    Ошибка регистрации сценария разработки
    """

    def __init__(self, status: int, message: str):
        """
        Сохраняет состояние регистрации и сообщение для API
        """
        super().__init__(message)
        self.status = status


def development_scenario(
    run_id: UUID, body: StartDevelopmentRun, project: ReadProject, source_task: BitrixTask
) -> dict:
    """
    Формирует фиксированный сценарий с ручной проверкой перед черновиками
    """
    return {
        "category": "development",
        "approval_step": "review",
        "steps": [
            {
                "id": "implementation",
                "type": "claude_develop",
                "input": {
                    "run_id": str(run_id),
                    "project_id": str(body.project_id),
                    "bitrix_task_id": source_task.id,
                    "base_ref": f"refs/heads/{project.default_branch}",
                    "title": source_task.title,
                    "description": source_task.description or "",
                    "instructions": body.instructions,
                    "confirmed": body.confirmed,
                },
            },
            {"id": "review", "type": "claude_review_checks", "input_from": "implementation"},
            {"id": "drafts", "type": "claude_development_drafts", "input_from": "review"},
        ],
    }


class WorkflowClient:
    """
    HTTP-адаптер отправки сценариев из Development в Workflow
    """

    def __init__(self, http: httpx.AsyncClient, base_url: str):
        """
        Сохраняет транспорт и адрес Workflow
        """
        self.http = http
        self.base_url = base_url.rstrip("/")

    async def submit(self, run_id: UUID, definition: dict) -> DevelopmentRunAccepted:
        """
        Регистрирует сценарий с переданным идентификатором
        """
        try:
            response = await self.http.put(f"{self.base_url}/runs/{run_id}", json=definition)
        except httpx.TimeoutException:
            raise RunRegistrationError(504, "Истекло время ожидания Workflow") from None
        except httpx.RequestError:
            raise RunRegistrationError(503, "Workflow недоступен") from None
        if response.status_code == 409:
            raise RunRegistrationError(409, "UUID запуска уже занят")
        if response.status_code != 202:
            raise RunRegistrationError(502, "Workflow не принял запуск разработки")
        return DevelopmentRunAccepted(run_id=run_id)
