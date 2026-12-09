FROM python:3.13-slim
# Версия Git следует обновлениям безопасности базового образа.
# hadolint ignore=DL3008
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client \
    && rm -rf /var/lib/apt/lists/*
ARG CLAUDE_CODE_VERSION
# hadolint ignore=DL3008
RUN if [ -n "$CLAUDE_CODE_VERSION" ]; then \
        apt-get update \
        && apt-get install -y --no-install-recommends curl ca-certificates \
        && rm -rf /var/lib/apt/lists/* \
        && curl -fsSL https://claude.ai/install.sh -o /tmp/install-claude.sh \
        && bash /tmp/install-claude.sh "$CLAUDE_CODE_VERSION" \
        && install /root/.local/bin/claude /usr/local/bin/claude \
        && rm -rf /tmp/install-claude.sh /root/.local/share/claude /root/.local/bin/claude; \
    fi
WORKDIR /app
COPY services/execution_worker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/execution_worker ./services/execution_worker
USER 10001:10001
CMD ["uvicorn", "services.execution_worker.main:app", "--host", "0.0.0.0", "--port", "8000"]
