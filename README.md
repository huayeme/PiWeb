# PiWeb

极简个人 Pi 网页对话界面：会话列表、流式对话与停止、模型切换。

> 旧版完整代码已归档保留在 `legacy` 分支。

## 启动

需要 Node.js 22+，并已通过 Pi 配置好模型凭据（默认读取 `~/.pi/agent`，或通过 `PI_CODING_AGENT_DIR` 指定）。

```sh
npm install
npm start
```

打开 [http://127.0.0.1:5599](http://127.0.0.1:5599)。

## 环境变量（可选）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `5599` | 监听端口 |
| `PIWEB_DATA_DIR` | `./data` | 会话与默认工作区数据目录 |
| `PIWEB_CWD` | `<PIWEB_DATA_DIR>/workspace` | Agent 工作目录 |
| `PI_CODING_AGENT_DIR` | `~/.pi/agent` | Pi 配置与模型凭据目录 |
