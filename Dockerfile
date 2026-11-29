# syntax=docker/dockerfile:1
# 1) build the web app (React + TypeScript)
FROM node:24-alpine AS web
WORKDIR /src
RUN npm install -g pnpm@12 --allow-scripts=pnpm
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY web ./web
COPY tools ./tools
COPY content/game ./content/game
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @kd/app build

# 2) build the Go server and embed the web app
FROM golang:1.26-alpine AS server
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server ./
COPY --from=web /src/web/app/dist ./internal/webui/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/kanji-dungeon ./cmd/server

# 3) small runtime image
FROM alpine:3.22
RUN apk add --no-cache tzdata ca-certificates
WORKDIR /app
COPY --from=server /out/kanji-dungeon /app/kanji-dungeon
COPY content/kanjivg /app/content/kanjivg
COPY content/packs /app/content/packs
COPY content/game /app/content/game
ENV DATA_DIR=/data CONTENT_DIR=/app/content PORT=8080 TZ=Asia/Tokyo
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/me >/dev/null || exit 1
ENTRYPOINT ["/app/kanji-dungeon"]
