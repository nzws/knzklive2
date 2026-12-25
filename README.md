# KnzkLive2

[![Lint/Test](https://github.com/nzws/knzklive2/actions/workflows/node.yml/badge.svg)](https://github.com/nzws/knzklive2/actions/workflows/node.yml)
[![iOS](https://github.com/nzws/knzklive2/actions/workflows/ios.yml/badge.svg)](https://github.com/nzws/knzklive2/actions/workflows/ios.yml)

> Open source, federated, unlimited live-streaming service

**This project is still in development and currently not designed for self-hosting.**

![image](https://user-images.githubusercontent.com/14953122/192090145-cb30b24b-7fff-4397-9e46-7fd52c8c371a.png)

## Features

### Unlimited live-streaming

- Except for technical limitations, there is never a set limit on live-streaming time.
- The live-streaming server is also hosted by the server administrator, so the server administrator can set the rules.

### Integrate with ActivityPub

- Receive live streaming comments from public posts on ActivityPub. (Not an ActivityPub server, uses Mastodon API)
- You can log in with your Mastodon, Misskey or mycroblog account just by entering the domain of the server.

### Low latency, watch on any device

- Live-streaming can be broadcasted from the streamer to the viewer with a minimum delay of 1 second, powered by SRS Server.
- Encodes video into multiple formats in real-time so viewers can fall back to HLS on devices that cannot play the low-latency stream, or switch to low-quality mode on the go.

### Publish live-streaming from any device

- You can broadcast with common broadcast software such as OBS.
- You can also broadcast from the mobile device without broadcast software by using the "Broadcast via browser" feature.
- A native iOS app for streamers is in development. It broadcasts your voice, or the screen and sound of other apps, even while it is in the background. (Not publicly available yet)

## Development

For create the development environment, Please see [docs/dev/create-development.md](./docs/dev/create-development.md). To build the iOS app, see [apps/ios/README.md](./apps/ios/README.md).

### Packages

- apps
  - [video](./apps/video/README.md) - KnzkLive Video Agent (KnzkVideo): A server that convert and provide recorded video.
  - [push-serverless](./apps/push-serverless/README.md) - KnzkLive Push Agent: A server that manage video authentication and convert video.
  - [server](./apps/server/README.md) - KnzkLive Server: A server that provides API.
  - [web](./apps/web/README.md) - KnzkLive Web: A web client built with Next.js.
  - [ios](./apps/ios/README.md) - KnzkLive: Streamers: An iOS app for streamers, built with Swift.
  - [e2e](./apps/e2e/README.md) - End-to-end tests that run the server, web client and agents together.
- packages
  - [api-types](./packages/api-types/README.md) - KnzkLive API type definitions, generated with Aspida.

## Self-hosting

WIP

## Build status

[![Staging](https://github.com/nzws/knzklive2/actions/workflows/release-stg.yml/badge.svg)](https://github.com/nzws/knzklive2/actions/workflows/release-stg.yml)

[![Production](https://github.com/nzws/knzklive2/actions/workflows/release-prod.yml/badge.svg?branch=production)](https://github.com/nzws/knzklive2/actions/workflows/release-prod.yml)

## License

[AGPL-3.0](./LICENSE)
