"""
Общий контракт границы транзакции
"""

from abc import abstractmethod
from contextlib import AbstractAsyncContextManager
from typing import Protocol


class Transactions[Session](Protocol):
    """
    Источник транзакций для прикладного сервиса
    """

    @abstractmethod
    def transaction(self) -> AbstractAsyncContextManager[Session]:
        """
        Открывает транзакцию
        """
        raise NotImplementedError
