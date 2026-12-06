FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS panels
WORKDIR /portal
COPY frontend/mvp/react/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY frontend/mvp/react/panels.jsx frontend/mvp/react/vite.config.js ./
RUN npm run build

FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend/mvp/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/mvp /app/backend/mvp
COPY frontend/mvp/*.html frontend/mvp/*.css frontend/mvp/*.js /app/frontend/mvp/
COPY --from=panels /portal/dist/panels.js /app/frontend/mvp/panels.js
USER 10001:10001
EXPOSE 8010
CMD ["uvicorn", "backend.mvp.app:app", "--host", "0.0.0.0", "--port", "8010", "--no-proxy-headers", "--no-access-log"]
