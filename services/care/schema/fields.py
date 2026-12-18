"""
Общие поля контрактов API Care
"""

from typing import Annotated, Final

from pydantic import Field, StringConstraints

# Длина названий шагов, средств, лекарств, рецептов и продуктов
TITLE_LENGTH: Final = 200

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
Search = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
# День недели по ISO: 1 — понедельник, 7 — воскресенье
Weekday = Annotated[int, Field(ge=1, le=7)]
