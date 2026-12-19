"""
Общий маршрут, по которому раздел отдаёт прогресс своих ачивок
"""

from typing import Annotated, Final

from fastapi import APIRouter, Depends, FastAPI

from services.common.achievements.board import AchievementBoard
from services.common.achievements.schema import AchievementProgress
from services.common.dependencies import state_dependency

# Один адрес у всех разделов: Achievements опрашивает его по адресу сервиса из <СЕРВИС>_URL.
# Gateway этот маршрут наружу не пропускает
ACHIEVEMENTS_PATH: Final = "/achievements/progress"
BOARD_STATE: Final = "achievement_board"

BoardDependency = Annotated[
    AchievementBoard, Depends(state_dependency(BOARD_STATE, AchievementBoard))
]


def provide_board(app: FastAPI, board: AchievementBoard) -> None:
    """
    Отдать маршруту доску ачивок, собранную в lifespan сервиса
    """
    setattr(app.state, BOARD_STATE, board)


def achievements_router() -> APIRouter:
    """
    Маршрут прогресса ачивок; доска ачивок лежит в app.state под именем BOARD_STATE
    """
    router = APIRouter(tags=["Achievements"])

    @router.get(ACHIEVEMENTS_PATH)
    async def achievements(board: BoardDependency) -> list[AchievementProgress]:
        """
        Ачивки раздела с прогрессом по текущим данным
        """
        return [
            AchievementProgress(
                code=state.achievement.code,
                title=state.achievement.title,
                description=state.achievement.description,
                icon=state.achievement.icon,
                goal=state.achievement.goal,
                progress=state.progress,
            )
            for state in await board.progress()
        ]

    return router
