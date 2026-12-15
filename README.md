# SSH TUI

在一个终端里浏览远程项目、与 DeepSeek Agent 对话、运行远程命令。

`dsh-ssh-tui` 是 DeepSeek Harness 的远程开发插件。Harness 和 API Key 留在本机，文件读写与命令执行通过 SSH 在服务器上完成。远端无需安装插件或守护进程。

![SSH TUI 界面示例：左侧为远程文件树，右侧为 Agent 对话与输入框，底部终端显示测试结果](assets/ssh-tui.png)

## 安装

本机使用 macOS 或 Linux，需安装 DeepSeek Harness CLI、Node.js ≥ 26.13.1 和 OpenSSH。安装和卸载插件还需要 pnpm。已验证的 Harness 版本为 `0.3.0-rc.2`。

**1. 创建独立的 SSH 配置**

插件会接管终端并禁用本地工具，请使用独立的 `sdk-minimal` 配置。

> [!WARNING]
> 以下命令会覆盖同名配置。已为本插件创建 `ssh` 配置时请跳过。若名称已被占用，请在后续命令中统一换用其他名称。

```sh
dsh --profile ssh --from-default-profile sdk-minimal --dump-config
```

**2. 从 GitHub Releases 安装**

```sh
dsh plugin --profile ssh add https://github.com/touken928/dsh-ssh-tui/releases/latest/download/dsh-ssh-tui.tgz
```

**3. 启动**

将 `DEEPSEEK_API_KEY` 设为本机环境变量即可调用模型。默认模型为 `deepseek-flash`，可通过 `DSH_MODEL` 修改。仅连接 SSH 和浏览文件无需 API Key。

```sh
dsh ssh
```

<details>
<summary>检查安装或卸载</summary>

运行 `dsh ssh --dump-config`，确认输出包含 `# == dsh-ssh-tui`。卸载时运行 `dsh plugin --profile ssh remove dsh-ssh-tui`。

</details>

## 首次连接

先确认主机指纹，并配置 SSH 密钥或 ssh-agent。将 `myserver` 换成 SSH 别名或 `user@host`，确认以下命令无需交互即可输出远程目录。

```sh
ssh -T -o BatchMode=yes myserver pwd
```

1. 在 **Connect SSH** 输入同一地址，按 Enter 连接。
2. 选择 **Workspace → Open Folder**。点击子目录进入，点击 **Up** 返回上级，也可直接输入绝对路径。
3. 点击 **Open** 打开项目。点击左侧文件在右侧预览，按 Esc 返回对话。
4. 在输入框发送「请运行 `pwd`」。核对 **Review** 中的主机、目录和命令，按 Enter 允许本次执行。

端口和跳板机可写入本机 `~/.ssh/config`。远端需要 POSIX shell 和常用 Unix 命令。使用 `bash` 工具需要 Bash，交互终端需要服务器允许分配 PTY。

## 常用操作

| 操作             | 快捷键                           | 界面入口                |
| ---------------- | -------------------------------- | ----------------------- |
| 连接主机         | F2                               | Workspace → Connect SSH |
| 打开目录         | F3                               | Workspace → Open Folder |
| 显示或隐藏文件树 | Ctrl+B                           | View → Folder View      |
| 显示或隐藏终端   | Ctrl+反引号 或 F4                | View → Terminal         |
| 刷新并折叠文件树 | F5                               | —                       |
| 切换文件树与对话 | Tab                              | 点击对应区域            |
| 发送消息         | Enter                            | Send                    |
| 输入换行         | Shift+Enter、Ctrl+J 或 Alt+Enter | —                       |
| 退出应用         | Ctrl+Q                           | Exit                    |

**布局**　拖动文件树右边框或终端上边框调整尺寸。窗口最小为 66×17，建议使用 110×32 或更大。

**对话**　回答按 Markdown 流式显示。输入框最多展开 8 行，超出后可滚动。点击 **Stop** 中断当前任务。空闲时点击 **Clear** 开启新会话，保留工作区、终端和草稿，不删除本地归档。

**终端**　收起终端后，远程程序继续运行。按 Ctrl+C 中断前台命令，输入 `exit` 结束 shell。切换主机或项目会关闭原终端、清空草稿并新建对话。

## 工具审核

Agent 每次调用工具都需要确认。按 **Enter** 允许本次操作，按 **Esc** 拒绝。长内容可用滚轮或 PgUp / PgDn 查看。

| 工具    | 远程操作                                 |
| ------- | ---------------------------------------- |
| `read`  | 从指定行读取文件，默认最多 2,000 行      |
| `write` | 创建或覆盖文件，按需创建父目录           |
| `edit`  | 精确替换唯一匹配的文本，写入前校验原文件 |
| `bash`  | 从项目根目录启动独立的非交互式 Bash 命令 |

**权限与数据**　项目目录只决定起始路径，实际权限由 SSH 账号决定。模型会收到对话和工具结果。手动预览的文件和终端历史不会自动加入对话。本机会话记录可能包含远程代码。

**中断与限制**　Stop 不会回滚已完成的修改，脱离 SSH 会话的进程可能继续运行。文件预览显示前 32 KiB。文件浏览和 Agent 的单次 SSH 请求限时 120 秒，输出上限为 1 MiB。

## 开发与分发

在源码目录运行以下命令。

```sh
npm ci
npm start
```

`npm start` 会先编译 TypeScript 并使用独立的数据目录 `~/.dsh-ssh-tui`。也可在 `npm run build` 后运行 `npx dsh sdk-minimal --patch ./cordis.patch.yml`，通过官方 CLI 直接加载 `lib/plugin.js`。

| 命令                    | 用途                                                          |
| ----------------------- | ------------------------------------------------------------- |
| `npm run build`         | 将 `src/` 编译到 `lib/`                                       |
| `npm run check`         | 检查格式、TypeScript 类型、ESLint 和单元测试                  |
| `npm run verify`        | 运行上述检查并编译，再用真实 Harness、模拟 SSH 和模型验证交互 |
| `npm run bundle`        | 编译并生成 `dist/dsh-ssh-tui.tgz`                             |
| `npm run verify:bundle` | 重新打包，在临时配置中安装并运行集成测试                      |

推送 `vX.Y.Z` 格式的标签（如 `v0.1.0`）后，GitHub Actions 使用标签版本打包。在 Ubuntu 上验证通过后，自动创建 GitHub Release 并上传 `dsh-ssh-tui.tgz`。仓库中的版本号保持不变。

[官方插件入门](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/index.md) · [插件打包与安装](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md) · [工具规范](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-tool.md)

## 许可证

[MIT](LICENSE) © 2026 touken
