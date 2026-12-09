# 提交收录到 dsh-market

市场里的插件列表**不是** dsh-market 仓库维护的，而是来自精选列表
[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。
投稿 = 在该仓库 `data/plugins/` 下新增**一个** YAML 文件，不要改 README（README 由脚本生成）。

本目录已备好：

| 文件 | 用途 |
|---|---|
| `wangxihe951__dsh-operation-review.yml` | 要提交的条目，已按官方格式校验 |
| `../dist/dsh-operation-review-1.14.0.tgz` | 打包产物，供发 GitHub Release 或 npm 用 |

---

## 一、先满足三个硬性前提

1. **仓库必须公开**（private 仓库 CI 读不到 `package.json`，必拒）。
2. **仓库创建满 1 天**。这是 CI 自动检查项，按 GitHub 仓库的创建时间计算，不是首个提交时间。
   - 本仓库最早提交为 `2026-12-09 23:02 +0800`，请等到 **2026-12-10 23:02 之后**再提。
   - 提前提会被 CI 以 "repo age" 挡下；官方说明：未达标就做完再提，重新提交不受影响。
3. **给仓库加 `dsh-plugin` topic**（GitHub 仓库页 → About 齿轮 → Topics）。

## 二、提交 PR 的步骤

```text
1. 打开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin
2. Fork 到自己的账号
3. 在你 fork 的仓库里新建文件：
     data/plugins/wangxihe951__dsh-operation-review.yml
   内容 = 本目录 wangxihe951__dsh-operation-review.yml 的全部内容
4. 提交并向上游发起 Pull Request
5. 等待 CI（会校验 dsh.bundle、仓库年龄、YAML 格式、README 能否重新生成）
```

一个 PR 只能加 **最多 3 条**，我们只加 1 条，符合要求。

## 三、可选的增强（不影晌收录）

- **发 npm**：`npm publish`（需先 `npm login`），预构建安装可以跳过 `allowBuilds` 构建授权。
  市场会自动关联 npm 包，**不要**在 YAML 里手写 `npm:` 字段（会被校验拒绝）。
- **GitHub Release 附 tarball**：把 `dist/dsh-operation-review-1.14.0.tgz` 作为 Release 附件上传，
  然后在 YAML 里加一行（版本号写死，避免 `latest/download/` 日后 404）：

  ```yaml
  tarball: https://github.com/wangxihe951/dsh-operation-review/releases/download/v1.14.0/dsh-operation-review-1.14.0.tgz
  ```

  注意：新增 `tarball:` 后要重新校验 YAML。

## 四、当前条目内容

```yaml
url: https://github.com/wangxihe951/dsh-operation-review
name: wangxihe951/dsh-operation-review
category: session
description:
  en: "Read-only operation journal: records the tool calls in a Session, scores them on five weighted axes with an S-E grade, and presents a radar chart in a sidebar panel and a draggable floating widget."
  zh: 只读操作复盘：记录会话中的工具调用，按五维加权评分并给出 S-E 等级，在侧边栏面板与可拖动浮动挂件中展示雷达图。
```

- `category: session`（会话与消息）。分类贴切与否不影响能否合并，维护者会自行调整。
- 英文描述含 `: `，**已用双引号包裹**（不加引号 YAML 会解析失败）。
- 描述只陈述实际行为（记录工具调用、五维加权、S-E 等级、面板与挂件雷达图），未使用营销词。

## 五、已提前修好的内容

| 项 | 状态 |
|---|---|
| `dsh.bundle.patch` 声明 | ✅ `./cordis.patch.yml` |
| `cordis.patch.yml` 在仓库根 | ✅ |
| `repository` 字段指回本仓库 | ✅（npm 关联需要） |
| `keywords` 含 `dsh-plugin` | ✅ |
| `private: true` | ✅ 已移除（否则无法发 npm） |
| `description` | ✅ 已更新为当前真实功能（原文还写着旧的"3/10/周/月"阶段） |

## 六、投稿前的实测核对（2026-12-10 01:50 完成）

| 检查 | 方式 | 结果 |
|---|---|---|
| 元数据已推到远端 | CDN 读取远端 `package.json` | ✅ `private` 已移除、`repository`/`keywords` 齐全 |
| 仓库公开可读 | 同一 CDN 读取返回 200 | ✅ public |
| 条目未重复 | 探测 `data/plugins/wangxihe951__dsh-operation-review.yml` | ✅ 404，不存在 |
| YAML 可解析 | Python `yaml.safe_load` | ✅ 通过 |
| 英文描述单行、以句号结尾 | 规则断言 | ✅ |
| 描述含 `: ` 已加引号 | 人工＋解析验证 | ✅ |

剩余唯一门槛：**仓库创建满 1 天**（最早提交 `2026-12-09 23:02 +0800`，到 `2026-12-10 23:02` 之后提 PR）。

## 七、PR 标题与正文（可直接粘贴）

**标题**

```text
Add wangxihe951/dsh-operation-review
```

**正文**

```markdown
Adds `wangxihe951/dsh-operation-review` under `session`.

A read-only journal for the tool calls in a Session. It reads the committed
`tool/call` and `tool/result` events, folds them into one row per operation
(time, location, action, outcome), and scores each row on five axes:
execution efficiency, information quality, execution success, result quality,
and risk. The aggregate is the arithmetic mean of the per-operation scores over
the selected stage (cumulative-by-hour for today, the current day, or all), so
a widget row and the panel can never disagree about what an axis means.

Surfaces: a sidebar panel with the radar chart, an S/A/B/C/D/E grade from a
weighted score, and a text review; plus a draggable, resizable floating widget
in `shell.overlay` showing the latest operation.

Read-only by design: it registers one POST route that lists Sessions and reads
their events. It appends nothing, registers no tool, and writes no file.

Manifest: `dsh.bundle.patch` → `./cordis.patch.yml`; client-only UI.
No native dependencies, installs from source without a build step.
```

正文里没有夸大措辞：只陈述实际行为，且与代码一致（Host 只读路由、五维、S-E 等级、面板+挂件）。
