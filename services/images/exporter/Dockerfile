FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
# git собирает установщик из смонтированного репозитория (git archive HEAD)
# hadolint ignore=DL3008
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY services/exporter/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/db_init ./services/db_init
# Шифрование, запись tar и каталог файлов общие с резервными копиями
COPY services/backup ./services/backup
COPY services/exporter ./services/exporter
# Запуск от root: импорт дописывает ключи в тома секретов и отдаёт файлы разделов 10001.
# Без аргументов печатает справку; serve запускает HTTP-сервис раздела «Перенос данных»
ENTRYPOINT ["python", "-m", "services.exporter"]
