"""
Ошибки прикладного сервиса Workflow
"""


class WorkflowConflict(Exception):
    """
    Идентификатор уже закреплён за другой командой
    """


class WorkflowRecordMissing(Exception):
    """
    Задача или запуск с таким идентификатором отсутствует
    """


class DecisionConflict(Exception):
    """
    Запуск не ожидает такого решения
    """


class VerificationRejected(Exception):
    """
    Проверка отклонила подтверждение
    """


class StateUnavailable(Exception):
    """
    Состояние опубликованной команды недоступно
    """


class VerificationUnavailable(Exception):
    """
    Проверка не смогла получить достоверный ответ
    """


class InvalidScenario(ValueError):
    """
    Определение сценария не соответствует правилам выбранной категории
    """
