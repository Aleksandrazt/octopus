FROM python:3.13-slim
WORKDIR /app
COPY services/development/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/development ./services/development
USER 10001:10001
CMD ["sh", "-c", "python -m alembic -c services/development/alembic.ini upgrade head && exec uvicorn services.development.main:app --host 0.0.0.0 --port 8000"]
