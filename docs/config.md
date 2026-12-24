# Configuring OpenTogetherTube

OTT is configured using `*.toml` files located in the `env/` directory.

First, a base configuration is loaded from `env/base.toml`. Then, based on the value of `env` (which can also be set using the `NODE_ENV` environment variable), a configuration file is loaded from `env/<env>.toml`. For example, if `env` is set to `production`, then `env/production.toml` will be loaded.

## All available options

The config schema is defined in [ott-config.ts](../server/ott-config.ts). Most config options are also overridable using environment variables, which are also included in the schema.

`bind_host` (`OTT_BIND_HOST`) controls the HTTP and WebSocket listening address, not the public `hostname`. Leave it empty for Node's default binding, or use `127.0.0.1` for a local-only backend. For example, with `PORT=3211` and `OTT_BIND_HOST=127.0.0.1`, set `DEV_API_TARGET=http://127.0.0.1:3211` in the shell running Vite. This changes the development proxy only; the default target remains `http://localhost:3000`.

## Queue limits

A room queue is a session playlist, so it has a configurable global capacity. Both values are
integers from 1 to 1000 and are also exposed by `GET /api/status` as `maxQueueItems` and
`maxQueueImportLines` so the client can validate and show remaining capacity before submitting.

- `room.max_queue_items` (`ROOM_MAX_QUEUE_ITEMS`, default `200`): maximum number of up-next
  videos in a room queue. Adding, play-now and restoring a queue fail with a clear remaining
  capacity error once the room is full.
- `room.max_queue_import_lines` (`ROOM_MAX_QUEUE_IMPORT_LINES`, default `200`): maximum number of
  non-empty lines accepted by one multi-line import. The effective limit is capped to
  `room.max_queue_items`.
- REST and WebSocket queue adds share one per-request batch bound of 50 videos
  (`MAX_QUEUE_ADD_BATCH`). Larger imports must be split into batches by the client.

The Cloudflare preview (`packages/ott-edge`) currently uses the fixed defaults of 200 queue
items and 200 import lines; see
[deployment-cloudflare.zh-CN.md](deployment-cloudflare.zh-CN.md).

## Voice limits and mesh capacity

Voice is disabled unless `voice.enabled` (`ENABLE_VOICE_CHAT`) is set. Audio uses a peer-to-peer
mesh: each participant sends one stream to every other participant, so bandwidth and CPU grow
with `N × (N − 1)`, not linearly. The defaults target a small group of friends watching together.

- `voice.max_participants_per_room` (`VOICE_MAX_PARTICIPANTS_PER_ROOM`, default `6`): per-room
  voice seat cap. `0` disables the cap, but the mesh itself still limits practical room size.
  The server sends the current cap with every voice presence message, so the room bar shows
  `current/max`, disables joining when full, and explains a refused join.
- `voice.max_concurrent_rooms` (`VOICE_MAX_CONCURRENT_ROOMS`, default `0`): maximum rooms with
  active voice at once; `0` is unlimited.
- `voice.audio_bitrate_kbps` (`VOICE_AUDIO_BITRATE_KBPS`, default `40`): used for relay budget
  accounting only; the browser negotiates the actual Opus bitrate.

| `max_participants_per_room` | Typical use                                                                        | Per-person up/down estimate (40 kbps per stream) | Worst-case relayed traffic |
| --------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------- |
| `6` (default)               | Public rooms and shared links; comfortable on low-end phones and ordinary Wi-Fi    | ~200 kbps each way                               | ~0.54 GB/hour              |
| `10`                        | Trusted friend groups on stable broadband; expect more NAT failures and phone heat | ~360 kbps each way                               | ~1.62 GB/hour              |
| `0` (unlimited)             | Self-hosted/private deployments that accept the mesh cost; never treat as an SFU   | grows as `(N − 1) × 40 kbps` each way            | grows quadratically        |

At 10 or more participants, phone CPU and battery use rise quickly, a single participant with a
weak uplink degrades everyone's audio, and TURN relay cost scales with `N × (N − 1)`. Keep the
default for public rooms; raise it to 10 only with a clear group limit and a relay budget. A
larger "everyone talks" room needs an SFU, which is out of scope for this deployment.

Voice also requires HTTPS (or `localhost`) because browsers only expose the microphone in a
secure context. The client checks secure context, device enumeration and permission state before
joining, then reports missing devices, a busy microphone, a denied permission or an unsupported
browser with actionable text instead of prompting again. Mobile browsers may suspend capture
when the page goes to the background or when a call arrives; reopening the room and joining
again restores voice. See [voice.zh-CN.md](voice.zh-CN.md) for protocol and relay cost details.

## Setting up Discord authentication

To enable Discord authentication, you must first create a Discord application. You can do this by going to the [Discord Developer Portal](https://discord.com/developers/applications) and clicking "New Application". Give your application a name, then click "Create".

Set the callback URL to `https://<your domain>/<base url>/api/auth/discord/callback`. If you are running OTT locally for development, set it to `http://localhost:8080/api/auth/discord/callback`.
