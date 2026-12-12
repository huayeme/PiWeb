# PiWeb 安装与部署指南

## 环境要求

- **Node.js ≥ 22.19**（Linux `deploy.sh` 若检测到系统版本不足会自动在安装根 `runtime/` 下下载专用 Node.js）
- 现代浏览器（Chrome / Edge / Safari / Firefox）

---

## 统一架构：程序（App）与实例（Instance）分离

PiWeb 在 Windows 与 Linux 下采用**完全一致的两层模型**：

1. **程序本体（App）**：无状态、只读，可多版本并存（`releases/<version>/` + `current` 指针），也可直接从源码目录运行。
2. **实例目录（Instance）**：自包含、位置无关，每个实例拥有独立的配置文件、会话、工作区、Pi 内核目录（`agent/`）、登录 Cookie 和进程锁，**多开无需复制代码或 `node_modules`**。

```text
<PIWEB_ROOT>/                       # Linux 生产: /opt/piweb     Windows / 本机开发: 项目目录
├── runtime/                        # (可选，Linux) 专用 Node.js 运行时
├── releases/                       # (可选，生产) 多个只读 App 版本
│   ├── release.0.2.0.xxxxxxxx/
│   └── release.0.3.0.xxxxxxxx/
├── current -> releases/...         # 默认 App 版本指针
└── instances/                      # 所有实例统一放在这里（互不干扰）
    ├── default/                    # 默认实例
    │   ├── piweb.config.json       # 该实例唯一启动配置（host / port / workspaceDir）
    │   ├── home/                   # (Linux systemd) 该实例私有的 $HOME
    │   └── data/                   # 6 个标准可写子目录（全平台统一）
    │       ├── config/             # 站点密码与登录库、实例锁、schema 元数据、外观、索引
    │       ├── sessions/           # 会话记录
    │       ├── workspace/          # 默认工作区（项目级提示词放这里的 AGENTS.md）
    │       ├── agent/              # PI_CODING_AGENT_DIR（独立于 ~/.pi）：settings/models/auth/skills/extensions
    │       ├── .cache/             # 本地语音识别模型缓存
    │       └── .tmp/               # 临时上传目录
    └── work/                       # 第二个独立实例（不同端口，完全隔离）
        ├── piweb.config.json
        └── data/
```

### 三层边界：PiWeb / Pi / 扩展

- **PiWeb 宿主**：只负责 Web 服务、站点安全认证、会话网关与实例运行，不内置、不预装、不耦合任何具体扩展。
- **Pi 内核**：启动时自动将 `PI_CODING_AGENT_DIR` 固定到实例的 `data/agent/`，完全与宿主 `~/.pi` 隔离。
- **Pi 扩展**：由用户按 Pi 官方规范自行安装或放入目标实例的 `data/agent/extensions/<name>/`，删目录即移除。

---

## Windows / 本机直接运行

### 1. 获取代码并安装依赖

```powershell
git clone https://github.com/huayeme/PiWeb.git
cd PiWeb
npm.cmd ci
```

> 若在 PowerShell 中直接输入 `npm` 提示「禁止运行脚本」，使用 `npm.cmd` 即可（Linux / macOS 直接运行 `npm ci`）。

### 2. 初始化并启动默认实例

```powershell
node cli.mjs init default --port 5599
node cli.mjs start default
```

也可以直接运行 `node server.mjs`（不传 `--instance` 时默认使用 `./instances/default`）。启动后终端会打印访问地址（如 `http://127.0.0.1:5599`）和一次性安装码，详见「[首次进入](#首次进入)」。

### 3. 单份代码多开独立实例

无需复制仓库或重复安装 `node_modules`，只需新增实例并指定不同端口：

```powershell
node cli.mjs init work --port 5600
node cli.mjs start work
node cli.mjs list
```

也可以将实例目录放在任意路径：

```powershell
node cli.mjs init D:\PiWebData\team --port 5601
node server.mjs --instance D:\PiWebData\team
```

每个实例的配置文件位于 `<instance>/piweb.config.json`（参考 [piweb.config.example.json](piweb.config.example.json)）：

| 字段 | 说明 | 默认值 |
| --- | --- | --- |
| `host` | 监听地址（仅本机访问保持 `127.0.0.1`） | `"127.0.0.1"` |
| `port` | 监听端口（`1`–`65535`） | `5599` |
| `workspaceDir` | 默认工作区目录（相对路径以实例 `data/` 为基准） | `"./workspace"` |

> 浏览器 Cookie 按实例 `data/` 绝对路径哈希自动隔离（`sid_<hash>` / `csrf_<hash>`），同一浏览器可同时登录多个端口实例而互不覆盖。

---

## Linux 生产部署（systemd 多实例）

在运行 systemd 的 Linux 服务器上，从 PiWeb 发布包目录执行：

```sh
sudo bash deploy.sh
```

脚本会完成：
- 安装到 `/opt/piweb/releases/release.<version>.<id>/` 并切换 `/opt/piweb/current` 软链；若 `/usr/bin/node` 不足 `22.19`，自动在 `/opt/piweb/runtime/` 下载并校验专用 Node.js。
- 创建无 sudo 权限的系统账号 `piweb` 及模板服务 `/etc/systemd/system/piweb@.service`。
- 首次安装自动初始化 `/opt/piweb/instances/default/` 并启动验活 `piweb@default.service`。
- 升级时仅重启当前活跃且未锁定版本的 `piweb@*.service` 实例并逐一验活；若任意实例验活失败，自动回滚到旧版本。

### Linux 多实例与多版本管理

```sh
# 1. 创建并启动第二个独立实例（默认复用 piweb 账号，数据/端口/内存上限独立）
sudo bash /opt/piweb/deploy.sh instance create work --port 5600

# 如需文件系统级强隔离，可为实例指定专属系统账号（自动创建 0700 目录与 systemd drop-in）
sudo bash /opt/piweb/deploy.sh instance create finance --port 5601 --user piweb-finance

# 2. 查看所有实例及其跟踪的版本与运行状态
sudo bash /opt/piweb/deploy.sh instance list

# 3. 将单个实例锁定到特定历史版本（灰度验证或老版本保留），后续升级 current 不会影响它
sudo bash /opt/piweb/deploy.sh instance pin work release.0.2.0.xxxxxxxx

# 解除锁定，恢复跟随 current
sudo bash /opt/piweb/deploy.sh instance pin work current
```

### 常用运维命令（systemd）

```sh
sudo systemctl status piweb@default.service          # 查看实例状态
sudo systemctl restart piweb@default.service         # 重启实例
sudo journalctl -u piweb@default.service -o cat -n 50 # 查看日志 / 获取首次安装码
```

### 内存上限（cgroup v2）

在支持 cgroup v2 内存控制的 systemd 部署中，可在「设置 → 高级 → 内存上限（MiB）」为每个实例独立配置上限（如 `512`，`0` 表示不限制），重启该实例后生效。若上限过低导致无法进入设置，删除 `/opt/piweb/instances/<name>/data/config/memory-limit` 后重启对应实例即可。

### 接入 HTTPS（Nginx 反向代理）

在对应域名的 **HTTPS** `server` 块内引入参考配置：

```nginx
include /opt/piweb/deploy/nginx.conf;
```

多实例时为不同域名或上游指向对应实例端口即可。模板采用 32 MiB 请求上限；流式响应由 PiWeb 禁用缓冲并发送心跳。经反代按真实 IP 限流时，须将 `CF-Connecting-IP` 覆盖为经验证的客户端地址并设置 `SIGNET_TRUSTED_PROXIES`。

---

## 多 App 版本 / 多 App 位置安全护栏

当同一台机器同时存在多个 App 版本（如 `releases/v0.2.0` 与 `releases/v0.3.0`）或多个 App 位置（如生产 `/opt/piweb` 与本地开发源码目录）时，以下机制保证互不破坏：

1. **显式绑定启动**：任意 App 均通过 `node <app>/server.mjs --instance <instance-dir>` 驱动目标实例，App 本身完全无状态且不硬编码安装根目录。
2. **跨 App 实例锁**：`data/config/.piweb.lock` 记录持有锁的 `pid`、`appDir` 与 `appVersion`，防止不同位置的 App 并发启动同一个实例。
3. **数据 Schema 护栏**：`data/config/instance-meta.json` 记录 `schemaVersion`；若旧版 App 试图打开新版升级过的实例数据，程序会直接报错拒绝启动，避免静默损坏数据。
4. **独立登录态**：浏览器 Cookie 名称绑定实例 `dataDir` 哈希，跨端口同时使用不串号。

---

## 首次进入

1. 从终端输出（或 Linux 生产环境 `sudo journalctl -u piweb@default.service -o cat`）获取**一次性安装码**，在网页设置站点密码（安装码 15 分钟内有效）。
2. 选择服务商和模型，填写 API Key，点击「测试并保存」（也可先跳过，稍后在「设置 → 模型与服务商」配置）。
3. 之后登录只需输入站点密码；可在「设置 → 站点与安全 → 软件版本」中检查是否有新稳定版发布。

---

## 开发验证

```sh
npm run verify        # 完整校验（版本同步、脚本语法、CSS、架构边界、类型检查、全量测试、布局测试）
npm test              # 运行 test/ 下全量单测与集成测试
npm run check:arch    # 架构与边界规则检查
npm run check:types   # JSDoc / TypeScript 静态检查
npm run check:css     # CSS 规范检查
npm run check:layout  # 浏览器布局回归测试（需先执行 npx playwright install chromium）
```
