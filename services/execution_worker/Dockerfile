FROM python:3.13-slim
# Версия Git следует обновлениям безопасности базового образа.
# hadolint ignore=DL3008
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY services/execution_worker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/execution_worker ./services/execution_worker
USER 10001:10001
CMD ["uvicorn", "services.execution_worker.main:app", "--host", "0.0.0.0", "--port", "8000"]
