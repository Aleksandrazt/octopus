"""
Имена операций Git, которые принимают задачи записи и диагностики
"""

from enum import StrEnum


class GitAction(StrEnum):
    """
    Операция Git из поля action входа задачи
    """

    STATUS = "status"
    BRANCH_CREATE = "branch_create"
    SWITCH = "switch"
    BRANCH_DELETE = "branch_delete"
    FETCH = "fetch"
    PULL = "pull"
    MERGE = "merge"
    MERGE_ABORT = "merge_abort"
    STASH_CREATE = "stash_create"
    STASH_APPLY = "stash_apply"
    STASH_POP = "stash_pop"
    STASH_DROP = "stash_drop"
    PUSH = "push"
