"""
Общий контракт границы транзакции
"""

from contextlib import AbstractAsyncContextManager
from typing import Protocol


class Transactions[Session](Protocol):
    """
    Источник транзакций для прикладного сервиса
    """

    def transaction(self) -> AbstractAsyncContextManager[Session]:
        """
        Открывает транзакцию
        """
        ...
