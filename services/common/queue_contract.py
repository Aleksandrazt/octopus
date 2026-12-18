"""
Имена ключей и полей протокола фоновых задач

Константы попадают в services/common_go/task/contract.go через generate.py.
"""

from enum import StrEnum
from typing import Final

STREAM: Final = "tasks"
KEY_PREFIX: Final = "task:"
# Поля записи потока
TASK_FIELD: Final = "task"
ID_FIELD: Final = "id"
# Поля состояния задачи
STATUS_FIELD: Final = "status"
RESULT_FIELD: Final = "result"
ERROR_FIELD: Final = "error"


class WorkerTask(StrEnum):
    """
    Команды Execution Worker
    """

    ECHO = "echo"
    GIT_STATUS = "git_status"
    GIT_DIFF = "git_diff"
    GIT_LOG = "git_log"
    GIT_STASHES = "git_stashes"
    GIT_BRANCHES = "git_branches"
    GIT_MERGE_STATE = "git_merge_state"
    GIT_VERIFY_MERGE = "git_verify_merge"
    GIT_WRITE = "git_write"
    PROJECT_ENV = "project_env"
    PROJECT_ENV_SET = "project_env_set"
    PROJECT_ENV_CAPTURE = "project_env_capture"
    PROJECT_ENV_APPLY = "project_env_apply"
    CODE_FOLDERS = "code_folders"
    REPOSITORY_INFO = "repository_info"
