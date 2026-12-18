# Последний патч Go 1.25: исправления уязвимостей стандартной библиотеки
FROM golang:1.25.14-alpine AS build
ARG SERVICE
WORKDIR /src
COPY services/common_go ./common_go
COPY services/${SERVICE} ./${SERVICE}
WORKDIR /src/${SERVICE}
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -o /out/server .

FROM alpine:3.22
ARG SERVICE_PORT=8080
RUN addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build /out/server ./server
USER app
ENV PORT=${SERVICE_PORT}
EXPOSE ${SERVICE_PORT}
ENTRYPOINT ["/app/server"]
