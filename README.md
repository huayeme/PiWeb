# PiWeb 安装与部署指南

## 环境要求

- **Node.js ≥ 22.19**（Linux `deploy.sh` 若检测到系统版本不足会自动在当前目录的 `runtime/` 下下载专用 Node.js）
- 现代浏览器（Chrome / Edge / Safari / Firefox）
- **GitHub CLI（`gh`，可选，无需登录）**：用于网页内一键升级时校验官方发布包的 Sigstore 签名

---

## 绿色单目录架构（一 App 一实例）

PiWeb 在 Windows 与 Linux 下采用**完全一致的绿色自包含模型**：

- **放在哪个目录，就以哪个目录为根**（不写死 `/opt/piweb`，不强制创建系统账号，不污染 `~/.pi`）。
- **每个目录就是一个完全独立的 PiWeb**：拥有自己的配置文件、数据、版本目录、进程锁和独立 Cookie；删目录即卸载；若需多开，复制或放到不同目录并设置不同端口即可互不干扰。

```text
<PiWeb 目录>/                       # 任意目录，例如 ~/PiWeb 或 D:\PiWeb
├── releases/                       # 托管部署或页面内升级后的历史只读版本（用于原子切换与回滚）
│   ├── release.0.2.0.xxxxxxxx/
│   └── release.0.3.0.yyyyyyyy/
├── current / current.json          # 当前生效版本指针
├── runtime/                        # (可选，Linux) 自动下载的专用 Node.js 运行时
├── piweb.config.json               # 唯一配置文件（host / port / workspaceDir）
└── data/                           # 6 个标准可写子目录（全平台统一）
    ├── config/                     # 站点密码与登录库、进程锁、schema 元数据、更新状态、外观、索引
    ├── sessions/                   # 会话记录
    ├── workspace/                  # 默认工作区（项目级提示词放这里的 AGENTS.md）
    ├── agent/                      # PI_CODING_AGENT_DIR（独立于 ~/.pi）：settings/models/auth/skills/extensions
    ├── .cache/                     # 本地语音识别模型缓存
    └── .tmp/                       # 临时上传与更新暂存目录
```

### 三层边界：PiWeb / Pi / 扩展

- **PiWeb 宿主**：只负责 Web 服务、站点安全认证、会话网关与页面内安全升级，不内置、不预装、不耦合任何具体扩展。
- **Pi 内核**：启动时自动将 `PI_CODING_AGENT_DIR` 固定到当前目录的 `data/agent/`，完全与宿主 `~/.pi` 隔离。
- **Pi 扩展**：由用户按 Pi 官方规范自行安装或放入 `data/agent/extensions/<name>/`，删目录即移除。

---

## Windows / 本机绿色运行

### 1. 获取代码并安装依赖

```powershell
git clone https://github.com/huayeme/PiWeb.git
cd PiWeb
npm.cmd ci
```

> 若在 PowerShell 中直接输入 `npm` 提示「禁止运行脚本」，使用 `npm.cmd` 即可（Linux / macOS 直接运行 `npm ci`）。

### 2. 启动（支持页面内一键升级与自动回滚）

```powershell
# Windows 推荐使用 start.cmd 或 npm.cmd start（自带托管监督器，支持页面内一键升级）
.\start.cmd
# 或
npm.cmd start
```

> Linux / macOS 非 systemd 环境同样可以运行 `./start.sh` 或 `npm start`。启动后终端会打印访问地址（默认 `http://127.0.0.1:5599`）和一次性安装码，详见「[首次进入](#首次进入)」。

### 3. 配置与绿色多开

如需修改监听地址、端口或默认工作区，可在当前目录创建 `piweb.config.json`（参考 [piweb.config.example.json](piweb.config.example.json)）：

| 字段 | 说明 | 默认值 |
| --- | --- | --- |
| `host` | 监听地址（仅本机访问保持 `127.0.0.1`） | `"127.0.0.1"` |
| `port` | 监听端口（`1`–`65535`） | `5599` |
| `workspaceDir` | 默认工作区目录（相对路径以 `data/` 为基准） | `"./workspace"` |

> 浏览器 Cookie 按 `data/` 绝对路径哈希自动隔离（`sid_<hash>` / `csrf_<hash>`），同一浏览器可同时登录多个目录/端口的 PiWeb 而互不串号。

---

## Linux 部署（绿色目录 + 用户级 systemd）

以**当前普通用户**身份（无需 `sudo`，不创建 `piweb` 账号，不要以 `root` 运行），直接在 PiWeb 所在目录执行：

```sh
bash deploy.sh
```

脚本会以当前目录为根（也可通过 `bash deploy.sh --root <目标目录>` 指定目录）完成：
- 安装只读发布快照到 `<目录>/releases/release.<version>.<id>/` 并原子切换 `current` / `current.json`；若系统 Node.js 不足 `22.19`，自动在 `<目录>/runtime/` 下载并校验专用 Node.js。
- 在 `~/.config/systemd/user/` 下为该目录生成按路径隔离的用户级服务 `piweb-<hash>.service`（多个绿色目录互不冲突）。
- 自动初始化 `<目录>/data/` 与 `piweb.config.json`，启动服务并完成本地 HTTP 验活；升级时若新版本验活失败，自动回滚到旧版本。

### 常用运维命令（systemd --user）

部署完成后终端会打印该目录对应的具体服务名 `piweb-<hash>.service`：

```sh
systemctl --user status piweb-<hash>.service          # 查看状态
systemctl --user restart piweb-<hash>.service         # 重启服务
journalctl --user -u piweb-<hash>.service -o cat -n 50 # 查看日志 / 获取首次安装码

# 如需退出 SSH 后继续后台运行并开机自启，执行一次：
loginctl enable-linger "$USER"
```

### 内存上限（cgroup v2）

在支持用户级 cgroup v2 内存委托的 systemd 环境中，可在「设置 → 高级 → 内存上限（MiB）」配置上限（如 `512`，`0` 表示不限制），重启服务后生效。若上限过低导致无法进入设置，删除 `<目录>/data/config/memory-limit` 后重启服务即可。

### 接入 HTTPS（Nginx 反向代理）

在对应域名的 **HTTPS** `server` 块内引入参考配置（端口按 `piweb.config.json` 调整）：

```nginx
include <PiWeb 目录>/current/deploy/nginx.conf;
```

模板采用 32 MiB 请求上限；流式响应由 PiWeb 禁用缓冲并发送心跳。经反代按真实 IP 限流时，须将 `CF-Connecting-IP` 覆盖为经验证的客户端地址并设置 `SIGNET_TRUSTED_PROXIES`。

---

## 页面内一键安全升级（Linux & Windows 通用）

在「设置 → 站点与安全 → 软件版本」点击「检查更新」，发现官方签名的新稳定版后即可点击「更新并重启」：

1. **严格验签**：通过 GitHub CLI（`gh attestation verify`，无需登录 GitHub 账号）校验发布包的 Sigstore 签名、官方仓库与构建工作流、Tag 与 Commit SHA，以及下载域名和精确文件大小。
2. **全用户态无特权**：无需 `root` 或特权更新通道；Linux 通过 `systemd-run --user` 在独立用户服务单元中执行升级，Windows / 非 systemd 环境通过绿色启动器（`start.cmd` / `start.sh`）优雅重启切换 `current.json`。
3. **快速复用与自动回滚**：依赖未变化时自动复用 `node_modules`；重启后自动进行本地 HTTP 验活，若新版启动失败或验活不通过，自动回滚至上一版本并保留数据。

> 升级前仍建议备份 `<目录>/data/`。如需在 Windows/Linux 启用站内验签升级，请先安装 [GitHub CLI](https://cli.github.com/)（`gh`，安装后即可，无需执行 `gh auth login`）。

---

## 首次进入

1. 从终端输出（或 Linux `journalctl --user -u piweb-<hash>.service -o cat`）获取**一次性安装码**，在网页设置站点密码（安装码 15 分钟内有效）。
2. 选择服务商和模型，填写 API Key，点击「测试并保存」（也可先跳过，稍后在「设置 → 模型与服务商」配置）。
3. 之后登录只需输入站点密码。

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
