FROM python:3.13-slim
WORKDIR /app
COPY services/publications/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/publications ./services/publications
USER 10001:10001
CMD ["uvicorn", "services.publications.main:app", "--host", "0.0.0.0", "--port", "8000"]
