"""
Формат ответа маршрута прогресса ачивок: общий для разделов и сервиса Achievements
"""

from typing import Final

from pydantic import BaseModel, Field

CODE_LENGTH: Final = 100
TITLE_LENGTH: Final = 100
DESCRIPTION_LENGTH: Final = 300
ICON_LENGTH: Final = 16


class AchievementProgress(BaseModel):
    """
    Ачивка раздела и её прогресс; progress не больше goal
    """

    code: str = Field(min_length=1, max_length=CODE_LENGTH)
    title: str = Field(min_length=1, max_length=TITLE_LENGTH)
    description: str = Field(min_length=1, max_length=DESCRIPTION_LENGTH)
    icon: str = Field(min_length=1, max_length=ICON_LENGTH)
    goal: int = Field(ge=1)
    progress: int = Field(ge=0)
