FROM postgres:18-alpine
# hadolint ignore=DL3018
RUN apk add --no-cache python3 py3-cryptography py3-psycopg
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY services/common ./services/common
COPY services/db_init ./services/db_init
COPY services/backup ./services/backup
ENTRYPOINT ["python3", "-m", "services.backup"]
