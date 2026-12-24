# 文档索引

这里放维护中的参考文档：当前实现、操作说明、部署与决策记录。带日期的审查、诊断和修复记录属于
版本快照，已移到 [归档目录](archive/README.md)，不再代表当前代码。

## 使用与机制

- [架构总览](architecture.zh-CN.md) — 进程、数据流、同步引擎、服务端与客户端结构
- [AI 工作手册](ai-handbook.zh-CN.md) — 改哪里、怎么跑、有哪些坑
- [播放器与房间使用说明](player-interactions.zh-CN.md) — 续播、换片、同步与常见困惑
- [播放同步与测量记录](playback-sync.zh-CN.md) — 时钟、纠偏、换片就绪与实测数据
- [缓冲时一起暂停](buffer-gate.zh-CN.md) — 单人/多人缓冲门控与超时
- [Emby 入口](emby.zh-CN.md) — 浏览器直连 Emby，服务端只同步状态
- [播放详情面板](player-stats.zh-CN.md) — 视频数据与统计项
- [画质增强、渲染倍率与运行边界](video-enhancement.zh-CN.md) — 档位、管线与设备边界
- [真人影视滤镜选型](upscale-for-live-action.zh-CN.md)
- [MP4 直链解析与排查](media-parsing.zh-CN.md)
- [房间语音](voice.zh-CN.md) — P2P mesh、TURN 与成本刹车
- [房间便签](room-notes.zh-CN.md) — 文字、共同进度、下次时间与发送确认
- [通知与预约提醒](notifications.zh-CN.md) — Web Push、站内通知、关注房间与提醒调度
- [小圈子社区功能](community.zh-CN.md) — 个人主页、关注房间、一起看过的人、举报与屏蔽、聚合指标
- [房间密码](room-password.zh-CN.md)
- [聊天历史、禁言与房主转移](room-chat-and-ownership.zh-CN.md)
- [自定义媒体格式](custom-media-format.md)
- [同步机制简述（上游）](synchronization.md)

## 部署、配置与运维

- [两种部署方式对照](deployment-options.zh-CN.md) — Docker/Node 与 Cloudflare 预览版
- [Cloudflare 免费额度与容量](cloudflare-quotas.zh-CN.md)
- [安全响应头与 CSP](security-headers.zh-CN.md)
- [配置说明](config.md) · [数据库](db.md) · [自托管部署](how-to-deploy.md) · [API](api.yaml)
- [Docker / Node.js 部署](deployment.zh-CN.md) · [Cloudflare 预览版部署](deployment-cloudflare.zh-CN.md) · [上游来源](upstream.md)

## 研究、对照与版本

- [UI 设计升级与五端操作审查](ui-design-and-client-audit.zh-CN.md) — Quiet Cinema 2.0 规范、6 项小组件蓝图与五端实测 11 项缺陷修复规格
- [UI 落地代码蓝图](ui-implementation-blueprint.zh-CN.md) — 11 项实机缺陷代码补丁、Quiet Cinema 2.0 样式与 6 项小组件 Vue 3 参考实现
- [平台 QoE 策略调研](platform-qoe-research.zh-CN.md)
- [开源 Web 播放器策略清单](player-strategy-research.zh-CN.md)
- [版本记录](version-notes.zh-CN.md)

## 历史

- [2026-12-13 项目审查与续接记录](archive/project-review-2026-12-13.zh-CN.md) — 本地改动、构建前后数据、UX 实测与待验证项
- [审查、验收与调研归档](archive/README.md) — 版本快照、证据、调研与修复记录
