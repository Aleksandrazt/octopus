FROM python:3.13-slim
WORKDIR /app
COPY services/credentials/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/credentials ./services/credentials
USER 10001:10001
CMD ["uvicorn", "services.credentials.main:app", "--host", "0.0.0.0", "--port", "8000"]
