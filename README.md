# Meiko Test-Bench

Meiko Test-Bench 是一个基于 Pi 的多学科模型测评工具。它将题目和公开附件转换为模型可读输入，分别运行 **without tool** 与 **with tool**，保存答卷、用量、评分及复核记录。终端界面也支持独立聊天与搜题组卷。

**Creative Is All You Need**

由 Meiko 开发，OpenAI Codex 参与开发。

## 开始使用

支持的 Node 版本见 `package.json` 的 `engines` 字段，CI 在 Windows 上验证 Node 22 和 24。若使用 Python 答题工具，另需 Python 3.11 或更高版本。以下 npm 命令示例以 Windows PowerShell 为例。

```powershell
npm ci
npm run demo
```

离线演示使用六道自写题和本地脚本作答，无需配置模型或 API Key。启动后按任意键跳过开场，用 `/import` 导入预填的题包，核对后入库，再用 `/run` 运行两种模式。题面、作答、工具执行、判分、复核和续跑走实际流程。作答文本与模型用量来自本地演示提供方，成绩只用于验证流程。[查看演示步骤](datasets/demo/README.md)。

要调用真实模型，首次配置时将 `configs/models.example.json` 复制到 `configs/models.json`，选好模型档案，再在进程环境中提供对应的 API Key。配置文件只存放环境变量名。真实测评以 `npm run tui -- --authorise-paid` 启动，随后在界面核对模型、模式、题量与预算再开始。

使用 Python 工具前，先创建项目内虚拟环境，再用该环境的解释器安装依赖清单。测试套件也需要这份依赖清单。安装命令各平台一致，仅解释器子路径不同：

```sh
python -m venv pyenv/.venv
```

Windows PowerShell：

```powershell
pyenv/.venv/Scripts/python.exe -m pip install -r pyenv/requirements.txt
```

macOS / Linux：

```sh
pyenv/.venv/bin/python -m pip install -r pyenv/requirements.txt
```

测评默认按平台选择解释器：Windows 为 `pyenv/.venv/Scripts/python.exe`，其他平台为 `pyenv/.venv/bin/python`，统一定义在 `src/config/defaults.ts`。

## 终端操作

| 命令 | 用途 |
| --- | --- |
| `/bank`、`/import` | 查看题库，导入并核对题目 |
| `/run` | 创建测评，选择题集、模型、模式和预算 |
| `/tasks`、`/current` | 查看任务进度，停止或续跑 |
| `/results`、`/review` | 分模式查看成绩和复核答卷 |
| `/advise` | 决策参谋：补答建议与复核分诊（只建议，不拍板） |
| `/chat`、`/model` | 普通多轮对话及模型选择 |
| `/collect` | 搜索题源并整理题集草稿 |
| `/settings`、`/quit` | 设置和退出 |

输入 `/` 展开命令，方向键选择，Tab 补全，Enter 执行。Esc 返回，Ctrl+C 等待后台任务停止和存档后退出。

测评在独立模式下作答。**两种正式测评模式均禁止联网搜索**。工具模式使用本地 Python 或 TypeScript 子进程，子进程仍共享主机权限。评分依据保存在独立目录，测评请求只包含公开题面和随题附件。

普通聊天、`/collect`、正式测评和决策参谋分别保存上下文与预算。Spark X2.6 的普通聊天可单独确认供应商原生搜索，默认关闭。缓存或推理用量缺失时界面显示未知。

决策参谋（advisor）独立于裁判：补答建议只读运行元数据，复核分诊读取与复核员相同的材料。建议落盘在 `advisories/`，不改变评分、队列顺序或运行状态，采纳与否由操作者决定。提供商目录可用 `models.json` 的 `builtinAllowlist` 裁剪 pi 内置提供商；自定义档案不受影响，缺省全显示。

吉祥物原帧为 640×640 透明 PNG。Kitty 支持的终端使用原帧，其他终端按可用空间使用 48 或 64 像素的真彩色半块。

## 网页端

网页端在浏览器里使用，页面和接口都由本机服务提供。本机服务只监听 `127.0.0.1`，每次启动生成一个启动令牌，打开的地址末尾带有这个令牌，请勿转发给他人。

```powershell
npm run web
```

第一次运行或网页产物缺失时会先自动构建；产物已存在时不会重新构建，需要时先运行 `npm run build`。随后默认浏览器打开页面，本机服务一直运行到在终端按 Ctrl+C，或在网页里点「退出」。无论 `npm run web` 还是 `npm run web:dev`，浏览器无法自动打开时，终端都会把完整的访问地址（含令牌）打印一次，便于手动复制打开；这一次的终端输出请勿分享或转发，重启服务即可换取新的令牌。数据目录默认是项目目录本身，也可以指定其他文件夹：

```powershell
npm run web -- --data-dir "<路径>"
```

开发网页端时用开发模式。它同时启动本机服务和 Vite 的开发服务，页面由 Vite 提供、接口请求转给本机服务，改动网页源码后页面热更新：

```powershell
npm run web:dev
```

网页端的测试用单独的命令，CI 会一并运行：

```powershell
npm run test:web
```

网页端支持最近两个大版本的 Chrome、Edge、Safari、Firefox。现在的网页端只显示版本和数据目录这两项基本信息，可以切换浅色、深色主题，并能退出本机服务。运行列表、图表、逐题下钻、导出报告等要到后续版本才有。

## 重评分

规则判分升级后，已有运行里的旧成绩不会被自动改写。需要按新规则更新某次旧运行时，对它执行重评分：

```powershell
npx tsx scripts/regrade.ts --run-ids "<runId>" --mode without_tool --dataset datasets/demo
```

重评分只读取已归档的答卷和当前评分材料，不重新作答，也不调用模型。不带 `--write-grades` 时只生成新的报告文件，归档成绩保持不变；确认结果无误后再加 `--write-grades`，才会原地更新归档成绩。

## 贡献与验证

欢迎参与贡献。提交流程见 [贡献指南](CONTRIBUTING.md)，开发约束见 [AGENTS.md](AGENTS.md)。

```powershell
npm run typecheck
npm test
npm run test:web
npm run build
```

测试使用离线模型和本机 HTTP 测试服务。Windows 目录联接用例需要相应的本机权限。

只有 `tests/tools.test.ts` 里真实执行 `execute_python` 的用例需要本机 Python（解释器须能导入 numpy 和 sympy），可用环境变量 `PI_EXAM_TEST_PYTHON` 指向特定解释器，缺省为 `python`。没有可用的解释器时，这些用例跳过并在测试输出中写明原因，其余用例照常运行。

自有源码采用 [MIT](LICENSE) 许可，第三方和吉祥物素材许可见 [NOTICE](NOTICE.md)。
