FROM python:3.13-slim
WORKDIR /app
COPY services/wishlist/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/common ./services/common
COPY services/wishlist ./services/wishlist
USER 10001:10001
CMD ["uvicorn", "services.wishlist.main:app", "--host", "0.0.0.0", "--port", "8000"]
