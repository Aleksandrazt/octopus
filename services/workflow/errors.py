"""
Ошибки прикладного сервиса Workflow
"""


class WorkflowError(Exception):
    """
    Базовая прикладная ошибка сервиса Workflow
    """


class WorkflowConflict(WorkflowError):
    """
    Идентификатор уже закреплён за другой командой
    """


class WorkflowRecordMissing(WorkflowError):
    """
    Задача или запуск с таким идентификатором отсутствует
    """


class DecisionConflict(WorkflowError):
    """
    Запуск не ожидает такого решения
    """


class VerificationRejected(WorkflowError):
    """
    Проверка отклонила подтверждение
    """


class StateUnavailable(WorkflowError):
    """
    Состояние опубликованной команды недоступно
    """


class VerificationUnavailable(WorkflowError):
    """
    Проверка не смогла получить достоверный ответ
    """


class InvalidScenario(WorkflowError, ValueError):
    """
    Определение сценария не соответствует правилам выбранной категории
    """
