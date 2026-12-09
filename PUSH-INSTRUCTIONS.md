# 推送到 GitHub（在你的外部终端执行，不要在这种沙箱 shell 里执行）

仓库已在本机工作区就绪：

- 目录：`C:\Users\王玺贺\Documents\deepseek-harness\default-workspace\dsh-operation-review`
- 本地最新提交：`564495c`（v1.2.0，真实 tool/result 失败字段、参数级风险判定、双语事实渲染、增量合并）
- 历史提交：`e23584b`（v1.1.0 + 免 pnpm 安装器）、`a94e741`、`09e2c12`、`285aa26`、`430b6b7`
- 本地分支：`master`
- remote 已配置：`origin = https://github.com/wangxihe951/dsh-operation-review.git`

## 步骤

在**普通 PowerShell 或 CMD**（不是 DSH 沙箱终端）里执行：

```powershell
cd "C:\Users\王玺贺\Documents\deepseek-harness\default-workspace\dsh-operation-review"

# 若你的 GitHub 仓库默认分支是 main，先把本地分支改名（master 可跳过本行）
git branch -M main

# 推送（首次会弹 GitHub 登录窗，用 Personal Access Token 登录，勾选 repo 权限）
git push -u origin main
```

如果你的 GitHub 仓库默认分支就是 `master`，把上面两行换成：

```powershell
git push -u origin master
```

## 若 push 报 SSL / 证书错误

本沙箱里 `git ls-remote` 报过 `unable to get local issuer certificate`。若你外部终端也遇到：

```powershell
git -c http.sslBackend=schannel push -u origin main
```

schannel 使用 Windows 系统证书存储，通常能解决 OpenSSL 证书链问题。

## 验证推送成功

```powershell
git ls-remote https://github.com/wangxihe951/dsh-operation-review.git HEAD
```

返回一串 40 位提交哈希即成功；再打开 https://github.com/wangxihe951/dsh-operation-review 确认文件齐全（应有 10 个文件 + README）。

## 推送后

把仓库地址发回对话，我会继续做手机端 DSH 的逐字装载指令与后续插件工作。
