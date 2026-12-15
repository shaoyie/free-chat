# 部署、升级和恢复

## 初始化与启动

在项目根目录运行。使用支持 Compose v2 的 Linux Docker 环境。应用镜像使用 Node 24，默认数据库镜像为 `mysql:8.4` Community，数据库仅连接内部网络，持久卷名为 Compose 项目前缀加 `_mysql`。首版单应用实例，无需单独的媒体目录。

```sh
node scripts/init.js
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:3080/health
```

初始化脚本为数据库应用用户、root 和服务器主密钥分别生成独立的随机值。只需执行一次，已有文件时拒绝覆盖。脚本还记录当前用户 UID/GID 供容器读取密钥。建议普通非 root 用户执行。如果管理员通过 root 初始化，检查运行用户对密钥文件的只读权限。切换主机时按目标机器调整 `APP_UID` 和 `APP_GID`，保证与密钥所有者一致。不要向其他用户开放读取权限。

[配置字段示例](../.env.example)只供参考。数据库初次初始化后直接修改环境变量不会更改库内密码。不要输出包含密码的完整 Compose 配置。更新应用可执行 `docker compose up -d --build --wait`。首版使用可重复运行的建表 SQL，升级有数据的数据库前先备份并检查版本变更。不要运行会删除持久卷的清理命令。

支持消息编辑和撤回的版本在应用启动时自动新建 `message_changes` 表，数据库账户需要建表权限。现有表和历史密文无需转换。更新后请刷新已打开的客户端，旧页面无法同步识别编辑与撤回。

## 手机和外网访问

浏览器需要安全上下文。默认只从宿主机 [localhost](http://localhost:3080) 访问。部署到手机可访问的域名时，在 `.env` 中将 `ORIGIN` 改成完整站点来源，如 `https://chat.example.org`，精确匹配端口、不带路径。将域名指向宿主机，在宿主机配置已安装的 Caddy 或等效 TLS 反向代理。Caddy 示例为

```caddyfile
chat.example.org {
    request_body {
        max_size 16MB
    }
    reverse_proxy 127.0.0.1:3080
}
```

代理需要允许 WebSocket 升级、保留浏览器 Origin、禁用 API 响应缓存和请求体日志。TLS 证书须受手机和电脑信任。修改配置后用 `docker compose up -d --wait` 应用。不要通过公网裸 HTTP 传输密钥。登录限流默认使用直连来源，反向代理后的登录可能共享每分钟 20 次的单接口额度，适合小群组。

预设开放注册。注册完所需账号后，将 `REGISTRATION=false` 写回 `.env` 并重新创建应用可关闭注册。邀请和私聊使用准确用户名，不提供账户目录。

## 备份

在权限受限的位置操作，快照包含密文、个人密钥封装、图片、贴纸、账户信息、会话记录等敏感数据。对备份再加密，并把服务器密钥与数据库快照分开保存。

```sh
umask 077
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump -u chat --single-transaction --hex-blob --no-tablespaces --set-gtid-purged=OFF chat' > chat-backup.sql
```

确认命令退出码为 0、快照非空且能在隔离环境还原。将 `.env` 和 `secrets/master` 单独备份到安全介质。切勿提交快照或密钥。每位用户仍需各自保存密保密码或恢复密钥。

## 在空环境恢复

使用兼容的应用及 MySQL 版本。先恢复原 `.env` 与 `secrets/master`，设置文件权限，确认使用新的空数据库卷。不要对已有生产库直接导入，转储文件可能会替换同名表。

```sh
docker compose up -d --wait db
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u chat chat' < chat-backup.sql
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u chat chat -e "DELETE FROM sessions"'
docker compose up -d --build --wait app
```

清除旧会话可以防止已经撤销的登录随快照恢复。使用测试账号重新登录，核对历史文字、图片、贴纸、私密搜索以及新消息收发。若主密钥校验失败，应恢复正确备份。不要移除验证值或尝试生成新主密钥替代。

## 启动排错

- 检查 `docker compose ps` 和 `docker compose logs --tail 50 app db`。登录提示来源不匹配时，核对地址栏协议、主机名和端口。
- 若连普通 Node 容器也报 `error loading seccomp filter ... errno 524`，需由宿主机管理员修复内核与 Docker 的容器隔离环境，或迁移到默认隔离可用的 Docker 主机。仓库内的部署配置保留 Docker 默认隔离策略。
