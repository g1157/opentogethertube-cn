# Configuring OpenTogetherTube

OTT is configured using `*.toml` files located in the `env/` directory.

First, a base configuration is loaded from `env/base.toml`. Then, based on the value of `env` (which can also be set using the `NODE_ENV` environment variable), a configuration file is loaded from `env/<env>.toml`. For example, if `env` is set to `production`, then `env/production.toml` will be loaded.

## All available options

The config schema is defined in [ott-config.ts](../server/ott-config.ts). Most config options are also overridable using environment variables, which are also included in the schema.

`bind_host` (`OTT_BIND_HOST`) controls the HTTP and WebSocket listening address, not the public `hostname`. Leave it empty for Node's default binding, or use `127.0.0.1` for a local-only backend. For example, with `PORT=3211` and `OTT_BIND_HOST=127.0.0.1`, set `DEV_API_TARGET=http://127.0.0.1:3211` in the shell running Vite. This changes the development proxy only; the default target remains `http://localhost:3000`.

## Setting up Discord authentication

To enable Discord authentication, you must first create a Discord application. You can do this by going to the [Discord Developer Portal](https://discord.com/developers/applications) and clicking "New Application". Give your application a name, then click "Create".

Set the callback URL to `https://<your domain>/<base url>/api/auth/discord/callback`. If you are running OTT locally for development, set it to `http://localhost:8080/api/auth/discord/callback`.
