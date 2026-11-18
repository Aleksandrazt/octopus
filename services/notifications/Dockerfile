FROM golang:1.25.1-alpine AS build

WORKDIR /src

COPY services/common_go ./common_go
COPY services/notifications ./notifications

WORKDIR /src/notifications

RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -o /out/server .

FROM alpine:3.22

RUN addgroup -S app && adduser -S -G app app

WORKDIR /app

COPY --from=build /out/server ./server

USER app

ENV PORT=8081

EXPOSE 8081

ENTRYPOINT ["/app/server"]
