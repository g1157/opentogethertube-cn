# 部署配置

简体中文分支的构建、独立 18080 验收、同镜像切换 8080 和回退步骤见 [DEPLOYMENT.md](../docs/deployment.zh-CN.md)。

-   [next-compose.yml](next-compose.yml)：应用、PostgreSQL 和 Redis 的独立实例配置。
-   [next.Dockerfile](next.Dockerfile)：打包已经编译的应用与对应源码归档。
-   [.env.example](.env.example)：独立验收实例的参数示例，部署密钥留空。
-   [next-backup.sh](next-backup.sh)：PostgreSQL 备份脚本。
-   [relay-image.sh](relay-image.sh)：服务器拉不动 `ghcr.io` 时的镜像中转发布（本地导出 → 上传 → `docker load` → 跳过 pull 重建）。
-   [gatus/](gatus/)：Gatus 监控模板（域名解析、应用直连、公网入口、备用节点四条探针）。

其余 Fly、Ansible 和 Kubernetes 等配置保留自官方上游，供基础设施开发参考；本分支的 Compose
部署不使用其中的上游服务名称或发布目标。
