# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:lts-alpine AS builder

WORKDIR /src
RUN npm install -g corepack --no-audit --no-fund && corepack enable
COPY upstream/package.json upstream/yarn.lock ./
RUN yarn install --immutable

COPY upstream/ ./
RUN yarn build

FROM node:lts-alpine

ARG WITH_YTDLP=true

RUN mkdir -p /app /var/cache/yt-dlp && \
    if [ "$WITH_YTDLP" = "true" ]; then \
      apk add --no-cache python3 ca-certificates && \
      wget -q https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -O /usr/local/bin/yt-dlp && \
      chmod a+rx /usr/local/bin/yt-dlp && \
      printf '--cache-dir /var/cache/yt-dlp\n--js-runtimes node:/usr/local/bin/node\n' > /etc/yt-dlp.conf; \
    fi

COPY --from=builder /src/precompiled/ /app/
COPY --from=builder /src/*.crt /src/*.key /app/

ENV SIGN_CERT=/app/server.crt \
    SIGN_KEY=/app/server.key \
    NODE_ENV=production

WORKDIR /app
EXPOSE 8080 8081

ENTRYPOINT ["node", "app.js"]
