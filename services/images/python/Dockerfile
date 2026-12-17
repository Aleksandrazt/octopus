FROM python:3.13-slim AS base
ARG SERVICE
# Системные пакеты сервиса через пробел, например ffmpeg для видео трекера
ARG SYSTEM_PACKAGES=""
ENV OCTOPUS_SERVICE=${SERVICE}
WORKDIR /app
# Версии не закрепить: список пакетов задаёт сервис аргументом сборки, ставятся версии из Debian образа
# hadolint ignore=DL3008
RUN if [ -n "${SYSTEM_PACKAGES}" ]; then \
        apt-get update \
        && apt-get install -y --no-install-recommends ${SYSTEM_PACKAGES} \
        && rm -rf /var/lib/apt/lists/*; \
    fi
COPY services/${SERVICE}/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/${SERVICE} ./services/${SERVICE}
# Каталог файлов создаётся заранее: пустой именованный volume наследует его владельца
RUN mkdir -p /var/lib/octopus/files /var/lib/octopus/media /run/octopus/secrets \
    && chown -R 10001:10001 /var/lib/octopus /run/octopus
USER 10001:10001

FROM base AS migrated
CMD ["sh", "-c", "python -m alembic -c services/${OCTOPUS_SERVICE}/alembic.ini upgrade head && exec uvicorn services.${OCTOPUS_SERVICE}.main:app --host 0.0.0.0 --port 8000"]

FROM base AS api
CMD ["sh", "-c", "exec uvicorn services.${OCTOPUS_SERVICE}.main:app --host 0.0.0.0 --port 8000"]
