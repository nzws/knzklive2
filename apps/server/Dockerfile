FROM node:26-slim AS builder
RUN apt-get update &&\
  apt-get install -y ca-certificates openssl &&\
  apt-get clean &&\
  rm -rf /var/lib/apt/lists/*
# node:26 のイメージには yarn が入っていないので、リポジトリに含まれるものを使う
RUN printf '#!/bin/sh\nexec node /home/node/app/.yarn/releases/yarn-*.cjs "$@"\n' > /usr/local/bin/yarn && chmod +x /usr/local/bin/yarn

USER node
RUN mkdir /home/node/app
WORKDIR /home/node/app

COPY --chown=node:node ./yarn.lock ./package.json ./.yarnrc.yml ./
COPY --chown=node:node ./apps/server ./apps/server
COPY --chown=node:node ./.yarn ./.yarn
COPY --chown=node:node ./packages/api-types ./packages/api-types

RUN yarn workspaces focus server api-types && yarn workspace api-types build && yarn workspace server build

FROM node:26-slim
RUN apt-get update &&\
  apt-get install -y ca-certificates openssl &&\
  apt-get clean &&\
  rm -rf /var/lib/apt/lists/*
# node:26 のイメージには yarn が入っていないので、リポジトリに含まれるものを使う
RUN printf '#!/bin/sh\nexec node /home/node/app/.yarn/releases/yarn-*.cjs "$@"\n' > /usr/local/bin/yarn && chmod +x /usr/local/bin/yarn

USER node
RUN mkdir /home/node/app
WORKDIR /home/node/app

COPY --chown=node:node ./*.json ./*.yml ./yarn.lock ./
COPY --chown=node:node ./.yarn ./.yarn
COPY --chown=node:node ./apps/server/prisma ./apps/server/prisma
COPY --chown=node:node ./apps/server/*.json ./apps/server/prisma.config.ts ./apps/server/
COPY --chown=node:node ./packages/api-types ./packages/api-types
RUN yarn workspaces focus server --production

COPY --chown=node:node --from=builder /home/node/app/packages/api-types ./packages/api-types
COPY --chown=node:node --from=builder /home/node/app/apps/server/dist ./apps/server/dist

CMD ["node", "apps/server/dist"]
