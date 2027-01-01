FROM node:22-bookworm-slim

ENV HOME=/home/node
ENV DSH_HOME=/home/node/.dsh
ENV NODE_ENV=production

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git bash python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global @deepseek-ai/dsh

RUN mkdir -p /home/node/workspace /app \
    && chown -R node:node /home/node /app

COPY --chown=node:node deepseek-harness/start.sh /app/start.sh

USER node
WORKDIR /home/node/workspace

EXPOSE 3080
CMD ["/bin/sh", "/app/start.sh"]
