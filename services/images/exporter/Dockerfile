FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
# git собирает установщик из смонтированного репозитория (git archive HEAD)
# hadolint ignore=DL3008
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
# Exporter работает от пользователя сервисов 10001: файлы разделов, которые он пишет при
# импорте, сразу принадлежат сервисам, а каталоги секретов для ключей Credentials ему
# отдаёт secrets-init. Каталоги томов создаются заранее: пустой том наследует их владельца
RUN groupadd --gid 10001 exporter \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin exporter \
    && mkdir -p /exports /var/lib/octopus/volumes /run/octopus/secrets /run/octopus/services \
    && chown -R 10001:10001 /exports /var/lib/octopus /run/octopus
WORKDIR /app
COPY services/exporter/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/exporter ./services/exporter
USER 10001:10001
# Без аргументов печатает справку; serve запускает HTTP-сервис раздела «Перенос данных»
ENTRYPOINT ["python", "-m", "services.exporter"]
