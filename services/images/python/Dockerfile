FROM python:3.13-slim AS base
ARG SERVICE
ENV CONDUCTOR_SERVICE=${SERVICE}
WORKDIR /app
COPY services/${SERVICE}/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/${SERVICE} ./services/${SERVICE}
# Каталог файлов создаётся заранее: пустой именованный volume наследует его владельца
RUN mkdir -p /var/lib/conductor/files /run/conductor/secrets \
    && chown -R 10001:10001 /var/lib/conductor /run/conductor
USER 10001:10001

FROM base AS migrated
CMD ["sh", "-c", "python -m alembic -c services/${CONDUCTOR_SERVICE}/alembic.ini upgrade head && exec uvicorn services.${CONDUCTOR_SERVICE}.main:app --host 0.0.0.0 --port 8000"]

FROM base AS api
CMD ["sh", "-c", "exec uvicorn services.${CONDUCTOR_SERVICE}.main:app --host 0.0.0.0 --port 8000"]
