"""
Имена ключей протокола фоновых задач
"""

from enum import StrEnum

STREAM = "tasks"
KEY_PREFIX = "task:"


class WorkerTask(StrEnum):
    """
    Команды Execution Worker без бюджета Claude Code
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
    GIT_APPLY_CONFLICT = "git_apply_conflict"
    GIT_CLEANUP_WORKTREE = "git_cleanup_worktree"
    PROJECT_ENV = "project_env"
    PROJECT_ENV_SET = "project_env_set"
    PROJECT_ENV_CAPTURE = "project_env_capture"
    PROJECT_ENV_APPLY = "project_env_apply"


class ClaudeTask(StrEnum):
    """
    Команды, использующие отдельный бюджет Claude Code
    """

    DEVELOP = "claude_develop"
    REVIEW = "claude_review_checks"
    DEVELOPMENT_DRAFTS = "claude_development_drafts"
    DIAGNOSE = "claude_git_diagnose"
    CONFLICT_PROPOSAL = "claude_git_conflict_proposal"
    COMMIT_MESSAGE = "git_commit_message"
    PR_DESCRIPTION = "git_pr_description"
