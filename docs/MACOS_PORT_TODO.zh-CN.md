# TK-015 · ToolKnit Desktop macOS 适配 TODO

目标是逐项交付当前桌面工具及系统入口的 macOS 实现，并从真实下载的安装包完成验收。以当前工作区的 [工具卡片](../toolknit-desktop/index.html)、[懒加载注册表](../toolknit-desktop/src/features/lazy-tools.js) 和 Rust 命令注册为基线。下表覆盖 93 张桌面工具卡片。设置、帮助、更新、辅助窗口和 CLI／MCP 另行验收。

计划支持 Apple Silicon `aarch64-apple-darwin` 和 Intel `x86_64-apple-darwin`，各交付一个签名、公证并附加票据的 DMG。暂定最低 macOS 15，须用目标机器和实际使用的 SDK API 验证。分批合入，两个架构的正式发布以全部工具逐项通过为门禁。

## 实施顺序和交接

| 批次 | 工作 | 合入条件 |
| --- | --- | --- |
| 0 | Tauri 配置、Rust 编译、.icns、macOS 构建、自定义 WebView2 设置隔离 | Mac 能从 Finder 启动 .app；Windows 配置和安装门禁通过 |
| 1 | 窗口、文件选择与保存、Finder、剪贴板接口、快捷键、Keychain、依赖解析、任务取消 | 至少完成一个真实文件的打开、处理、导出 |
| 2 | 通用工具、PDF、PPT、图片、文本、计算器、开发者工具 | 每个工具独立执行主流程，验证实际输出 |
| 3 | qpdf、LibreOffice／Python／UNO、FFmpeg、whisper.cpp、ONNX Runtime 和离线模型 | 两个架构的工具均能从干净安装取得匹配的运行时，完成转换、取消和失败恢复 |
| 4 | 截图、录屏、工作台、文件索引、清理、剪贴板历史、硬件和系统外观 | 按工具验证系统权限授予／拒绝／撤销、资源清理和 macOS 等效行为 |
| 5 | CLI／MCP、更新服务、签名、公证、安装包 | 合格 DMG 与 SHA-256 按架构归档，实机重装和升级通过 |

子代理按文件边界领取可独立验证的一组工具。共享 Rust 注册、前端启动配置和发布工作流由集成负责人协调。每次交接写明工具 ID、代码变更、已运行用例、实际结果、阻塞和报告位置。先记录开发验证，再从打包后的 App 对每个工具复跑。复用同一控制器的多个卡片也要分别启动和验收。

每个工具通过前至少记录一个代表性成功用例，以及适用于该工具的异常输入、权限失败或取消用例。文件工具核对实际文件内容、格式或结构。离线能力断网运行。AI 工具用可复现响应覆盖请求、取消及错误路径。系统工具验证 Mac 上能观察到的实际系统行为。复选框代表两个目标架构的已安装 App 均已验收，开发机测试单独记入报告。

临时输入、日志、截图、验收安装包和配置放在 `toolknit-desktop/tmp/test-runs/<run-id>/`。原生测试在启动 App 前设置 `TMPDIR` 指向该次运行目录。固定样例放在 `toolknit-desktop/scripts/fixtures/`。验收结果按工具 ID 记录，字段包括源码版本、架构、macOS 版本、产物 SHA-256、用例、实际结果、证据和阻塞。

## 开发验证记录

当前 Mac 安装版验收为 **0／93**。Apple Silicon 和 Intel 的 [macOS CI](../.github/workflows/macos-validation.yml) 已在 `codex/macos-validation` 启动。首轮源码以公开的 3.5.0 提交 `db3379b` 为底，含 93 个入口和首轮打包改动。两架构的 Playwright WebKit 各通过 22 项，PDF 合并因为排序按钮被画布遮挡失败。已修复工作台样式加载顺序，5 项 PDF 测试在隔离检出的生产构建上经 Windows WebKit 复验通过。双架构 CI 日志和报告放在 `tmp/test-runs/macos-ci-48484444709/`。[GitHub Actions 首轮构建](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48484444709)

最新已完成的 [macOS 构建](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48508173811) 中，Intel Runner 的前端构建、现有 WebKit 回归和原生 `cargo check` 通过，运行时暂存失败，DMG 阶段未执行。Apple Silicon job 以 cancelled 结束。该提交之后，安装版 QA 已扩展为 93 个工具入口的打开／返回 smoke 检查，并单独记录 6 项功能场景；两者都还没有在 macOS Runner 执行。增加运行时暂存日志制品后重跑，并从每个架构的安装版报告逐项记录结果。工具完整验收仍按本文件后续用例执行，不能以入口 smoke 代替功能验收。

后续 [macOS 验证运行](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48513937345) 中，Intel 的前端构建、文本／计算器、窗口、图片和 PDF WebKit 检查通过。开发者工具 WebKit 步骤在 CI 失败，但在 Windows WebKit 26.5 连续四轮重跑时 JSON、XML、Base64、URL 编解码、UUID 和 JWT 六项全部通过。Intel `cargo check` 随后失败，运行时暂存和 DMG 未执行；Apple Silicon job 因 Runner 排队被取消。后续原生编译日志暴露录屏请求分派的 macOS 条件错误、遗漏 `tauri::Manager` 导入、macOS 对 Windows 专属卸载模块的引用，以及两个 `State` 临时值生命周期错误，均已修复。Windows 录屏 Rust 测试为 23 项通过、10 项按环境忽略，Rust 格式检查通过。验证工作流已改为串行，先运行 Intel 再运行 Apple Silicon，以避免 ARM 排队阻塞 Intel 编译。修复后的双架构原生编译和运行时暂存仍待 CI 确认。验收仍为 **0／93**，不可将上述 CI 视为安装包验证通过。

验证分支后续运行 [48541056483](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48541056483) 的 Intel 前端构建、WebKit 回归和原生 `cargo check` 通过，Whisper CLI 运行时暂存因可执行文件仍引用构建目录的 `@loader_path/../Frameworks` 而失败，DMG 未生成。现已在 CLI 暂存阶段按最终目录修正动态库引用并新增 `otool -L` 包路径断言。Windows 上 `npm run test:cli-package` 通过，macOS 双架构运行时暂存、DMG 构建和安装版验收待新 CI 运行确认。安装版工具验收仍为 **0／93**。

安装版验收驱动已增加 `pdf-page-number` 的功能场景，使用合成三页 PDF 通过打包 App 的真实文件输入控件导入，验证越界页面范围反馈、设置中文页码并导出到隔离目录，再从导出的 PDF 检查页数和“第 7 页”至“第 9 页”文本。该脚本及报告字段已接入，核心与工具契约测试在 Windows 通过；必须等待 macOS DMG CI 执行并读取报告后，才能将此工具计为已验收。当前已配置 7 个详细功能场景，完整工具安装版验收仍为 **0／93**。

运行 [48555463735](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48555463735) 已通过 Intel 前端、WebKit、原生编译、Whisper／qpdf／ONNX 运行时暂存和 DMG 构建。安装版脚本因工作流尚未卸载外层 DMG，就再次挂载同一镜像而遇到 `hdiutil: attach failed - Resource busy`。已将安装版 QA 移至外层卸载之后，并添加 DMG 步骤日志制品以供后续故障定位。该修复及 macOS 安装版功能报告尚待新 CI 执行，验收仍为 **0／93**。

运行 [48562468783](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48562468783) 的 Intel DMG 已成功构建、校验并完成 Whisper 和 qpdf 运行检查；安装版 App 启动后未能在 25 秒内显示首页。复核发现 Node 验收脚本在 `tmp/test-runs/` 下建目录，而 App 按 `TMPDIR` 在 `tmp/test-runs/macos-ci-<arch>/temp/` 下查找同一目录，导致原生注入无法定位验收 run。现已统一从 `TMPDIR` 创建目录，并添加无论 QA 成败都会上传的报告和 App 日志制品。详细功能验收仍为 **0／93**，需新 CI 确认首页启动、93 项 smoke 和各项功能结果。

运行 [48569088116](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48569088116) 确认验收目录一致后已成功复制 DMG 内的 App 并取得 WKWebView 原生报告，`tauri://localhost` 页面和 macOS WebKit 均已启动，但首页就绪探测在 25 秒超时。日志中 App 未退出，也没有标准错误输出。已在验收失败信息中加入首页 DOM 状态快照，下一轮将据此区分启动遮罩、输入状态和工具目录加载问题。因 93 项 smoke 尚未执行，安装版验收仍为 **0／93**。

运行 [48576499651](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48576499651) 的首页 DOM 快照显示文档已完成加载、搜索框可见、启动遮罩已移除且没有页面异常，但根 `.app` 仍带 `inert` 状态，导致原等待条件拒绝继续执行。现将“首页内容就绪”和根交互状态分开记录，继续在已加载的已安装 App 中执行真实工具入口及功能场景，结果报告保留 `homeInteractive` 字段。工具通过仍依赖实际逐项成功，不能由页面就绪状态推定。

运行 [48600190974](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48600190974) 已通过 Intel DMG 构建、镜像校验、Whisper CLI 加载和 qpdf 加解密检查。安装版 App 未在 90 秒内完成原生验收报告写入，报告完成门槛和 smoke 明细写入时机不足以区分仍在执行与失败。现改为首页就绪后及每个工具场景结束后增量写入 `native-report.json`，并以 `complete: true` 标记 93 项 smoke 和 7 个功能场景都已结束；Node 验收端等待此标记，最长 15 分钟。该修复的静态检查及 PDF 页码核心、工具契约、QA 注入契约检查已通过。一个旧版 `test-qa-devtools.mjs` 检查因当前配置额外包含 `core:path:allow-resolve-directory` 而失败，待确认是否与 macOS 验收改动无关。新 DMG 上的复验尚未运行，安装版验收仍为 **0／93**。

修复提交 `496f123` 的 [双架构 macOS 验证运行](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48607573871) 中，Intel 的前端、WebKit、`cargo check` 和运行时暂存均通过，DMG 构建／安装验收步骤仍以退出码 1 结束。该步骤运行约 26 分钟，未产出可分发 DMG。GitHub 已生成 `macos-dmg-log-x86_64` 和 `macos-installed-acceptance-x86_64` 制品，但其内容尚未取回，具体失败原因未确认；在读取日志前不据此判定报告增量写入修复是否有效。Apple Silicon job 仍排队，尚无架构验收结果。当前安装版验收仍为 **0／93**。

运行 [48713513319](https://github.com/hqyx2025/toolknit-desktop/actions/runs/48713513319) 的 ARM64 DMG 已完成构建并进入安装版验收，日志显示首次启动时发布公告覆盖主界面，`.app` 保持 `inert`，93 项入口均无法完成返回，`native-report.json` 在 `complete: false` 时被总时限终止。Intel job 随后因 45 分钟上限取消。现已在原生验收脚本中先等待并确认 V3.5 发布公告，再开始 93 项 smoke；待新双架构运行确认。

| 范围 | 已复现的结果 | 证据与待验收项 |
| --- | --- | --- |
| `json-tools`、`xml-tools`、`base64`、`url-codec`、`uuid`、`jwt` | Windows 上的 Playwright WebKit 26.5 四次逐项通过主流程和异常用例 | `toolknit-desktop/tmp/test-runs/developer-toolbox-webkit-9EkQzN/report.json`。Mac 安装版及系统剪贴板待测 |
| `text-stats`、`text-format`、`bmi-calc`、`timestamp-calc`、`mortgage-calc`、`interest-calc`、`password-gen`、`typing-test`、`color-space-compare` | Windows 上的 Playwright WebKit 26.5 逐项通过，包含夏令时、CSV 文件内容和模拟输入法事件 | `tmp/test-runs/text-calculator-webkit-16haXL/report.json`。Mac 安装版、系统剪贴板和实际输入法待测 |
| `image-crop`、`icon-gen`、`image-color-replace` | Windows 上的 Playwright WebKit 26.5 逐项验证实际下载，核对尺寸、像素及 ZIP 条目。修复颜色替换导出路径 | `tmp/test-runs/image-tools-webkit-Z1M8Nf/report.json`。Mac 安装版待测 |
| `image-convert`、`image-compress`、`image-stitch` | Windows Rust 后端验证了格式、压缩、透明度、布局及失败保护，43 个用例通过，3 个需固定环境的用例跳过 | Mac 安装版的文件选择、转换和原生导出待测 |
| `pdf-merge`、`pdf-split`、`pdf-rotate`、`pdf-page-number`、`pdf-to-image` | 当前检出在 Windows 的 Playwright WebKit 上逐项验证导出页序、页数、角度、中文页码或 PNG 像素。修复共用浏览器文件选择入口 | `tmp/test-runs/pdf-tools-webkit-wYNvEH/report.json`。Mac 安装版待测 |
| `pdf-encrypt`、`pdf-decrypt`、`pdf-compress` | 已校验 qpdf 两个架构的归档、Mach-O 和许可源码，打包任务已接入程序和动态库。Windows 用同一命令格式完成合成 PDF 加解密 | `tmp/test-runs/macos-packaged-runtimes/`。Mac 打包后 qpdf 加解密、应用 IPC 与压缩待测 |
| `word-to-pdf`、`excel-to-pdf`、`ppt-to-pdf`、`ppt-to-image` | 已接入 Mac LibreOffice 发现及 UNO Python 预检。Windows 四项回归通过，两项 PPT 测试完成实际转换 | `tmp/test-runs/macos-office-fc28c3659e8e43d6b9a2c4780f98f12e/`。Mac 实际转换、字体和 UNO 分发待测 |
| `convert`、`audio-clip`、`audio-extract`、`video-convert`、`video-frame`、`video-gif` | Windows 契约和核心回归通过。桌面支持查找 Finder 启动环境中的 FFmpeg | Mac 安装版的媒体处理、下载和取消待测 |
| `transcription`、`meeting-notes`、`teleprompter` | Windows 现有契约和 Whisper 依赖回归通过。桌面识别 Mac 的 Whisper 安装位置，Mac CLI 与桌面共用模型目录 | Mac 安装版的 Whisper 程序和动态库仍待分发，实际转录和跟读待测 |
| `bg-removal`、`ocr-editor`、`table-scan` | Microsoft ONNX Runtime 1.22.0 两个归档已校验 SHA-256、Mach-O 架构和许可清单。Mac 打包任务已接入动态库和许可文件 | `tmp/test-runs/macos-onnxruntime/`。Mac 上实际加载、识别和推理待测 |
| 主窗口 | Windows 浏览器验证 Windows 布局和模拟的 macOS 分支 | `tmp/test-runs/window-controls-browser-u2TGso/browser.json`。原生窗口按钮、拖动、全屏及 Dock 恢复待测 |
| Finder、Keychain | 独立后端使用仓库锁定依赖通过两个 Darwin 目标的类型检查，Windows 回归通过 | `tmp/test-runs/macos-adapter-typecheck/`。完整 App 编译、Finder 实际行为、Keychain 授权及签名升级待测 |
| `clipboard-history` | Windows 32 个 Rust 用例和浏览器回归通过，两架构的 NSPasteboard、拖放和 Keychain 代码通过隔离类型检查 | `tmp/test-runs/macos-clipboard-probe/`。权限、来源识别、跨应用拖放和重启恢复待测 |
| 更新 | macOS 设置显示当前版本和待开放状态。现有 Windows 更新和对话框测试通过 | `tmp/test-runs/update-dialog-browser-IiZp0L/report.json`。正式开放需要官方渠道提供签名、公证、匹配架构的 DMG 和 SHA-256 |

## 工具逐项验收

| 完成 | 工具 ID | macOS 实现和验收重点 |
| --- | --- | --- |
| [ ] | `pdf-page-number` | 验证普通页、旋转页和中文字体的编号位置及输出 PDF |
| [ ] | `pdf-crop` | 验证显示坐标到 PDF 坐标的映射及 Retina 下的裁剪边界 |
| [ ] | `pdf-editor` | 验证对象编辑、撤销、跨页操作和保存重开 |
| [ ] | `pdf-merge` | 按指定顺序合并混合尺寸、中文路径的 PDF |
| [ ] | `pdf-split` | 按范围拆分并核对页数、命名和输出位置 |
| [ ] | `pdf-object-remove` | 验证目标对象移除、邻近内容及透明度保持 |
| [ ] | `pdf-to-ppt` | 核对图片型 PPTX 的页数、分辨率和顺序 |
| [ ] | `pdf-to-image` | 核对批量页码、DPI、透明度和图片格式 |
| [ ] | `pdf-to-word` | 用中英文、表格、扫描件样例核对 DOCX 结构与版面 |
| [ ] | `image-to-pdf` | 核对 EXIF 方向、多图排序及页面尺寸 |
| [ ] | `pdf-to-scan` | 核对栅格化效果、多页内存及输出 |
| [ ] | `pdf-text-markdown` | 核对中英文顺序、页范围及 Markdown 导出 |
| [ ] | `pdf-rotate` | 按页设置角度后重开 PDF 核对方向 |
| [ ] | `pdf-encrypt` | 验证用户和所有者密码及输出权限 |
| [ ] | `pdf-decrypt` | 适配 qpdf，验证空密码、错误密码及批量解密 |
| [ ] | `pdf-compress` | 核对实际压缩路径、目标大小及外观 |
| [ ] | `pdf-enhance` | 对低对比度页面核对增强效果与分辨率 |
| [ ] | `word-to-pdf` | 适配 LibreOffice／UNO 和辅助脚本，验证分页、表格、域、字体和密码 |
| [ ] | `pdf-redact` | 核对脱敏内容无法从副本的文本和独立对象提取 |
| [ ] | `excel-to-pdf` | 适配 LibreOffice／UNO，核对工作表范围、打印区域、公式及分页 |
| [ ] | `ppt-to-pdf` | 适配 LibreOffice，验证幻灯片比例、字体与页序 |
| [ ] | `ppt-to-image` | 沿用 PPT 渲染管线，验证图像格式、透明背景及页数 |
| [ ] | `ppt-images` | 验证 PPTX 内嵌图片提取、同名文件和输出 |
| [ ] | `ppt-text` | 验证结构化提取、AI 流程及导出 |
| [ ] | `ppt-compress` | 验证压缩收益和 PPTX 重开 |
| [ ] | `ppt-outline` | 验证 AI 输出解析、章节编辑和导出 |
| [ ] | `ppt-draft` | 验证模板、字体、图片和可重开的 PPTX |
| [ ] | `ocr-editor` | 接入 macOS OCR 后端，核对文字框、覆盖和 PNG／PDF 导出 |
| [ ] | `table-scan` | 验证中文表格、跨单元格识别和 XLSX 输出 |
| [ ] | `image-crop` | 核对 Retina 坐标、EXIF 方向和输出像素 |
| [ ] | `bg-removal` | 接入 ONNX Runtime CPU，验证透明边缘、模型完整性和取消 |
| [ ] | `image-color-replace` | 核对吸管、连通保护及边缘输出 |
| [ ] | `image-convert` | 核对当前支持格式、批量转换、Alpha 和方向 |
| [ ] | `image-compress` | 验证体积、质量、大图和输出覆盖 |
| [ ] | `image-stitch` | 验证纵向、横向、无缝拼接和长图内存 |
| [ ] | `icon-gen` | 核对现有图标导出格式、透明度和多尺寸输出 |
| [ ] | `convert` | 分架构接入 FFmpeg，核对音频容器、编码参数和中断清理 |
| [ ] | `bpm-detect` | 验证 WebKit 解码路径及已知 BPM 样例 |
| [ ] | `audio-clip` | 核对裁剪起止、编码格式和批处理结果 |
| [ ] | `audio-extract` | 核对多音轨输入、音轨选择和输出时长 |
| [ ] | `screen-recording` | 用 ScreenCaptureKit／AVFoundation 验证屏幕、区域、窗口、音频、摄像头、暂停及保存 |
| [ ] | `video-convert` | 核对视频容器、编码、尺寸和取消后的临时文件 |
| [ ] | `video-frame` | 核对指定时间点、帧数和输出 |
| [ ] | `video-gif` | 核对帧率、循环、尺寸和颜色 |
| [ ] | `markdown-editor` | 验证中英文输入法、粘贴、拖放、预览和当前导出格式 |
| [ ] | `subtitle-workbench` | 验证字幕时间轴、媒体预览和 SRT／VTT 导入导出 |
| [ ] | `meeting-notes` | 对录音、转录、纪要生成和导出分别验收 |
| [ ] | `transcription` | 验证 whisper.cpp、模型下载、离线运行、取消和字幕输出 |
| [ ] | `teleprompter` | 验证窗口、快捷键、滚动和语音跟随 |
| [ ] | `text-stats` | 核对中英文、Emoji、空白和多行计数 |
| [ ] | `text-format` | 验证格式化、换行、Unicode 和复制 |
| [ ] | `bmi-calc` | 验证输入单位、边界值和结果 |
| [ ] | `timestamp-calc` | 验证秒／毫秒、时区及夏令时 |
| [ ] | `mortgage-calc` | 核对还款模式、舍入和明细 |
| [ ] | `interest-calc` | 核对明细、图表和导出报表 |
| [ ] | `password-gen` | 验证字符集、长度、随机生成和复制 |
| [ ] | `color-extractor` | 验证图像和屏幕取色，覆盖权限与 P3／sRGB |
| [ ] | `color-space-compare` | 验证色值换算及边界值 |
| [ ] | `quick-screenshot` | 验证全屏、区域、多显示器、快捷键、OCR 和导出 |
| [ ] | `typing-test` | 验证输入法、键盘布局和进度／统计 |
| [ ] | `quick-launcher` | 验证全局快捷键冲突、窗口定位、工具启动及唤醒 |
| [ ] | `content-search` | 验证授权目录、中文搜索、增量变化和清除索引 |
| [ ] | `document-compare` | 验证支持的输入格式、差异和导出 |
| [ ] | `folder-automation` | 验证目录监听、移动、重复事件及重启恢复 |
| [ ] | `batch-rename` | 验证大小写改名、Unicode 等价名称、冲突和撤销 |
| [ ] | `task-center` | 验证并发、取消、失败详情和跳转到输出 |
| [ ] | `tool-workflows` | 验证跨工具数据传递、中断、重试和结果 |
| [ ] | `file-search` | 使用可移植索引与 FSEvents，验证拼音、外置盘、改名、分页、缩略图和 Finder |
| [ ] | `large-file-cleanup` | 验证目录扫描、容量排序、确认和移入废纸篓 |
| [ ] | `disk-space` | 以卷容量和实际遍历核对权限缺口、APFS、外置盘及空间分布 |
| [ ] | `duplicate-file-cleanup` | 验证重复分组、选留、安全移入废纸篓及错误处理 |
| [ ] | `c-drive-cleanup` | 提供 Mac 系统空间清理。验证用户级可清理项、预览、确认及删除边界 |
| [ ] | `pdf-ai-markdown` | 验证本地提取、AI 结构化、取消及 Markdown 输出 |
| [ ] | `ai-polish` | 验证 Keychain 凭据、润色、重试和复制 |
| [ ] | `ai-translate` | 验证当前在线与离线翻译路径、切换和缺失模型恢复 |
| [ ] | `ai-doc` | 验证 AI 编辑、项目恢复、分页及导出 |
| [ ] | `ai-table` | 验证表格导入、AI 分析、图表和 XLSX 导出 |
| [ ] | `clipboard-history` | 适配 NSPasteboard，验证文本／图片／文件 URL、搜索、重放和隐私控制 |
| [ ] | `taskbar-appearance` | 提供 Dock／菜单栏设置入口，逐项验证可调用的公开接口和原生设置跳转 |
| [ ] | `hardware-overview` | 核对机型、芯片、系统版本和汇总信息 |
| [ ] | `hardware-cpu-memory` | 核对逻辑核、架构、统一内存和实时统计 |
| [ ] | `hardware-gpu-display` | 核对 GPU、显示器、分辨率和缩放 |
| [ ] | `hardware-mainboard` | 提供硬件型号、固件等系统可报告的字段 |
| [ ] | `hardware-storage` | 核对 APFS 卷、外置盘、容量和设备可报告的健康字段 |
| [ ] | `hardware-network-devices` | 核对网卡、状态、地址和设备变更 |
| [ ] | `hardware-power-sensors` | 验证电池、AC 状态及该机型可公开读取的传感器数据 |
| [ ] | `json-tools` | 验证格式化、解析错误及 Unicode 输入 |
| [ ] | `xml-tools` | 验证命名空间、格式化及非法输入 |
| [ ] | `base64` | 验证字节和 Unicode 往返及非法输入 |
| [ ] | `url-codec` | 验证百分号编码、空格、中文和解码错误 |
| [ ] | `uuid` | 验证当前模式的格式和批量生成 |
| [ ] | `jwt` | 验证本地解析、异常输入和现有校验路径 |
| [ ] | `hash-crypto` | 验证各算法已知向量、文件流式校验及现有密文互操作 |

系统等效项按可观察结果验收。Mac 系统空间清理以用户可访问的规则为范围。Dock／菜单栏遇到系统仅提供手动设置的项目时，验收可打开对应原生页面并向用户说明操作；直接修改系统行为列为待验证。硬件字段须区分系统未提供、设备缺失和读取失败。Windows DPAPI 凭据要求在 Windows 上解密，macOS 上由用户重新录入并保存到 Keychain。

## 平台与安装包门禁

- [ ] **基础运行** · 拆出平台 Tauri 配置，确认 macOS 包内只包含本平台适用资源。检查主窗口、辅助窗口、Dock 恢复、菜单、拖放、Finder、快捷键、登录启动、深浅色、输入法、帮助和设置。
- [ ] **数据和系统权限** · 明确数据、缓存和日志路径，验证升级；分别验证屏幕／系统音频、麦克风、摄像头以及需要时的辅助功能。最小化 Tauri capabilities 和系统权限，保留生产包的导航和调试边界。
- [ ] **依赖运行时** · 固定来源、版本、架构、摘要和许可，检查动态库及嵌套签名。验证 Finder 启动且没有 Homebrew、Xcode、Python 或预装 Office 时，用户仍能通过应用取得所需依赖。运行时安装目录保留在用户数据区。
- [ ] **CLI／MCP** · 对 npm 安装产物验证 `doctor`、工具清单、MCP 握手和受支持的命令，核对实际依赖和桌面共用模型路径。
- [ ] **双平台 CI** · Windows 发布门禁与 macOS 编译、浏览器测试分开，真实 WKWebView 原生测试另行记录。固定样例跨系统比较。主分支的现有 Windows 安装和升级保持通过。
- [ ] **两个目标架构的正式产物** · 以同一版本、同一提交生成 arm64 和 x64 DMG。对 App 及嵌套代码验签，完成 Apple 公证和票据附加，检查架构、部署目标、Gatekeeper 放行、挂载及 Applications 安装。验证干净账户首次启动、升级和数据保留。
- [ ] **分发和更新** · 输出各 DMG 的 SHA-256、版本与最低系统版本、构建和验收记录。更新检查按系统、架构和渠道选择具有可用安装包的版本。下载页验证链接和架构提示。
- [ ] **逐项合格** · 当前 93 张工具卡片两种架构全部通过，任何平台等效项仍有行为差异时，确认验收定义并如实记录。

官方参考见 [Tauri 平台配置](https://v2.tauri.app/develop/configuration-files/)、[Tauri DMG](https://v2.tauri.app/distribute/dmg/)、[Tauri 签名与公证](https://v2.tauri.app/distribute/sign/macos/) 和 [Apple ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit)。
