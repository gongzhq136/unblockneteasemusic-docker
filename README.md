# UnblockNeteaseMusic/server Docker 自动构建

基于上游 [UnblockNeteaseMusic/server](https://github.com/UnblockNeteaseMusic/server) 的轻量多阶段 Docker 构建与自动同步仓库。

## 相比上游 Dockerfile 的优化
- **多阶段独立构建**：在 `$BUILDPLATFORM` 上通过 `yarn build`（webpack）直接生成 `precompiled/`，再复制到干净的 `node:lts-alpine` 运行时，不携带 `node_modules`、源码或测试文件，且多架构构建无需 QEMU 模拟 webpack。
- **移除冗余依赖**：去掉了上游 `Dockerfile` 中已废弃的 `youtube-dl` 包，仅保留 `python3` + 最新 `yt-dlp`（也可通过 `--build-arg WITH_YTDLP=false` 进一步精简）。
- **单层精简与现代语法**：合并 `RUN` 层并使用标准 `ENV KEY=VALUE` 语法。

## 自动构建策略
- 每 6 小时检查一次上游最新 Release；发现新版本（或手动触发 / 更新本仓库 `Dockerfile`）时，自动构建 `linux/amd64` 与 `linux/arm64` 双架构镜像并推送到 GHCR。

## 拉取与运行

```bash
docker pull ghcr.io/gongzhq136/unblockneteasemusic:latest

docker run -d --name unblock-netease --restart unless-stopped \
  -p 8080:8080 -p 8081:8081 \
  ghcr.io/gongzhq136/unblockneteasemusic:latest
```
