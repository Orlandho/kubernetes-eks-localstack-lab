# syntax=docker/dockerfile:1

FROM golang:1.23-alpine AS builder
WORKDIR /src

COPY go.mod ./
COPY knowledge ./knowledge
COPY *.go ./
COPY cmd ./cmd

RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/chat-api-go ./cmd/server

FROM gcr.io/distroless/static-debian12:nonroot AS runner
WORKDIR /app

COPY --from=builder /out/chat-api-go /app/chat-api-go

ENV CHAT_PORT=8081
EXPOSE 8081
USER nonroot:nonroot

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/app/chat-api-go", "-healthcheck"]

ENTRYPOINT ["/app/chat-api-go"]
