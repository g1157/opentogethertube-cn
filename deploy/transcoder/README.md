# 独立媒体转封装 / 转码网关（可选外挂）

本目录提供一个零外部依赖（Node.js 24 + FFmpeg）的独立 HLS 转封装/转码网关，供 OpenTogetherTube 用户在**自己的大带宽服务器**上自建，并在前端 Emby 弹窗中手动填写网关地址使用。

> OpenTogetherTube 主程序不内置任何第三方或个人转码地址；只有用户在浏览器中主动填写自己的网关地址时才会调用。

## 特性

-   **极速转封装（`remux`）**：H.264 → MPEG-TS / HEVC → fMP4（`hvc1`），视频流零重编码，仅将音频转为 AAC，大幅提升 iPhone/iPad Safari、Firefox 与非 MP4 容器（MKV）兼容性。
-   **全兼容转码（`transcode`）**：实时转为 H.264（`yuv420p`）+ AAC MPEG-TS，全浏览器通吃。
-   **按需 VOD HLS + 随机拖动（Seek）**：立即返回完整时长的 VOD `.m3u8`，拖动进度条时自动从目标分片启动 FFmpeg。
-   **可选字幕代理**：自动缓存所选 ASS/VTT 字幕并随网关域返回，避免 Emby 令牌或直连不通导致部分房间成员无法加载字幕。
-   **安全边界**：支持可选 `TRANSCODER_TOKEN` 鉴权、拒绝内网/回环/元数据 IP（SSRF 防护）、并发 worker 限制与空闲自动清理。

## 快速部署

```bash
cp -r deploy/transcoder ~/ott-transcoder
cd ~/ott-transcoder
cat > .env <<'EOF'
PUBLIC_BASE_URL=https://transcode.example.com
TRANSCODER_TOKEN=replace-with-a-random-secret
MAX_WORKERS=2
EOF
docker compose up -d --build
```

再用 Caddy / Nginx 为 `127.0.0.1:8095` 配置 HTTPS 反向代理即可（Caddy 示例见 `Caddyfile.example`）。
