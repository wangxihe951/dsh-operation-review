# 错题本 · Mistake Book

一个只读的 DeepSeek Harness (DSH) 插件：把 AI 在**执行你的命令时犯下的判断错误**沉淀下来，
以下一次思考可读的极短形式注入。设置页侧边栏中的「错题本」查看全部条目。

## 它解决什么问题

AI 每个会话都从零开始：不知道上次哪里判断错了，哪类错误反复出现。

错题本把一条教训记成：

- **题目**（犯错时的情境：当时在做什么、面对什么）
- **错在哪**（具体判断失误）
- **教训**（下次应该怎么做）

并在后续每一步思考里只带最关键的一行：

```
错题: 取证不足×2; 改一处漏同类×2; 验证转嫁×1.
```

不是仪表盘，不是评分；**唯一目标是让 AI 少犯已经犯过的错**。

## 特性

- **只有一个功能**：错题本。入口在 **设置 → 错题本**（`settings.section`）。
- **注入极短**：约 40 字/步；错题本为空时**完全不注入**。
- **跨会话持久**：错题存在本地 JSONL，可直接看、手改、备份。
- **自动沉淀**：定时审计 agent 判断新错题；插件负责导出材料、合并结果。
- **审计隔离**：审计会话自己的操作不会污染待审材料。
- **纯只读**：不写会话日志、不注册工具、不发网络请求。

## 数据流

```
主会话操作 ──(Host 每 turn 节流导出)──▶ pending.jsonl
                                            │
                                   定时审计 agent（每天 18:30）
                                            │ 读 pending + mistakes，判断判断错误
                                            ▼
                        workspace/.dsh-mistake-inbox.jsonl
                                            │ Host 读错题本时合并
                                            ▼
                    E:\新建文件夹\_工作记录\DSH错题本\mistakes.jsonl
                                            │
                       ┌────────────────────┴──────────────────┐
                       ▼                                       ▼
              systemPrompt 注入一行                  设置 → 错题本（全量可读）
```

## 文件位置

| 文件 | 路径 | 说明 |
|---|---|---|
| 错题本 | `E:\新建文件夹\_工作记录\DSH错题本\mistakes.jsonl` | 主数据，一行一条 |
| 待审材料 | `E:\新建文件夹\_工作记录\DSH错题本\pending.jsonl` | 最近 40 条操作 + 8 轮用户原话（Host 写） |
| 审计投递箱 | `<workspace>/.dsh-mistake-inbox.jsonl` | 审计 agent 写，Host 合并后清空 |

D 盘 `D:\Record.dsh\DSH错题本\` 是历史只读存档，不再写入。

### 一条错题（带完整情境）

```json
{
  "id": "m003",
  "cat": "改结构漏下游",
  "scene": "把 status 结构从顶层 axes 改成 total.axes，只改了 host 和组件",
  "cause": "取数 hook 的判空仍写 data.status.axes，新结构下永远为假",
  "fix": "改返回结构后全局搜索旧字段名，把所有读取点一起改",
  "machine": "LENOVO 83DH",
  "env": "Windows 11 24H2 / DSH 0.2.2-rc.5",
  "when": "2026-12-10",
  "count": 1,
  "first": "2026-12-10",
  "last": "2026-12-10",
  "dsh": "0.2.2-rc.5"
}
```

注入时每条错题会给全：**时间、机器、环境、题目、出错原因、解决方法**，
让 AI 判断"现在是不是相同情况"再复用教训。最多 6 条，上限约 2KB。

### 过期清理

- 30 天未复现：归档到 `archive/mistakes-*.jsonl`（不删）
- DSH 版本变化：版本不匹配的旧错题归档
- 每月自动执行一次清理，元数据在 `meta.json`

## 目录结构

```
dsh-operation-review/
├── package.json          # bundle manifest + client 声明
├── cordis.patch.yml      # bundle row
├── index.js              # Host：错题读写、pending 导出、注入、路由
├── client.js             # Client：设置页「错题本」section
├── icon.svg
├── locale/{zh,en}.json
├── docs/DETAIL.md
├── submit/               # dsh-market 收录条目
└── install.mjs           # 安装脚本（手工注入）
```

## 兼容性

- DSH `>=0.2.2-rc.1 <0.4.0-0`
- 已验证：DSH 0.3.0-rc.2（桌面端）

## 安装

```bash
node install.mjs
```

完全退出 DSH（含托盘）后重新启动。插件元数据与 Host 改动需重启；client 改动会热加载刷新。
