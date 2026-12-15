This instance is based on the official OpenTogetherTube `v0.15.0` release:
https://github.com/dyc3/opentogethertube/releases/tag/v0.15.0

The upstream release tag still contains `0.14.1` in its workspace package.json files.
The release tag, local Git history, and container image label identify this deployment.
Per-version release notes for the Simplified Chinese fork (`v1.0.0` → `v1.5.x`) live in
`version-notes.zh-CN.md`.

Selectively ported upstream improvements from `dyc3/opentogethertube` `master`:

- `#2031` (`4ea9029429a98561ba7c213c54c55ef0f0c56800`): visual overhaul (colors, typography,
  home page, navigation, room cards) while preserving Simplified Chinese fork behavior.
- `#2048` & `#2076` (ported in `v1.5.1`): keyed room registry preventing duplicate room loads
  and refusing keepalive unload while active viewers remain in the room.
- `#2072` (ported in `v1.5.1`): avoid caching incomplete bulk video metadata/previews.

Local changes add permanent queue checkpoints, automatic pause when the last viewer
leaves, automatic restoration, saved room listings, simplified Chinese as the default,
separate cookie names for the parallel instance, and WebSocket input validation.
Player fullscreen now targets the video and its controls, locks background scrolling,
and restores the previous page position when leaving fullscreen.

cn3 migrates an existing browser's locale to Simplified Chinese once, preserving other
settings and allowing later language changes. It also checks the server revision and
reloads outdated clients while deferring during text input and guarding against loops.
HTML, source archives and the version endpoint are not cached; hashed assets retain
long-lived caching. Tabs already running cn2 or earlier need one manual refresh or
reopen before the new update checks can run.

Each release is first verified on independent port 18080, then the same verified image
is promoted to port 8080 without rebuilding it.
Keep the previous application's image, configuration and separate data volumes for
rollback; the two instances do not automatically merge subsequent data changes.
See deployment.zh-CN.md for port switching, source distribution and rollback instructions.
