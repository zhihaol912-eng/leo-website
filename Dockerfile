FROM node:24-bookworm-slim

ENV HOME=/home/node
ENV DSH_HOME=/home/node/.dsh
ENV NODE_ENV=production

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git bash python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global @deepseek-ai/dsh@0.4.0-rc.2 pnpm@11.7.0

RUN mkdir -p /home/node/workspace /app \
    && chown -R node:node /home/node /app

COPY --chown=node:node start.sh /app/start.sh

USER node
WORKDIR /home/node/workspace

EXPOSE 3080
CMD ["/bin/sh", "/app/start.sh"]
