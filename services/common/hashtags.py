"""
#теги в тексте записей: общее правило для заметок и бота
"""

import re
from typing import Final

# #теги в конце строки: «Пробежать полумарафон #спорт #2027»
TRAILING_HASHTAGS: Final = re.compile(r"(?:\s+#[\w-]+)+\s*$")
# Строка из одних #тегов: «#идея #пост»
ONLY_HASHTAGS: Final = re.compile(r"(?:#[\w-]+\s*)+")


def without_trailing_hashtags(line: str) -> str:
    """
    Убрать #теги в конце строки; строку только из тегов оставить как есть

    Теги и так видны отдельно, а в названии дела плана дня или поста они лишние.
    Теги внутри фразы («снять #видео про осьминога») остаются: без них фраза ломается.
    """
    stripped = TRAILING_HASHTAGS.sub("", line)
    return line if ONLY_HASHTAGS.fullmatch(stripped) else stripped
