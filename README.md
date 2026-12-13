# UnblockNeteaseMusic/server Docker 自动构建

基于上游 [UnblockNeteaseMusic/server](https://github.com/UnblockNeteaseMusic/server) 的轻量多阶段 Docker 构建与自动同步仓库。

## 相比上游 Dockerfile 的优化
- **内置增强音源 `qqext`**：在构建阶段自动注入 [providers/qqext.js](providers/qqext.js)，使用 QQ 音乐移动端无 Cookie 搜索 + 多路公开解析接口顺序兜底（5s 单接口超时、自动过滤试听片段与 Live/伴奏噪声、按 `ENABLE_FLAC` 控制 FLAC / 320k 音质），并默认排在音源首位。
- **多阶段独立构建**：在 `$BUILDPLATFORM` 上通过 `yarn build`（webpack）直接生成 `precompiled/`，再复制到干净的 `node:lts-alpine` 运行时，不携带 `node_modules`、源码或测试文件，且多架构构建无需 QEMU 模拟 webpack。
- **移除冗余依赖**：去掉了上游 `Dockerfile` 中已废弃的 `youtube-dl` 包，仅保留 `python3` + 最新 `yt-dlp`（也可通过 `--build-arg WITH_YTDLP=false` 进一步精简）。
- **单层精简与现代语法**：合并 `RUN` 层并使用标准 `ENV KEY=VALUE` 语法。

## 自动构建策略
- 每 6 小时检查一次上游最新 Release；发现新版本（或手动触发 / 更新本仓库 `Dockerfile`、`providers/`、`scripts/`）时，自动注入自定义音源并构建 `linux/amd64` 与 `linux/arm64` 双架构镜像推送到 GHCR。

## 拉取与运行

```bash
docker pull ghcr.io/gongzhq136/unblockneteasemusic:latest

docker run -d --name unblock-netease --restart unless-stopped \
  -p 8080:8080 -p 8081:8081 \
  -e FOLLOW_SOURCE_ORDER=true \
  -e ENABLE_FLAC=false \
  ghcr.io/gongzhq136/unblockneteasemusic:latest \
  -o qqext pyncmd kugou bodian migu
```

> 说明：默认音源顺序已调整为 `qqext pyncmd kugou bodian migu ytdlp`；开启 `FOLLOW_SOURCE_ORDER=true` 可按顺序命中即停，节省第三方接口额度；如需无损音质可将 `ENABLE_FLAC` 设为 `true`。
