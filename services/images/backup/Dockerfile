FROM postgres:18-alpine
# hadolint ignore=DL3018
RUN apk add --no-cache python3 py3-cryptography py3-psycopg
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY services/common ./services/common
COPY services/backup ./services/backup
# Запуск от root оставлен намеренно: восстановление заменяет файлы в томах разделов и
# секретов независимо от их владельца и отдаёт их пользователю сервисов 10001. Контейнер
# запускается только вручную или планировщиком (профиль tools), не слушает порты и
# подключён только к сети базы
ENTRYPOINT ["python3", "-m", "services.backup"]
