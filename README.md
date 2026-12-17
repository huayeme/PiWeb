# PiWeb

极简个人 Pi 网页对话界面：会话列表、流式对话与停止、模型切换。

> 旧版完整代码已归档保留在 `legacy` 分支。

## 隔离原则

- **禁止读取任何全局设置与全局 Pi 配置**（不会读取 `~/.pi` 或项目目录之外的父级 `AGENTS.md` / `CLAUDE.md`）。
- **程序产生的所有文件全部保存在当前项目目录 `./data/` 内**：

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
