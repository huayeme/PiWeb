# PiWeb 部署与首次启动

## 本机开发

在 PiWeb 目录执行 `npm ci`，再运行 `npm start`（启动 `node server.mjs`，支持 Windows / macOS / Linux，需 Node.js ≥ 22.19）。打开 <http://127.0.0.1:5599>，从服务端终端获取一次性安装码，然后按下文「首次进入」完成设置。

### 配置文件与多实例运行

将项目放到不同目录即可运行多个完全独立的 PiWeb 实例。复制根目录下的 `piweb.config.example.json` 为 `piweb.config.json` 并修改配置即可（无需设置环境变量）：

```json
{
  "host": "127.0.0.1",
  "port": 5599,
  "dataDir": ".",
  "workspaceDir": "./workspace"
}
```

- 未创建 `piweb.config.json` 时按上述默认值启动；若端口或数据目录已被另一个实例占用，启动会直接给出明确报错并退出，不会互相覆盖数据。
- 每个实例的配置、数据、会话、临时上传、语音缓存与浏览器登录 Cookie 均按实例完全隔离，在同一浏览器直接用 `127.0.0.1:5599`、`127.0.0.1:5600` 同时登录也不会互相干扰。
- **Windows 权限说明**：Windows 下直接以当前登录用户身份运行，不做 Linux 生产部署中的专用系统账号隔离及 POSIX 目录/文件权限控制（`0600`/`0700` 等），按需在会话设置中通过工具权限控制即可。

## 生产部署

在运行 systemd 的 Linux 服务器上，从 PiWeb **发布包**目录执行：

```sh
sudo bash deploy.sh
```

脚本创建专用账号，安装到 `/opt/piweb`，安装依赖，启动并验证 `piweb.service`。如果 `/usr/bin` 没有兼容的 Node.js（≥ 22.19）和 npm，脚本会在 x86-64 或 arm64 上下载并校验 PiWeb 专用的 Node.js，不修改系统 Node。服务器需要能访问 npm 仓库；下载 Node 时也需访问 nodejs.org。若缺少 `curl`、`rsync` 等系统工具，脚本会在安装前报出缺项。

脚本也会安装浏览器扩展的 Playwright、下载 Chromium 并试启动，服务器需能访问 Playwright 的浏览器下载源。若试启动提示缺系统库，按 [Playwright 的系统依赖说明](https://playwright.dev/docs/browsers#install-system-dependencies)补齐后重试；脚本不会更改系统软件包。升级时，主程序和浏览器扩展分别复用当前发行版中未变且兼容的依赖，不必重新下载。

`piweb` 的家目录是私有可写的 `/opt/piweb/home/`，与工作区 `/opt/piweb/workspace/` 和程序目录 `/opt/piweb/current/` 分开；安装根目录仍由 root 管理。使用服务账号登录的凭据可被 PiWeb 智能体访问，请使用专用、最小权限的凭据。站内更新无需登录 GitHub。

在支持 cgroup v2 内存控制的 systemd 部署中，可在「设置 → 系统 → 内存上限」填写 MiB（如 `512`），`0` 表示不限制。保存不会重启服务；设置在下次启动时应用，包含 PiWeb 启动的浏览器等子进程，不单独限制交换空间。上限过低可能导致程序被系统终止。若因此无法进入设置，可在服务器上移除 `/opt/piweb/config/memory-limit` 后再重启 `piweb.service`。

语音输入可录制最长五分钟。上传完成后，识别在后台运行，弹窗通过 SSE 接收进度和结果；无需为推理延长反向代理超时。模型在单个识别进程内复用，闲置十分钟后释放。

## 接入 HTTPS

脚本成功后，PiWeb 监听 `127.0.0.1:5599`。在对应域名的 **HTTPS** `server` 块内引入参考配置：

```nginx
include /opt/piweb/deploy/nginx.conf;
```

Nginx 不在同一台服务器上时，把[参考配置](deploy/nginx.conf)交给接入方，并使用能访问 PiWeb 上游的接入方式。部署脚本不会修改代理、域名或证书。模板使用 32 MiB 的请求上限，与附件接口上限一致；流式响应由 PiWeb 禁用缓冲并发送心跳，无需把 Nginx 的读取超时改为一小时。

登录限流默认按 TCP 对端 IP 计数，经反代时共用反代地址。若需按真实 IP 限流，反代须将 `CF-Connecting-IP` 覆盖为经验证的客户端地址，并给 PiWeb 设置 `SIGNET_TRUSTED_PROXIES`（本机反代例如 `127.0.0.1/32`）。生产服务始终使用 `Secure` Cookie；生产环境的本机明文 HTTP 地址仅用于反代和验活。

## 首次进入

1. 从本机开发的服务端终端，或生产环境的 `sudo journalctl -u piweb.service -o cat` 输出中获取一次性安装码，在网页设置站点密码。生产环境请打开站点的 HTTPS 地址。安装码有效期为 15 分钟，不要公开含安装码的日志。
2. 选择服务商和模型，填写 API Key，点击「测试并保存」。测试会向模型发送一条短请求，可能计费。也可点击「先跳过」，稍后在设置的服务商账号区配置；已有模型凭据会保留。需要额外参数或 OAuth 的服务商，请在设置中配置。
3. 之后只需输入站点密码，无需注册或填写用户名。在「设置 → 站点安全」可改密或退出。改密会让其他浏览器退出，当前浏览器保持登录。

开发验证：`node --test test/site-setup.test.mjs`。

## 升级与备份

在「设置 → 软件更新」查看已安装版本，点击「检查更新」。发现有签名的新稳定版后，可确认「更新并重启」。服务器会验证 GitHub 发布包的签名、构建工作流和版本，再安装并重启。新版启动或验活失败时，会切回并重新启动旧版。

站内更新仅支持 systemd 部署，需要服务器安装近期版本的 [GitHub CLI](https://github.com/cli/cli#installation)（`gh`，无需登录）。旧版用户需先用支持站内更新的发布包手动运行一次 `sudo bash deploy.sh`。若未启用或暂时不可用，仍可从新发布包手动运行同一脚本。通过验活的版本保留在 `/opt/piweb/releases/`；更新日志可通过 `sudo journalctl -u 'piweb-update@*.service'` 查看。

从家目录仍为 `/opt/piweb` 的版本升级时，安装脚本只切换家目录，不复制旧账号配置，也不移动项目或应用数据。升级前请退出额外的 `piweb` 终端会话；若升级失败，脚本会还原服务和账号的旧家目录设置。

回滚不回退运行数据。升级前请安全备份 `config/`、`sessions/`、`workspace/`、`agent/` 和 `home/`（若存在），以保留站点密码、模型凭据、聊天数据和账号配置。版本自带的扩展源码会更新。手工配置的同名 systemd 服务不会被脚本接管。
