# PiWeb 安装与配置指南

## 环境要求

- **Node.js ≥ 22.19**（Linux 生产脚本若检测到系统版本不足会自动下载专用 Node.js）
- 现代浏览器（Chrome / Edge / Safari / Firefox）

---

## Windows 安装与配置

Windows 下直接以当前登录用户身份运行，不做 Linux 生产部署中的专用系统账号隔离及 POSIX 目录/文件权限控制（`0600`/`0700` 等），按需在会话设置中通过工具权限控制即可。

### 1. 获取代码并安装依赖

在项目目录打开 **PowerShell** 或 **命令提示符（CMD）**：

```powershell
git clone https://github.com/huayeme/PiWeb.git
cd PiWeb
npm.cmd ci
```

> 若在 PowerShell 中直接输入 `npm` 提示「禁止运行脚本」，使用 `npm.cmd` 即可（或在 CMD 中直接运行 `npm ci`）。

### 2. 创建配置文件（推荐）

复制根目录下的 `piweb.config.example.json` 为 `piweb.config.json`：

```powershell
Copy-Item piweb.config.example.json piweb.config.json
```

按需编辑 `piweb.config.json`：

```json
{
  "host": "127.0.0.1",
  "port": 5599,
  "dataDir": "./data",
  "workspaceDir": "./workspace"
}
```

| 字段 | 说明 | 默认值 |
| --- | --- | --- |
| `host` | 监听地址（仅本机访问保持 `127.0.0.1`） | `"127.0.0.1"` |
| `port` | 监听端口（`1`–`65535`） | `5599` |
| `dataDir` | 实例数据目录（存放配置、会话、凭据、扩展等；支持相对路径或绝对路径） | `"./data"` |
| `workspaceDir` | 默认工作区目录（相对路径以 `dataDir` 为基准） | `"./workspace"` |

> 不创建 `piweb.config.json` 也可直接启动，程序会使用上述默认值；若配置文件存在但格式或端口非法，程序会直接报错并拒绝启动。

### 3. 启动服务

```powershell
node server.mjs
```

（也可以运行 `npm.cmd start`）

启动后终端会打印访问地址（如 `http://127.0.0.1:5599`）和首次使用的**一次性安装码**，接着按「[首次进入](#首次进入)」完成初始化。

### 4. Windows 下运行多个独立实例

把项目放到**不同目录**即可多开，每个实例拥有完全独立的配置、数据、会话、临时上传、语音缓存和浏览器登录 Cookie，互不干扰：

1. 将 PiWeb 复制（或分别 `git clone`）到不同目录，例如 `D:\PiWeb-A`、`D:\PiWeb-B`。
2. 在各自目录中分别执行 `npm.cmd ci`。
3. 在各自目录创建 `piweb.config.json`，设置**不同的 `port`**（例如 `5599` 和 `5600`）：
   - `D:\PiWeb-A\piweb.config.json`：`"port": 5599`
   - `D:\PiWeb-B\piweb.config.json`：`"port": 5600`
4. 在两个终端中分别运行 `node server.mjs`，在同一个浏览器直接分别打开 `http://127.0.0.1:5599` 和 `http://127.0.0.1:5600` 即可同时使用，登录态不会互相覆盖。
5. 若误配置了相同端口或相同 `dataDir`，程序会检测 `config/.piweb.lock` 和端口占用，直接输出中文报错并拒绝启动。

---

## Linux 安装与配置

### 方式 A：本机开发 / 单目录直接运行

```sh
git clone https://github.com/huayeme/PiWeb.git
cd PiWeb
npm ci
cp piweb.config.example.json piweb.config.json   # 可选，按需改端口与目录
npm start
```

打开 `http://127.0.0.1:5599`，按「[首次进入](#首次进入)」完成设置。Linux 本机多实例用法与 Windows 完全一致（不同目录 + 各自 `piweb.config.json` 设置不同 `port`）。

### 方式 B：Linux 生产部署（systemd）

在运行 systemd 的 Linux 服务器上，从 PiWeb **发布包**目录执行：

```sh
sudo bash deploy.sh
```

脚本会完成以下操作：
- 创建专用、无 sudo 权限的系统账号 `piweb`，安装到 `/opt/piweb`，安装依赖并启动验证 `piweb.service`。
- 若 `/usr/bin` 没有兼容的 Node.js（≥ 22.19）和 npm，脚本会在 x86-64 或 arm64 上下载并校验 PiWeb 专用的 Node.js，不修改系统 Node（需能访问 npm 仓库和 nodejs.org；缺少 `curl`、`rsync` 等工具时会在安装前提示）。
- 自动安装浏览器扩展的 Playwright、下载 Chromium 并试启动（需能访问 Playwright 下载源；若提示缺系统库，按 [Playwright 的系统依赖说明](https://playwright.dev/docs/browsers#install-system-dependencies)补齐后重试；脚本不会更改系统软件包）。升级时，主程序和浏览器扩展会复用当前版本中未变且兼容的依赖。
- 权限隔离：`piweb` 的家目录是私有可写的 `/opt/piweb/home/`，实例数据统一存放在 `/opt/piweb/data/`，与只读程序目录 `/opt/piweb/current/` 分开；安装根目录仍由 `root` 管理。使用服务账号登录的凭据可被 PiWeb 智能体访问，请使用专用、最小权限的凭据。

#### 常用运维命令（systemd）

```sh
sudo systemctl status piweb.service          # 查看运行状态
sudo systemctl restart piweb.service         # 重启服务
sudo journalctl -u piweb.service -o cat -n 50 # 查看日志 / 获取安装码
```

#### 内存上限（cgroup v2）

在支持 cgroup v2 内存控制的 systemd 部署中，可在「设置 → 高级 → 内存上限（MiB）」填写数值（如 `512`，`0` 表示不限制）。保存不会立即重启服务，在下次启动时生效（含浏览器等子进程，不单独限制交换空间）。若上限过低导致无法进入设置，可在服务器上删除 `/opt/piweb/data/config/memory-limit` 后重启 `piweb.service`。

#### 接入 HTTPS（Nginx 反向代理）

部署成功后 PiWeb 监听 `127.0.0.1:5599`。在对应域名的 **HTTPS** `server` 块内引入参考配置：

```nginx
include /opt/piweb/deploy/nginx.conf;
```

Nginx 不在同一台服务器上时，将 [deploy/nginx.conf](deploy/nginx.conf) 交给接入方并配置对应上游。模板采用 32 MiB 请求上限（与附件接口一致）；流式响应由 PiWeb 禁用缓冲并发送心跳，无需拉长 Nginx 读取超时。

登录限流默认按 TCP 对端 IP 计数；经反代时若需按真实 IP 限流，反代须将 `CF-Connecting-IP` 覆盖为经验证的客户端地址，并给 PiWeb 设置 `SIGNET_TRUSTED_PROXIES`（本机反代如 `127.0.0.1/32`）。生产服务始终使用 `Secure` Cookie，本机明文 HTTP 仅用于反代与验活。

---

## 首次进入

1. 从本机终端（或 Linux 生产环境 `sudo journalctl -u piweb.service -o cat`）获取**一次性安装码**，在网页设置站点密码（生产环境请打开 HTTPS 地址；安装码 15 分钟内有效，请勿公开日志）。
2. 选择服务商和模型，填写 API Key，点击「测试并保存」（会发一条短请求验证，可能计费）。也可点击「先跳过」，进入后在「设置 → 模型与服务商」中配置或添加自定义服务商。
3. 之后登录只需输入站点密码。可在「设置 → 站点与安全」修改密码（改密会让其他浏览器下线，当前浏览器保持登录），在「设置 → 账户」配置全局头像与名称。

> 语音输入支持最长 5 分钟录音；上传后在后台异步识别并通过 SSE 推送进度，模型单进程复用并在闲置 10 分钟后自动释放。

---

## 数据目录结构

每个实例的所有数据均存放在其 `dataDir` 下（本机默认 `./data/`；Linux 生产部署统一为 `/opt/piweb/data/`）：

| 路径 | 用途 |
| --- | --- |
| `piweb.config.json` | 本实例启动配置（端口、监听地址、数据与工作区路径，位于程序目录） |
| `data/config/` | 站点密码与登录库（`site-auth/signet.db`）、全局账户资料（`account.json`）、外观、工作区列表、会话索引/归档/星标 |
| `data/sessions/` | 所有会话聊天记录 |
| `data/agent/` | Pi 内核目录（`PI_CODING_AGENT_DIR`，独立于 `~/.pi`）：模型设置（`settings.json`）、自定义服务商（`models.json`）、凭据、系统提示词、`skills/` 以及**唯一的扩展目录 `extensions/`** |
| `data/workspace/` | 默认工作区目录（项目提示词存放在各工作区的 `AGENTS.md`） |
| `data/.cache/` / `data/.tmp/` | 本实例独立的语音模型缓存与临时上传目录 |

> 扩展按 Pi 官方规范统一存放在 `<dataDir>/agent/extensions/`，删掉对应子目录即可移除该扩展。本机开发如需启用仓库附带的默认扩展，可将根目录 `extensions/` 下的子目录复制到 `data/agent/extensions/`。

---

## 升级与备份（Linux 生产环境）

在「设置 → 站点与安全 → 软件版本」点击「检查更新」，发现有签名的新稳定版后可确认「更新并重启」。服务器会校验 GitHub 发布包签名、构建工作流和版本后再安装重启；若新版启动或验活失败会自动回滚到旧版。

站内更新仅支持 systemd 部署，需服务器安装 [GitHub CLI](https://github.com/cli/cli#installation)（`gh`，无需登录）；更新日志可通过 `sudo journalctl -u 'piweb-update@*.service'` 查看。通过验活的历史版本保留在 `/opt/piweb/releases/`。

> 回滚不回退运行数据。升级前请备份 `/opt/piweb/data/`（及 `/opt/piweb/home/`，若存在）。手工配置的同名 systemd 服务不会被脚本接管。

---

## 开发验证

```sh
npm run verify        # 完整校验（版本同步、脚本语法、CSS、全量测试、布局测试，与 CI 一致）
npm test              # 运行 test/ 下全量单测与集成测试
npm run check:css     # CSS 规范检查
npm run check:layout  # 浏览器布局回归测试
```
