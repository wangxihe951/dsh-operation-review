# dsh-operation-review

一个 **只读** 的 DeepSeek Harness (DSH) 侧边栏插件：记录当前会话中的工具调用级操作，按五个阶段（每 3 次 / 每 10 次 / 每周 / 每月 / 全部）给出摘要、五维雷达图评价与结合式评鉴建议。

## 特性

- 只读、零操作权限：不注册工具、不改会话日志、不改配置、不发网络请求。
- 侧边栏面板：`sidebar.panellist` 槽位，视觉沿用 `dsh-context` 的主题 token。
- 五维评价：执行效率、信息有效性、执行有效性、结果有效性、风险评估；规则化自动打分，可解释可复核。
- 自动评语：摘要与建议都由同一批事实生成，数据不足时明确说明。
- 本地存储：记录仅保存在浏览器 `localStorage`，最多 5000 条；清空不影响会话。

## 目录结构

```
dsh-operation-review/
├── package.json          # bundle manifest + client 声明
├── cordis.patch.yml      # 插入一行 bundle row
├── index.js              # Host 半：空 apply（零副作用）
├── client.js             # Client 半：侧边栏面板主体
├── icon.svg              # 图标
├── locale/
│   ├── zh.json
│   └── en.json
└── docs/DETAIL.md        # 插件详情（市场页展示）
```

## 兼容性

- DSH `>=0.2.2-rc.1 <0.3.0-0`
- 已在 DSH 0.2.2-rc.5 上做 `plugin_guard check-install`：无冲突、不兼容或重复功能。
- Client 只 `require('react')`，不加载任何宿主包。

## 安装（三种方式）

### A. 插件市场 / 本地目录
DSH → 设置 → 插件 → 添加插件 → 选择本目录（或仓库克隆后的 `dsh-operation-review/` 目录）。

### B. 命令行（可在手机端 DSH 指导下执行）
在能访问本机文件的 DSH 会话里说：
> 请用 `plugin_manager` 的 `install_bundle`，target 为本仓库的 `dsh-operation-review` 目录绝对路径，enabled=true。

### C. github 源
若市场支持 GitHub 源，填入 `github:<你的用户名>/dsh-operation-review`。

> 注意：桌面端在运行时安装插件可能因文件占用报 `EPERM`。若遇到，先完全退出 DSH（含托盘）再装，或用手机端/另一会话执行安装。

## 数据边界（重要）

DSH 没有"所有界面点击"的事件流。本插件记录的是**工具调用 / 轮次级**操作，不记录鼠标点击或键盘输入。数据经 `sessions` 服务订阅当前会话的 `tool/call` 与 `tool/result` 事件得到，与会话日志一致。若当前无会话或宿主未暴露 `sessions` 服务，面板显示空状态——这是权限边界，不是故障。

## 开发校验

```bash
node --check client.js
node --check index.js
```
