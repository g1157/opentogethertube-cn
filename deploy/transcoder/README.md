# 独立媒体转封装 / 转码网关（可选外挂）

本目录提供一个零外部依赖（Node.js 24 + FFmpeg）的独立 HLS 转封装/转码网关，供 OpenTogetherTube 用户在**自己的大带宽服务器**上自建，并在前端 Emby 弹窗中手动填写网关地址使用。

> OpenTogetherTube 主程序不内置任何第三方或个人转码地址；只有用户在浏览器中主动填写自己的网关地址时才会调用。

## 特性

-   **极速转封装（`remux`）**：H.264 → MPEG-TS / HEVC → fMP4（`hvc1`），视频流零重编码，仅将音频转为 AAC，大幅提升 iPhone/iPad Safari、Firefox 与非 MP4 容器（MKV）兼容性。
-   **全兼容转码（`transcode`）**：实时转为 H.264（`yuv420p`）+ AAC MPEG-TS，全浏览器通吃。
-   **快速起播**：调用方已提供时长与视频编码时（如 Emby 前端）跳过冗余 `ffprobe`，立即返回完整 VOD `.m3u8` 并预热首片。
-   **按需 VOD HLS + 随机拖动（Seek）**：拖动进度条时自动从目标分片启动 FFmpeg（使用 `-start_number` 与 `temp_file` 原子落盘）。
-   **可选字幕代理**：自动缓存所选 ASS/VTT 字幕并随网关域返回，避免 Emby 令牌暴露或部分房间成员无法直连 Emby 字幕。
-   **安全边界**：默认强制要求配置 `TRANSCODER_TOKEN`（仅显式设置 `ALLOW_UNAUTHENTICATED=1` 时才允许无鉴权启动）、拒绝内网/回环/元数据/特殊保留 IP 与重定向绕过（SSRF 防护）、流式字幕大小限制、探测与 worker 并发上限及空闲自动清理。

## 流量流向与带宽说明

-   视频与字幕大流量流向为：`片源（如 Emby） → 自建转码网关 →（可选 CDN）→ 观众浏览器`，**不经过 OpenTogetherTube 主服务器**。
-   同一房间多人观看同一会话时，网关只向片源拉一次流并复用磁盘缓存分片（默认 2 小时空闲自动清理）。
-   `remux` 模式保留原画码率（常见 1080p 剧集约 5–10 Mbps），观众端到网关的可用下载带宽需高于原画码率才不会频繁缓冲；弱网或晚高峰跨国线路建议切到 `transcode` 模式或改善网关线路。

## 快速部署

```bash
cp -r deploy/transcoder ~/ott-transcoder
cd ~/ott-transcoder
cat > .env <<'EOF'
PUBLIC_BASE_URL=https://transcode.example.com
TRANSCODER_TOKEN=replace-with-a-random-secret
MAX_WORKERS=2
MAX_SESSIONS=16
SESSION_TTL_MINUTES=120
X264_PRESET=veryfast
X264_CRF=23
EOF
chmod 600 .env
docker compose up -d --build
```

再用 Caddy / Nginx 为 `127.0.0.1:8095` 配置 HTTPS 反向代理即可（Caddy 示例见 `Caddyfile.example`）。

> 若域名托管在 Cloudflare 且站点 SSL 模式为 `Flexible`，Caddy 请同时监听 `http://` 与 `https://`（例如 `http://transcode.example.com, https://transcode.example.com`），避免 80→443 自动跳转导致重定向循环；若为 `Full (strict)` 或灰云直连，直接用 `Caddyfile.example` 即可。

## HTTP 接口

| 方法与路径                         | 鉴权                                | 说明                                                                                        |
| ---------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /api/health`                  | 可选 Bearer（返回 `authorized`）    | 健康检查、鉴权状态与支持模式                                                                |
| `POST /api/sessions`               | 需要 `TRANSCODER_TOKEN`（若已配置） | 创建 VOD HLS 会话，返回 `hlsUrl` 与可选 `subtitleUrl`；请求可带 `audioStreamIndex` 选择音轨 |
| `GET /hls/:id/index.m3u8`          | 会话随机 ID                         | 完整 VOD 播放列表                                                                           |
| `GET /hls/:id/init.mp4`            | 会话随机 ID                         | fMP4 初始化段（仅 HEVC remux）                                                              |
| `GET /hls/:id/seg_XXXXX.(ts\|m4s)` | 会话随机 ID                         | 按需生成或复用已缓存分片                                                                    |
| `GET /sub/:id.(ass\|ssa\|vtt)`     | 会话随机 ID                         | 代理缓存的外挂字幕                                                                          |
