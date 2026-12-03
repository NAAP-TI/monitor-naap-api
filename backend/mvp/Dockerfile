FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend/mvp/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/mvp /app/backend/mvp
COPY frontend/mvp /app/frontend/mvp
USER 10001:10001
EXPOSE 8010
CMD ["uvicorn", "backend.mvp.app:app", "--host", "0.0.0.0", "--port", "8010", "--no-proxy-headers", "--no-access-log"]
