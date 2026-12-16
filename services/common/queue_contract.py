"""
Имена ключей протокола фоновых задач
"""

from enum import StrEnum

STREAM = "tasks"
KEY_PREFIX = "task:"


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
