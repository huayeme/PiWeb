# PiWeb

PiWeb 是一个可自托管的个人 AI 工作台。它使用 Pi 执行任务，让你在电脑或手机的浏览器里和 Agent 对话、发送资料、查看运行状态，并继续之前的工作。

## 主要功能

- **对话** · 支持流式回复、停止生成和展开工具执行详情。任务运行时可以发送纯文本补充指令。若断网后无法确认补充指令是否送达，可以保留文字或丢弃本地记录。网页不会自动重发，也无法撤回 Pi 已收到的指令。切换对话或关闭网页不会发出停止请求，重新连接时可查看进度。
- **输入与成果** · 粘贴或拖入图片，选择文件上传，使用语音转文字。回复中的图片和文件可以查看或下载。
- **工作区与会话** · 在服务端目录之间切换，管理会话历史、星标和归档。可从一条消息新开独立对话，两个会话继续使用同一个工作目录。修改提问会将历史内容放入新对话的输入框。
- **重新生成** · 只有能确认网页提交的普通纯文本与 Pi 保存的内容一致时，才会在新对话中自动发送一次。旧记录、含图片的提问、补充指令和经过扩展改写的消息需要手动检查后发送。重做可能再次调用工具并产生费用，原工作目录的文件不会回滚。
- **模型与扩展** · 连接 Pi 支持的服务商，在对话中切换模型。Pi 负责加载项目指令、技能和扩展，PiWeb 支持可在网页中运行的扩展工具与命令。

## 安装

支持 Windows、macOS 和 Linux，使用现代浏览器访问。部署需要 Node.js 22.19 或更新版本，以及 npm。Linux x64 和 arm64 上的 `deploy.sh` 可在缺少合适版本时为当前安装下载 Node.js。

```sh
git clone https://github.com/huayeme/PiWeb.git
cd PiWeb
```

在 Windows PowerShell 中部署。

```powershell
.\deploy.cmd
```

在 macOS 或 Linux 上部署。

```sh
bash deploy.sh
```

也可以在任意平台运行 `node deploy.mjs`。部署脚本会安装依赖、初始化实例目录并启动后台服务。

### 首次登录

1. 打开 [http://127.0.0.1:5599](http://127.0.0.1:5599)。自定义地址可用 `node deploy.mjs --status` 查看。
2. 从部署终端复制一次性安装码，设置站点密码。未设置密码时，重启服务会生成新码，可以在服务日志中查看。
3. 选择服务商和模型，验证 API Key。也可先跳过，登录后在 **设置 → 服务商账号** 中添加。
4. 在侧栏选择工作区并新建对话。用顶部菜单切换当前模型，或用 `/thinking` 调整当前会话的思考等级。

## 配置与数据

安装目录中的 `piweb.config.json` 会在首次启动时生成。可参考 [示例配置](piweb.config.example.json)。

| 字段 | 默认值 | 影响范围 |
| --- | --- | --- |
| `host`、`port` | `127.0.0.1`、`5599` | Web 服务监听地址和端口 |
| `dataDir` | `./data` | 实例数据目录。相对路径以安装目录为基准 |
| `workspaceDir` | `./workspace` | 默认工作目录。相对路径以 `dataDir` 为基准 |
| `backend` | `auto` | 后台托管方式。可选 `auto`、`systemd` 或 `managed` |
| `autostart` | `true` | 是否注册系统自启 |
| `trace` | `false` | 是否输出详细服务日志 |
| `secureCookies`、`trustedProxies` | `false`、`[]` | HTTPS Cookie 和受信任代理配置 |
| `memoryLimitMiB` | `0` | Linux systemd 后端的内存上限，`0` 表示不限 |

- **PiWeb 实例** · 站点登录、主题、文字大小、语音入口、工作区登记和会话管理数据在 `<dataDir>/config/`，会话记录在 `<dataDir>/sessions/`。
- **Pi 实例** · 在 **设置 → 服务商账号** 中选择新对话默认模型。受信任项目中的原生设置可以覆盖该默认值。默认模型、模型定义、凭据和实例级资源由 Pi 读取，位于 `<dataDir>/agent/`。PiWeb 为每个实例设置独立的 Pi 配置目录。
- **工作区** · 项目指令可写入工作目录的 `AGENTS.md`，Pi 项目设置放在项目的 `.pi/settings.json`。工作区的信任状态可在网页中调整。修改扩展或技能后，可在对话中用 `/reload` 请求重新加载当前工作区的资源。
- **当前会话** · 顶部模型菜单和 `/thinking` 修改当前对话。Pi 的实例默认值在 `<dataDir>/agent/settings.json` 中配置。
- **当前标签页** · 未发送的文字、引用和附件引用按会话保存在浏览器的 `sessionStorage`。它们不会同步到其他设备。关闭标签页或退出登录会清除本地草稿。存储空间不足或附件未就绪时，刷新后可能需要重新添加附件。选择文件时就可能开始上传，发送消息后才会交给 Agent。
- **尚无 Pi 历史的会话** · PiWeb 在服务端保存恢复会话需要的元数据，最多 100 条，有效期 7 天。若原会话过期，可将本标签页仍保留的草稿移到同一工作区的新对话，检查后手动发送。仅在内存中的扩展输出可能因休眠缓存过期、回收或服务重启丢失。

PiWeb 默认监听本机。需要从其他设备访问时，可在运行 PiWeb 的机器上配置 HTTPS 反向代理，参考 [Nginx 示例](deploy/nginx.conf)。

若旧实例的数据格式与当前版本不兼容，请保留原目录，并将 `dataDir` 指向新目录。备份时也请包含位于 `dataDir` 之外的工作目录。

## 运维与更新

```sh
node deploy.mjs --status
node deploy.mjs --restart
node deploy.mjs --stop
node deploy.mjs --uninstall
```

`--status` 显示运行状态与日志位置。`--uninstall` 移除后台托管和自启注册，保留实例数据。修改监听配置后重启服务，修改自启配置后重新部署。

在 **设置 → 软件更新** 中可以检查 [GitHub 稳定版](https://github.com/huayeme/PiWeb/releases)。由部署脚本托管的实例可使用 GitHub CLI（`gh`）验证签名并在站内安装。PiWeb 会等待正在进行的对话和语音任务结束，然后安装并重启。

如果通过 Git 克隆安装，需要手动升级时，在原安装目录运行 `git pull --ff-only`，再执行对应平台的部署命令。

## 会话代码的职责

[产品边界与架构约定](ARCHITECTURE.md) 记录了各层的写入权限、交互流程和维护规则。当前版本停止自动导入旧的待迁移设置，也不再注入旧版会话附加指令。需要保留的项目指令可放入工作区的 `AGENTS.md`。

## 本地开发

```sh
npm ci
npm run dev
```

开发服务默认使用同一套实例配置。若后台服务已占用该端口或数据目录，请为开发实例配置不同的端口和 `dataDir`。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行单元与集成测试 |
| `npm run check:arch` | 检查模块边界和静态资源引用 |
| `npm run check:types` | 检查 JavaScript 类型约定 |
| `npm run check:css` | 检查样式规范 |
| `npm run check:layout` | 运行浏览器布局回归检查 |
| `npm run verify` | 运行完整验证 |

运行浏览器布局检查前，安装 Chromium。

```sh
npx playwright install chromium
```
