# PiWeb

极简个人 Pi 网页对话界面：会话列表、流式对话与停止、模型切换。

> 旧版完整代码已归档保留在 `legacy` 分支。

## 数据目录

- PiWeb 不读取全局 `~/.pi` 配置，项目自身的所有数据均存放在当前项目 `./data/` 目录内（Pi 的原生运行行为不做额外拦截或改写）：

```text
./data/
├── agent/      # 本项目专属 Pi 配置（auth.json、models.json、settings.json 等）
├── sessions/   # 会话历史（JSONL）
└── workspace/  # Agent 工作目录
```

## 启动

需要 Node.js 22+。

```sh
npm install
npm start
```

打开 [http://127.0.0.1:5599](http://127.0.0.1:5599)。可通过 `HOST` 和 `PORT` 调整监听地址与端口。
