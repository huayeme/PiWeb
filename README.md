# PiWeb 安装与部署指南

## 环境要求

- **Node.js ≥ 22.19**（Linux 执行 `bash deploy.sh` 时若系统版本不足，会自动在当前目录的 `runtime/` 下下载并校验专用 Node.js）
- 现代浏览器（Chrome / Edge / Safari / Firefox）
- **GitHub CLI（`gh`，可选，无需登录）**：用于页面内一键升级时校验官方发布包的 Sigstore 签名

---

## 绿色单目录架构（一 App 一实例）

PiWeb 在 Windows 与 Linux 下采用**完全一致的绿色自包含模型**：

- **放在哪个目录，就以哪个目录为根**（不写死 `/opt/piweb`，不要求 `sudo`/管理员权限，不创建系统账号，不污染 `~/.pi`）。
- **每个目录就是一个完全独立的 PiWeb**：拥有自己的配置文件、数据、版本快照、进程锁、持久化托管服务和独立 Cookie；卸载服务后删目录即可彻底清理；多开只需放到不同目录并配置不同端口。

```text
<PiWeb 目录>/                       # 任意目录，例如 ~/PiWeb 或 D:\PiWeb
├── releases/                       # 历史只读版本快照（用于原子切换与自动回滚，默认保留最近 3 版）
│   ├── release.0.2.0.xxxxxxxx/
│   └── release.0.3.0.yyyyyyyy/
├── .piweb-run/                     # 安装目录的部署锁和后台控制文件
├── current.json                    # 唯一权威激活清单（记录当前 release 与托管 backend）
├── current                         # (可选，Linux/macOS) 供 Nginx 反代引用的派生软链
├── runtime/                        # (可选，Linux) 自动下载的专用 Node.js 运行时
├── piweb.config.json               # 唯一部署配置文件
└── data/                           # 7 个标准可写子目录（全平台统一）
    ├── config/                     # 持久化配置：站点登录库、schema 元数据、外观、索引
    ├── run/                        # 易失运行态：服务进程锁、更新状态、服务日志
    ├── sessions/                   # 会话记录
    ├── workspace/                  # 默认工作区（项目级提示词放这里的 AGENTS.md）
    ├── agent/                      # PI_CODING_AGENT_DIR（独立于 ~/.pi）：settings/models/auth/skills/extensions
    ├── .cache/                     # 本地语音识别模型缓存
    └── .tmp/                       # 临时上传与更新暂存目录
```

### 三层边界：PiWeb / Pi / 扩展

- **PiWeb 宿主**：只负责 Web 服务、站点安全认证、会话网关与持久化托管/安全升级，不内置、不预装、不耦合任何具体扩展。
- **Pi 内核**：启动时自动将 `PI_CODING_AGENT_DIR` 固定到当前目录的 `data/agent/`，完全与宿主 `~/.pi` 隔离。
- **Pi 扩展**：由用户按 Pi 官方规范安装。Pi CLI 随附的 Code Mode、Tool Search 和 MCP 需要单独配置后才会出现在 PiWeb 会话中。网页支持扩展工具和命令。依赖终端界面或直接切换会话的扩展功能需要在 Pi CLI 中使用。

---

## 唯一部署安装入口（全平台持久化后台托管）

无需 `sudo` 或管理员权限，进入 PiWeb 目录执行唯一部署入口即可完成依赖安装、版本快照、目录初始化，并自动进入**持久化后台托管**：

### 获取代码

```sh
git clone https://github.com/huayeme/PiWeb.git
cd PiWeb
```

### 一键部署 / 更新（三选一，底层完全一致）

```powershell
# Windows
.\deploy.cmd
```

```sh
# Linux / macOS（Linux 下若系统 Node < 22.19 会自动下载专用运行时）
bash deploy.sh
```

```sh
# 已有 Node.js >= 22.19 时，全平台通用
node deploy.mjs
```

> 安装目录由启动脚本所在位置确定。部署前可将示例文件复制为该目录的 `piweb.config.json`，然后编辑设置。

### 各平台持久化托管机制

| 平台 | 后台托管方式 | 开机自启 | 日志查看 |
| --- | --- | --- | --- |
| **Linux（systemd）** | 用户级 `systemd --user`（`piweb-<hash>.service`），崩溃自动重启 | `systemctl --user enable`（退出 SSH 保活需执行一次 `loginctl enable-linger "$USER"`） | `journalctl --user -u piweb-<hash>.service -o cat -n 50` |
| **Windows** | 无黑框后台持久化托管进程，崩溃自动退避重启 | 自动写入当前用户启动项 `HKCU\...\Run\PiWeb-<hash>`（指向 `.piweb-run\autostart.ps1`，无需管理员权限） | `<PiWeb 目录>\data\run\piweb.log` |
| **macOS** | 后台持久化托管进程，崩溃自动退避重启 | 自动写入当前用户 `~/Library/LaunchAgents/com.piweb.<hash>.plist` | `<PiWeb 目录>/data/run/piweb.log` |
| **无 systemd Linux** | 后台持久化托管进程，崩溃自动退避重启 | — | `<PiWeb 目录>/data/run/piweb.log` |

### 统一运维命令（全平台一致）

```sh
node deploy.mjs --status      # 查看运行状态、生效版本、访问地址与日志位置
node deploy.mjs --restart     # 重启后台服务
node deploy.mjs --stop        # 停止后台服务
node deploy.mjs --uninstall   # 停止服务并移除自启注册（保留配置的数据目录）
```

> Windows 上也可以用 `.\deploy.cmd --status` / `--restart` / `--stop` / `--uninstall`，Linux/macOS 上同样支持 `bash deploy.sh --status` 等参数。

---

## 配置与绿色多开

部署、启动和运维统一读取安装目录中的 `piweb.config.json`。首次部署缺少文件时会生成默认配置。修改设置请编辑 `<PiWeb 目录>/piweb.config.json`（参考 [piweb.config.example.json](piweb.config.example.json)）后执行 `node deploy.mjs --restart`：

| 字段 | 说明 | 默认值 |
| --- | --- | --- |
| `host` | 监听地址（仅本机访问保持 `127.0.0.1`） | `"127.0.0.1"` |
| `port` | 监听端口（`1`–`65535`） | `5599` |
| `dataDir` | 运行数据目录（相对路径以 `<PiWeb 目录>` 为基准，也可填绝对路径挂到独立数据盘） | `"./data"` |
| `workspaceDir` | 默认工作区目录（相对路径以 `dataDir` 为基准） | `"./workspace"` |
| `backend` | 托管方式，可选 `auto`、`systemd` 或 `managed` | `"auto"` |
| `autostart` | 是否注册登录自启 | `true` |
| `trace` | 是否开启后端调试日志 | `false` |
| `secureCookies` | 是否始终为站点 Cookie 添加 Secure 属性 | `false` |
| `trustedProxies` | 受信任的 IPv4 反向代理地址或 CIDR 列表 | `[]` |
| `memoryLimitMiB` | Linux 用户级 systemd 下的内存上限，`0` 表示不限 | `0` |

切换已安装的托管方式时，先运行 `node deploy.mjs --uninstall` 移除原服务，再编辑 `backend` 并重新部署。修改 `autostart` 后重新部署以更新系统自启注册。

> 浏览器 Cookie 按 `data/` 绝对路径哈希自动隔离（`sid_<hash>` / `csrf_<hash>`），同一浏览器可同时登录多个目录/端口的 PiWeb 而互不串号。

### 网页和 Pi 的配置文件

PiWeb 自有设置保存到各自所属的文件。以下数据路径以配置中的 `dataDir` 为基准。

| 配置 | 文件 |
| --- | --- |
| 主题、聊天样式 | `config/appearance.json` |
| 网页个人资料（名称、头像和头像显示偏好） | `config/account.json` |
| 输入方式、思考显示、工具面板默认状态、是否默认读取上级提示词 | `config/PiWeb.json` |
| 工作区登记、名称和单独指定的提示词读取方式 | `config/directories.json` |
| 网页设置中的 Pi 用户级默认值 | `agent/settings.json` |
| 等待运行任务结束的 Pi 设置 | `config/pending-pi-settings.json` |
| 全局和各工作区的技能、扩展开关与网页信任决定 | `config/pi-resources.json` |
| Pi 的系统提示词 | `agent/SYSTEM.md` |
| 服务商和模型定义 | `agent/models.json` |
| 网页登录获取的服务商凭据 | `agent/auth.json` |

侧栏的展开与收起、工作区选择列表中的隐藏记录，都只在当前标签页生效，刷新后恢复默认。
「历史管理」按页显示当前工作区的归档。批量归档按当前工作区的全部会话计算，跳过星标和仍在运行的会话。多个标签页提交语音转写时会按提交顺序排队，可以取消排队中或正在识别的任务。
不同路径指向同一个真实目录时，PiWeb 只登记一个工作区。网页链接使用工作区 ID。

当前数据结构需要一个全新的实例数据目录。已有的其他版本数据目录可以保留，在 `piweb.config.json` 中将 `dataDir` 指向新目录后部署。

网页「设置」里的 Pi 项目是当前实例的全局默认值。缓存预热只读取实例设置，空闲预热也可能产生服务商费用。工作区里的 Pi 原生设置放在该项目的 `.pi/settings.json`，项目说明可放在 `AGENTS.md`。会话里的模型、思考级别和可用工具通过 Pi 管理，AI 身份和角色提示词由 PiWeb 保存。手动选定的模型不可用时，会保留会话并提示重新选择。自动模式允许 Pi 恢复会话的历史模型。重试一条历史消息使用当前会话的模型、思考级别和工具组合。从历史创建新会话时，Pi 从选中的历史节点恢复可用配置。会话工具选择控制模型可见的工具声明，扩展的按需调用规则仍由 Pi 管理。

在「工作区设置 → 项目提示词」可以选择「跟随全局」「开启」或「关闭」读取上级目录提示词。PiWeb 按工作区保存这项覆盖，下次发送消息时使用新值。此选项控制哪些文件进入默认对话上下文。保存项目提示词会写入界面显示的项目文件，读取该文件的子工作区也会使用新内容。界面偏好即时生效。Pi 运行设置可以先保存，待运行任务结束后应用。

Pi 负责合并用户级和已信任的项目级设置，并按原生顺序读取系统提示词和追加提示词。全局「扩展与技能」管理实例资源，「工作区设置 → 扩展与技能」管理当前项目的资源和信任决定，并显示生效配置及其来源。工作区可以停用继承的实例资源。重载、停用和信任变更会让受影响会话在空闲后释放旧运行环境，下次访问时按新配置加载。可以删除当前范围内的独立资源文件，也可以通过 Pi 卸载当前范围已配置的包。`auth.json` 保存的凭据优先于 `models.json` 中的 `apiKey`。浏览器标签页仍保留会话滚动位置。

### 内存上限（Linux cgroup v2）

在支持用户级 cgroup v2 内存委托的 Linux systemd 环境中，可在「设置 → 高级 → 内存上限（MiB）」配置上限（如 `512`，`0` 表示不限制），重启服务后生效。若上限过低导致无法进入设置，将配置文件中的 `memoryLimitMiB` 改为 `0` 后重启服务即可。

### 接入 HTTPS（Nginx 反向代理）

在对应域名的 **HTTPS** `server` 块内引入参考配置（端口按 `piweb.config.json` 调整）：

```nginx
include <PiWeb 目录>/current/deploy/nginx.conf;
```

模板采用 32 MiB 请求上限；流式响应由 PiWeb 禁用缓冲并发送心跳。经反代按真实 IP 限流时，须将 `CF-Connecting-IP` 覆盖为经验证的客户端地址并在配置文件中填写 `trustedProxies`。

---

## 页面内一键安全升级（全平台统一）

在「设置 → 站点与安全 → 软件版本」点击「检查更新」，发现官方签名的新稳定版后即可点击「更新并重启」。

如果仍有对话、语音转写、上传、服务商登录或配置写入等操作在进行，网页会显示等待状态。PiWeb 等这些操作完成再开始更新，从开始更新到重启完成会暂停接收新任务。

1. **严格验签**：通过 GitHub CLI（`gh attestation verify`，无需登录 GitHub 账号）校验发布包的 Sigstore 签名、官方仓库与构建工作流、Tag 与 Commit SHA，以及下载域名和精确文件大小。
2. **统一部署引擎**：验证通过并解压后，脱离当前服务进程直接调用新版本内置的 `deploy.mjs` 完成升级（Linux 经 `systemd-run --user` 在独立用户单元执行，Windows 经脱离子进程执行），与首次部署走完全一致的事务路径。
3. **依赖复用、自动回滚与清理**：依赖未变化时自动复用 `node_modules`；重启后自动完成本地 HTTP 验活，若失败自动回滚至上一版本并保留数据；升级成功后自动清理多余的历史版本（默认保留最近 3 个版本）。

> 升级前仍建议备份 `<目录>/data/`。如需启用站内验签升级，请先安装 [GitHub CLI](https://cli.github.com/)（`gh`，安装后即可，无需执行 `gh auth login`）。

---

## 首次进入

1. 首次部署完成后，从终端输出（或日志文件 / `journalctl --user -u piweb-<hash>.service -o cat`）获取**一次性安装码**，打开访问地址（默认 `http://127.0.0.1:5599`）设置站点密码（安装码 15 分钟内有效）。
2. 选择服务商和模型，填写 API Key，点击「测试并保存」（也可先跳过，稍后在「设置 → 模型与服务商」配置）。
3. 之后登录只需输入站点密码。

---

## 开发与验证

```sh
npm ci                # 安装开发与测试依赖
npm run dev           # 前台直启调试服务（不注册托管，不启用站内升级）
npm run verify        # 完整校验（版本同步、包清单、脚本语法、CSS、架构边界、类型检查、全量测试、布局测试）
npm test              # 运行 test/ 下全量单测与集成测试
npm run check:arch    # 架构与边界规则检查
npm run check:types   # JSDoc / TypeScript 静态检查
npm run check:css     # CSS 规范检查
npm run check:layout  # 浏览器布局回归测试（需先执行 npx playwright install chromium）
```
