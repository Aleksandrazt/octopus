FROM python:3.13-slim
WORKDIR /app
COPY services/workflow/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/workflow ./services/workflow
USER 10001:10001
CMD ["sh", "-c", "alembic -c services/workflow/alembic.ini upgrade head && exec uvicorn services.workflow.main:app --host 0.0.0.0 --port 8000"]
