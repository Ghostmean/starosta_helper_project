FROM node:24-alpine AS backend-build

WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS frontend-build

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=8000 \
    FRONTEND_DIST=/app/frontend-dist \
    SCHEDULE_XLS_PATH=/app/data/schedule.xls

WORKDIR /app
COPY --from=backend-build /app/backend/package.json ./backend/package.json
COPY --from=backend-build /app/backend/node_modules ./backend/node_modules
COPY --from=backend-build /app/backend/dist ./backend/dist
COPY --from=frontend-build /app/frontend/dist ./frontend-dist/
RUN mkdir -p /app/data

EXPOSE 8000
CMD ["node", "backend/dist/main.js"]
