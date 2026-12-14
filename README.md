# Free Chat

面向小型自托管群组的独立 Web 聊天室。Node.js 24、Fastify、Socket.IO、React、Vite、MySQL Community。界面支持简体中文和英文，桌面双栏，手机单栏。无需 Matrix 账户、动态验证码或在线旧设备。

- [安全设计和数据流](DESIGN.md)
- [Docker 部署、反向代理和备份恢复](docs/deployment.md)
- [第三方贴纸接入](docs/sticker-integration.md) · [可直接托管的示例包](examples/cats/pack.json)
- [验证记录和边界](docs/testing.md)

## 首次启动

使用 Docker Engine、Compose v2 和 Node.js 24。初始化脚本只用 Node 内置模块，无需在宿主机安装 npm 依赖。

```sh
node scripts/init.js
docker compose up -d --build --wait
docker compose ps
```

未装 Node 时可在项目目录用一次性容器替代第一条命令。

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/app" -w /app node:24-bookworm-slim node scripts/init.js
```

默认打开 [http://localhost:3080](http://localhost:3080)。请严格使用配置的地址。手机或其他电脑访问需要配置 HTTPS 和外部域名，详见部署文档。脚本生成的 `.env` 和 `secrets/master` 必须保留。重复部署只运行 Compose 命令。

## 开始聊天

1. 注册用户名、显示名和登录密码，另设独立密保密码。下载恢复密钥并妥善离线保存。服务器管理员不能替你恢复丢失的个人私钥。
2. 点击 **+**，输入对方的准确用户名即可发起私聊，对方可以离线。也可以创建公开或私密房间。用右上角 **…** 邀请成员、修改房间信息或管理权限。新成员仅可读取本次加入之后的记录。
3. 使用图片按钮、粘贴或拖放发送图片。桌面 Enter 发送，Shift + Enter 换行。手机使用发送按钮。支持 JPEG、PNG、WebP、GIF，输入限制 10 MiB、3200 万像素。客户端转成最长边 2560 像素的静态图片，动图聊天上传只发一帧。贴纸另支持动态资源。
4. 登录后打开私密会话，输入密保密码，或勾选使用恢复密钥。解锁只在当前标签页内有效。刷新页面或闲置 30 分钟后需再次解锁。可以手动锁定。
5. 会话右上角搜索当前会话，左侧搜索跨会话。全局搜索默认只查已加入的公开房间。私密搜索采用 **B2**，需显式勾选授权。点击结果定位原消息。扫描每批最多 200 条，点继续查询更早历史。
6. 设置中可以切换语言、改名、修改登录密码、使用旧密保密码或恢复密钥重新设置密保密码、退出其他登录。重设密保会生成新的恢复密钥，请保存新版。遗忘登录密码时首版没有邮件找回流程。

**隐私边界**　私密搜索会把相应会话的密钥版本临时交给服务端。掌握这些密钥的服务端可以解密对应版本下双方的全部消息，包括图片。普通聊天时密保密码和明文私钥留在浏览器。公开房间使用服务器托管密钥。仅在可信主机部署。

## 开发与测试

```sh
npm ci
npm test
npm run build
```

Node 服务直接提供 dist 静态文件。开发运行时需要可访问的独立测试 MySQL、初始化生成的密钥与配置。用 `DB_HOST`、`DB_PORT` 指向测试库，执行 `HTTP_PORT=3080 node --env-file=.env server/index.js`。Web 源文件变更后重新构建。不要把 MySQL 端口开放到公网。端到端与接口测试见验证记录。
