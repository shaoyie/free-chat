# 接入第三方托管的贴纸

任何可提供静态 HTTPS 文件的主机都可以托管一个贴纸包。Free Chat 在管理员执行导入时获取清单和素材，浏览器展示分包、搜索和最近使用，不加载外站脚本。这里使用 Free Chat 的 JSON 清单，Element 的 Widget HTML 地址、Matrix 的 mxc 地址不能直接使用。

## 快速试用

在运行 Free Chat 的服务器上进入项目目录。下面的命令只为本次导入授权 GitHub 静态文件域名，无需改动 `.env` 或重启容器。它会把仓库示例写入当前数据库，包 ID 为 `cats`。如果已有同名第三方包，导入会覆盖该包的目录。

```sh
docker compose exec -T -e STICKER_ORIGINS=https://raw.githubusercontent.com app \
  node server/import.js \
  https://raw.githubusercontent.com/shaoyie/free-chat/1b016605e33dc297d14792e6f9121270ba33cf9d/examples/cats/pack.json
```

成功会输出 `cats 8`。重新打开贴纸面板即可看到第二个“小猫日常”，素材与内置包相同。接入自己的服务时，替换允许来源和清单地址。若图片使用独立的 CDN 域名，也将其加入允许来源。导入对所有账户生效，不会定时同步上游变更。

## 1. 托管文件

复制 [examples/cats](../examples/cats) 目录中的全部文件到允许你分发和缓存素材的静态站点，例如 `https://stickers.example.org/cats/`。确保 `pack.json` 和图片允许无 Cookie 的 GET，请直接提供最终地址。静态站点为 JSON、WebP 等返回相应的 Content-Type，不需要浏览器 CORS。以下是最小清单。

```json
{
  "version": 1,
  "id": "cats",
  "name": { "zh-CN": "小猫日常", "en": "Everyday cats" },
  "stickers": [
    {
      "id": "hello",
      "name": { "zh-CN": "你好", "en": "Hello" },
      "url": "hello.webp"
    }
  ]
}
```

- 包 ID 和贴纸 ID 使用 1–64 位小写英文字母、数字、下划线或连字符。包 ID 保留 `builtin`、`recent`。包内贴纸 ID 必须唯一。名称提供中英文两项，每项 1–60 字符。
- 清单不超过 128 KiB，每包含 1–80 张。图片地址支持相对于清单的路径，或完整的 HTTPS 地址。跨域素材需要单独添加允许来源。
- 支持 PNG、JPEG、WebP 和 GIF。单文件上限 2 MiB，解码像素总数 1600 万以内，宽度不超过 2048，高度含动画帧堆叠不超过 16384，最多 120 帧。建议透明 WebP，长边 256–512 像素。导入时转为 WebP，不接受 SVG 或 HTML。

## 2. 授权来源并导入

如需长期授权，在项目根目录的 `.env` 设置精确来源，来源由协议、主机和可选端口构成，不含路径或末尾斜杠。多个来源以英文逗号分隔。只授权可信站点。仅设置 `STICKER_ORIGINS` 不会自动导入贴纸，仍需对每个清单执行一次导入命令。

```dotenv
STICKER_ORIGINS=https://stickers.example.org,https://cdn.example.org
```

```sh
docker compose up -d --wait app
docker compose exec -T app node server/import.js https://stickers.example.org/cats/pack.json
```

仅有容器管理权限的部署者可以执行导入。成功会输出包 ID 和贴纸数量。重新打开贴纸面板，切换到新增分组并发送，另一端无需额外配置。

## 3. 更新和故障排查

- 更新清单或图片后重跑导入命令。相同包 ID 将整体替换目录，导入失败不会发布半个包。旧素材按内容摘要继续保留，历史消息不会因外站下线而失效。旧版本占用数据库空间，备份会包含这些素材。
- 若出现 Invalid sticker origin，检查每个 HTTPS 来源是否都已授权，以及修改环境后是否重新创建了 app 容器。域名需有公网 IPv4 地址。不会连接内网、回环或保留地址，也不会跟随重定向。
- 若出现 Unexpected sticker response，确认目标地址返回 HTTP 200，没有鉴权、重定向、反爬页面或失效证书。单次请求超时 12 秒。若素材无效，检查真实图片格式、像素、帧数及文件大小。
- 如已有 Element 贴纸包，将拥有使用权限的原始素材导出到静态主机，按示例生成清单。不要直接粘贴第三方网页脚本或附带访问凭据的私有地址。
