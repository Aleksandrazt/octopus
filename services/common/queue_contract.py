"""
Имена ключей протокола фоновых задач
"""

from enum import StrEnum

STREAM = "tasks"
KEY_PREFIX = "task:"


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
