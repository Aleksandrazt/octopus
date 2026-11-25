FROM python:3.13-slim
WORKDIR /app
COPY services/execution-worker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/execution-worker ./services/execution-worker
USER 10001:10001
CMD ["uvicorn", "services.execution-worker.main:app", "--host", "0.0.0.0", "--port", "8000"]
