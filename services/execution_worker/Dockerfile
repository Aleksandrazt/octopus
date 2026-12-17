FROM python:3.13-slim
# Версия Git следует обновлениям безопасности базового образа.
# hadolint ignore=DL3008
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client \
    && rm -rf /var/lib/apt/lists/*
# ssh не запускается от uid без записи в /etc/passwd, поэтому пользователь создаётся явно
RUN groupadd --gid 10001 worker \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin worker
WORKDIR /app
COPY services/execution_worker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/execution_worker ./services/execution_worker
USER 10001:10001
CMD ["uvicorn", "services.execution_worker.main:app", "--host", "0.0.0.0", "--port", "8000"]
