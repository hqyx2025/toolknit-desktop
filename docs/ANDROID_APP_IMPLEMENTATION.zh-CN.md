# ToolKnit 安卓版实施方案

基准日期：2026-12-29 ｜ 桌面版本：3.5.0 ｜ 基准提交：`4f7b03d` ｜ 安卓首发建议版本：`1.0.0`

## 1. 产品范围与当前基础

安卓版面向手机和平板，以随手处理图片、PDF、文字、录音及文件为主要使用场景，延续 ToolKnit 的本地优先、按需安装模型、无需账户即可使用基础工具的设计。联网 AI 功能沿用用户自行配置服务的方式。

本方案以本次检出的桌面源码为准。`toolknit-desktop/index.html` 包含 **95 个唯一工具 ID、12 个分类**，与 3.5.0 版本说明一致。`package.json`、Rust `Cargo.toml` 和 Tauri 配置均为 3.5.0。当前分支 `codex/pdf-word-ocr-stall` 还有未提交的 PDF 转 Word、OCR、翻译及录屏等改动，后续提取共享模块前需锁定通过回归测试的提交。制定本方案时仓库尚无 Android 工程，M0 首轮试验已新建独立移动端入口。

安卓版的发行版本独立管理，同时记录兼容的桌面提交及共享模块版本。下文各项均为待实施或待验证状态，勾选需以可在 Android 真机使用的成果为准。

### 1.1 手机端主要入口

| 页面 | 内容与操作 |
| --- | --- |
| 首页 | 搜索工具、收藏、最近使用、图片转 PDF、图片压缩、PDF 合并、文本处理等高频入口 |
| 工具 | PDF、图片、文字与计算、音视频、文件与效率、开发者、AI；按实际已验收功能动态展示分类 |
| 任务 | 排队、运行进度、取消、失败重试、历史、打开结果、分享及继续处理 |
| 我的 | 深浅主题、语言、存储和缓存、模型管理、AI 配置、隐私、版本和反馈 |

工具页使用纵向可滚动布局，输入素材、预览与参数、开始处理、查看结果四个环节完整保留。支持系统返回键和手势、输入法避让、长按拖动排序、双指缩放、横竖屏与平板适配。系统相册、文件选择器、拍照及其他应用的分享入口统一进入素材处理流程。

## 2. 技术落地方式

建议先验证 **Tauri 2 Android + Kotlin 原生插件 + 既有 JavaScript/Rust 算法**。当前桌面使用 Vite、ES Modules、Tauri 2 和 Windows 原生运行时，已有工具分模块组织，适合逐项抽取算法。Android 工程需独立配置应用 ID（建议 `com.toolknit.android`）、签名、构建资源及权限。最低系统建议 Android 10（API 29），首批真机优先 arm64-v8a；其余 ABI、目标 SDK 和商店提交要求在立项及发版时确认。

建议的工程落点（建立工程后执行，现阶段为路径规划）

```text
toolknit-desktop/          # 现有桌面工程
toolknit-android/          # Android 专用 Vite 入口、页面和 Tauri crate
  src/
    app/                   # 导航、工具目录、任务、设置
    features/              # 移动工具页，沿用已有 tool ID
    platform/              # 文件 URI、相机、相册、分享、任务、密钥
  src-tauri/               # Android command 白名单、构建配置、Kotlin 插件
toolknit-shared/           # 按迁移进度提取的纯业务模块、Rust 库、共享测试样例
```

目录方案以尽量减少正在开发的桌面功能改动为原则。先以小规模技术验证确认 Tauri Android 端的 WebView、IPC、文件处理及 Rust 编译能力，如因桌面依赖耦合或大文件性能未达到验证门槛，再评估 Kotlin/Compose 应用壳结合经过验证的共享引擎。完成验证后记录技术选型，才开始规模迁移。

| 桌面代码与能力 | Android 实施 |
| --- | --- |
| `src/features/*/core.js`、`src/core/` | 提取纯计算、参数校验、格式和文档处理算法；保持桌面和 Android 使用同一套业务测试 |
| `src/features/*/tool.js`、`controller.js`、模板、CSS | 每项保留 ID、输入输出规格与业务流程，重写触控交互和移动布局；逐步迁移无平台耦合的控制器 |
| `src/features/lazy-tools.js`、`src/app/lazy-tool-registry.js` | 复用工具注册、按需加载、生命周期和过期请求校验的设计，建立 Android 功能可用性清单 |
| `src/platform/tauri-runtime.js`、`binary-input.js`、`binary-output.js` | 建立 Android 平台桥，基于 URI 和受控本地临时文件实现读取、分块输出、权限与共享；统一二进制传输接口 |
| `src/app/task-center.js`、`batch-conversion-history.js`、`word-conversion-history.js` | 延用任务阶段、错误和逐文件检查点；Android 使用持久化任务记录及适合任务类型的系统后台执行机制 |
| `src-tauri/src/native_runtime/image`、`pdf`、`ocr`、`media`、`transcription` | 按能力拆出平台无关 Rust 逻辑，Android 补充编解码、JNI/NDK、模型加载及文件授权适配 |
| `src-tauri/src/native_runtime/runner.rs` 与 `tauri.conf.json` | 现有 runner 有 mobile entry point 标记，但包含托盘、Windows 打包及运行时依赖。建立独立 Android runner、capability、资源与构建脚本 |
| `src/locales/zh.json` 与 `en.json` | 复用工具术语与提示；补齐移动端页面、权限与持久化状态文案 |

### 2.1 Android 公共能力和依赖

| 能力 | 实施及验收要求 |
| --- | --- |
| 文件输入输出 | Android Storage Access Framework 文档选择/创建、Photo Picker 图片选择、分享 Intent；通过 `ContentResolver` 读取 `content://` URI，按授权范围访问；持续任务记录可持续授权或受控本地副本。结果保存至用户选定的位置，或由 MediaStore 发布到适合的媒体目录。 |
| 文件权限 | 首发只申请当前操作所需权限。对目录授权、撤销、来源文件移动、云端文件提供器、空间不足和同名文件均给出可恢复流程。 |
| 任务运行 | 原生或 Web Worker 承担重计算；短任务可在应用内取消，适合持久化后台工作采用 WorkManager；录音与录屏等持续采集使用系统允许的前台服务和通知。恢复时核对源文件、参数及已生成结果。 |
| 内存与磁盘 | 按页渲染 PDF、缩略图按需释放、模型按需加载、二进制分块和单重任务调度。输出先写应用私有临时文件，经校验后发布；失败时移除可控残留，保留用户可用的已完成结果。 |
| 本地数据库 | 任务、收藏、常用语、草稿及模型状态持久化。历史条数、文件缓存清理与删除业务数据分别管理。升级测试覆盖数据库迁移与未完成任务。 |
| 本地模型 | 优先验证 ONNX Runtime Android + PP-OCRv5 mobile 现有模型与字典。参照 `native_runtime/ocr/models.json` 的模型字节数和 SHA-256 校验方式，独立准备 Android 运行库；翻译、抠图及 Whisper 按需加载，各自记录体积、耗时、许可证与可用 ABI。 |
| 本地 PDF / 图片 | PDF.js、pdf-lib、docx、ExcelJS、JSZip 等现有 JS 算法在目标 WebView 验证后复用；Rust image/压缩相关算法独立编译。Canvas 容量、透明图像、EXIF 方向、中文字体和 PDF 资源释放需实测。 |
| AI 服务 | 沿用 `src/app/ai-key-store.js`、`ai-request-runtime.js` 和 `src-tauri/src/ai_provider.rs` 的业务约定。使用 Android Keystore 保护持久化密钥，明确发送内容及服务地址，用户主动提交后发出网络请求。 |
| Android 媒体 | 先验证 MediaCodec、MediaExtractor、MediaMuxer 及 Media3 能力；所需编码、GIF、字幕烧录等功能依据格式矩阵补充经过许可审核的 Android 原生库。桌面 FFmpeg 的可执行程序和 DLL 需要另做 Android 移植。 |
| 安全与发布 | APK/AAB 签名、应用独立标识、升级与数据保留、资源和第三方许可清单、正式构建关闭调试；只对移动端已实现 command 开放权限。日志中屏蔽密钥、密码、文件正文和敏感 URI。 |

### 2.2 每项功能实施方法

每个工具按以下顺序推进，避免只完成页面或只完成调用接口。

1. 通过 `index.html` 中的 `data-tool` 及 `src/features/lazy-tools.js` 定位桌面入口，找出实际控制器、核心算法、原生调用和现有测试。
2. 记录桌面有效输入、参数默认值、输出格式、最大限制、异常和任务状态。标出 Android 首期支持的格式及差异。
3. 提取或复用纯算法，补充必要的 Android 平台实现，先跑原有 core 测试和共用样例。
4. 建立手机端工具页，接入统一文件选择、任务、结果保存和分享流程。
5. 对照后文单项验收要求完成模拟器与真机测试，记录实际支持的设备、输入输出样例、耗时、内存与限制。
6. 在 Android 工具目录注册功能并启用入口。完成每一步之后再进入下一批功能。

## 3. 实施顺序及版本里程碑

| 阶段 | 本期新增 | 发布成果 | 验收关卡 |
| --- | ---: | --- | --- |
| M0 | 基础工程 | Android 技术验证与基础工程 | 真机安装、离线启动、系统分享导入、中文文件 URI 读取、保存与再次打开、任务取消、返回键、签名覆盖安装全部成功 |
| M1 | 19 项 | 基础 Alpha，轻量工具 | 搜索、收藏、任务、文字与计算、开发者小工具跑通，离线可用 |
| M2 | 16 项 | **Android 1.0.0 首发**，图片与基础 PDF，累计 35 项 | M1 全部通过；相册/拍照/文件进入工具、批量处理、本地生成、保存/分享、重新导入，核心链路在真机通过 |
| M3 | 17 项 | Android 1.1，扫描识别和文档效率，累计 52 项 | 本地 OCR、PDF 表格和图片工具、授权文件处理、剪贴板常用语、工具串联成功 |
| M4 | 19 项 | Android 1.2，录音、媒体及 AI，累计 71 项 | 录音与转写、常用编解码、字幕、用户配置 AI 等按各自能力验证后开放 |
| M5 | 19 项待验证 | Android 1.3 及后续，进阶引擎 | 依据 Office、PDF 安全与复杂编辑、录屏、文件管理等专项验证结果分批加入 |
| 暂缓 | 5 项 | Windows 专属或暂缺移动使用场景 | 按独立需求决定是否安排 |

阶段推进以验收关卡为准。M2 首发范围优先确保完整文件闭环，再逐步增加需要大型模型和原生引擎的能力。版本号、最低系统和阶段安排为实施建议。

### M0 基础工程（按顺序执行）

- [x] M0-01 建立 Android 工程、锁定 Android SDK/NDK/JDK、Rust 与 npm 依赖及构建脚本；生成 arm64 调试 APK，并在 Android 模拟器安装成功。
- [ ] M0-02 跑通 JS 调用 Rust、Kotlin 插件回传结果、Android 返回键、进后台再恢复以及安全区域适配。
- [ ] M0-03 跑通系统选取 PDF/图片/音频、其他应用分享文件、中文文件名和授权取消；将 20 MiB PDF 分块复制到受控缓存并能校验字节内容。
- [ ] M0-04 跑通系统保存、MediaStore 图片发布、系统分享、同名文件和缓存回收；其他应用能打开输出。
- [ ] M0-05 实现工具目录、首页、搜索、收藏/最近使用、轻量设置、主题与中英文。采用按需加载，手机屏幕上只有已验证的工具入口。
- [ ] M0-06 建立任务状态、进度、取消、错误、重复点击防护、结果检查点、崩溃重启恢复、可脱敏诊断日志与任务页。
- [ ] M0-07 从现有密码生成或 JSON 格式化工具、PDF 合并各选一项打样；测量 CPU、内存、文件大小、缩略预览与触控体验，确认两类工具能共用业务代码。
- [ ] M0-08 固定 Android 技术架构、资源许可与自测脚本；验证签名 debug/release 安装和覆盖升级，提交第一阶段验收结论。

#### M0 首轮试验记录（2026-12-29）

独立工程已建立在 [`toolknit-android/`](../toolknit-android/README.md)，采用 Tauri 2 Android、Vite、Rust 及原生系统选择器。在 Android 15（API 35）模拟器通过 arm64 APK 安装运行，尚需真实手机验证。

| 检查项 | 结果及证据 |
| --- | --- |
| M0-01 构建 | 已完成。JDK 17、SDK 36、NDK 27.2.12479018，锁定 Tauri 2.12.3。APK v2 调试签名验证通过；包名 `com.toolknit.android`，版本 0.1.0，minSdk 29，targetSdk 36，arm64-v8a，约 31.8 MB。 |
| M0-02 原生桥 | Android 运行环境命令返回 `android`，系统返回键从工具页回到首页；长期后台生命周期仍需测试。 |
| M0-03 文件导入 | 系统多选两个 PDF，正确显示中文名称与大小；实际读取约 2.7 MB PDF。20 MiB 压力样例、外部分享、持久授权及相册/音频导入待续。 |
| M0-04 文件输出 | 系统选择保存位置成功；两份 PDF 结果分别为 3 页及 2 页（约 2.7 MB）。验证 512 KiB 分块写入、页序、重新解析和同名保存保留先前结果。MediaStore 与其他应用分享待续。 |
| M0-05 首页 | 工具搜索、收藏、工具箱/任务/我的导航可用。0.1.1 按网页版手机端调整为黑白主题、分类工具库和收藏夹，支持记住深浅主题。中英文切换待续。 |
| M0-06 任务中心 | 复用桌面任务状态与持久化，Worker 可取消合并，覆盖安装后已完成的任务历史保留。恢复未完成任务及结果持久化待续。 |
| M0-07 双工具 | JSON 格式化保留超大整数精度；PDF 合并按文件顺序导出。原有算法测试、任务测试及移动页面回归通过。真机性能基准及设备矩阵待续。 |
| M0-08 发版准备 | 已有可安装调试包、构建说明及浏览器回归脚本。正式签名、第三方资源清单以及真机覆盖测试待续。 |

验收 APK、SHA-256、模拟器截图、回读 PDF 和构建日志位于当前检出的 `toolknit-desktop/tmp/test-runs/android-m0/`。桌面功能清单中的正式验收勾选仍按完整的 Android 验收标准推进。

0.1.1 手机端风格验收记录见 `toolknit-desktop/tmp/test-runs/android-web-style/`，包含升级调试 APK、深浅主题截图及通过系统选择器保存后回读的 PDF。

0.1.2 共开放 11 个安卓工具入口。本轮增加 Base64、URL、UUID、XML、密码生成、时间戳转换、文本统计、PDF 页面提取和 PDF 旋转。PDF 拆分已覆盖选页另存为单个 PDF 的流程。逐页批量导出、复杂选页工作台、完整 M1/M2 清单及实体机验收继续推进。

0.1.2 在 Android 15 模拟器覆盖安装后通过飞行模式启动和七项轻量工具测试。使用 Android 系统文件选择器分别提取和旋转第二页，回读输出确认提取结果为一页、旋转只改变第二页、源 PDF 保持原有校验值。APK、日志、截图和测试样例位于 `toolknit-desktop/tmp/test-runs/android-012/`。

### 桌面大多数功能的实现路径

按第 4 节逐项计数，M1–M4 共 71 个桌面工具入口，其中包括 Android 可以采用等价流程的快捷启动器、任务中心与文件搜索。安卓版 0.1.3 工具库提供 17 个工具入口，另有独立任务中心。统计以实际可操作入口为准。部分工具已有手机基本形态，完整桌面功能细节仍按单项清单验收。

| 后续批次 | 适合优先迁移的能力 | 依赖或验收条件 |
| --- | --- | --- |
| 文档与图像 | PDF 页码、裁剪、原生文字提取、转图片，图片色彩、取色、图标 | 已有文件导入、后台 Worker 和分块输出。PDF 栅格化需通过目标 WebView 和低内存真机测试。 |
| 文本与日常 | 计息、房贷模型、Markdown、提词器、文档对比 | 复用现有算法与交互定义，分段加载编辑器和图表，验证编辑及本地导出。 |
| 照片与文件工作流 | 相册和拍照入口、文件分享、批量重命名、目录索引、PDF 串联 | 依赖 Android 文档选择与目录授权。系统选择器的一组授权可替代桌面的全盘搜索入口。 |
| OCR 与 Office | 扫描表格、图片 OCR、转写、复杂 PDF、Office 转换 | PP-OCR、Whisper 与 Office 渲染各自验证 Android 打包、格式矩阵、内存与渲染质量。 |
| 媒体与系统 | 音视频处理、会议录音、录屏 | 以 Android 编解码器、权限与采集 API 为基础逐项验证。任务栏、C 盘清理与 Win32 全局快捷键保留在桌面场景。 |

0.1.3 增加图片转 PDF、格式转换、压缩、比例裁剪、长图拼接、文本格式化。三种图片格式与 PDF 复用系统选择器和分块保存链路。图片转换和压缩先支持单张，裁剪先支持预设比例居中裁剪，长图拼接和图片转 PDF 支持排序。专用拍照入口、批量压缩、一页一文件和实体手机验收继续推进。

0.1.3 六项新增工具通过移动尺寸浏览器回归。Android 15 模拟器断网覆盖安装后，通过系统选择器分别保存双页图片 PDF、压缩 WebP 和旋转后的 PDF。输出回读核对了横纵页序、WebP 128 × 96 尺寸以及仅指定页旋转。APK、校验值、日志与验收文件位于 `toolknit-desktop/tmp/test-runs/android-013/`。

0.1.4 工具库为 21 项。新增 PDF 加页码、PDF 裁剪、PDF 文字提取和 PDF 转图片。加页码沿用文档顺序，范围决定实际标注的位置；裁剪使用各边百分比；文字提取覆盖可选文字的页面；图片导出一次选一页。独立的 PDF.js Worker、CMap、字体和资源进入 APK，支持本地加载。扫描 OCR、裁剪框编辑和批量转图片继续推进。

0.1.4 四项 PDF 工具通过 Android 15 模拟器断网运行和系统保存。回读检查中文 Markdown、PNG 尺寸及非空像素、裁剪后的页面框、加页码后页数。移动尺寸浏览器另外验证了旋转页裁边、页码内容、无文字层提示和取消。验收产物位于 `toolknit-desktop/tmp/test-runs/android-014/`。

## 4. 95 项桌面功能逐项对照清单

下面按 Android 实施批次排列，每一行对应当前桌面首页的一个唯一 `data-tool`。`复用` 指以现有算法为起点，`适配` 指需要手机 UI、存储或原生桥，`专项验证` 指必须先验证对应引擎和系统能力，`暂缓` 指没有纳入当前 Android 版本计划的 Windows 专属或低价值功能。

### M1 基础工具与导航

#### Android 0.1.6 迁移记录

已接入 M1–M4 全部 71 个桌面工具 ID。Android 工具库有 69 张卡片，快捷启动器和任务中心沿用首页搜索及底部任务入口。四阶段入口数分别为 19、16、17、19。表中复选框用于原方案的完整验收，包含设备矩阵、异常处理、兼容性和性能关卡。

- 文件与文档使用 Android 系统目录授权、照片和分享导入。文件搜索支持中文与拼音，内容搜索支持有文字层的 PDF、TXT 与 Markdown。目录重命名支持预览、部分失败报告和会话内撤销。剪贴板记录和文档索引用 Android Keystore 加密保存在应用私有目录。
- OCR 体验版使用随 APK 携带的 Tesseract 中英文模型。支持截图标注、图片改字与可搜索 PDF、图片表格和 PDF 表格转 XLSX。PDF 遮盖重建全部页面并检验输出中无文字、附件与注释。PDF 编辑支持页面操作、撤销重做及插入图片式文字。
- 媒体使用单线程 FFmpeg WebAssembly。音视频工具支持剪辑、提取、转换、取帧、GIF、BPM 与字幕烧录。会议录音使用 Android 麦克风前台服务，保留最近完成的录音和加密转写草稿。
- 人像与物品抠图、中英转写及本地翻译需要点按下载相应模型。ONNX 权重按固定版本、字节数和 SHA-256 校验。联网 AI 通过用户配置的 HTTPS 服务执行，API 密钥用 Android Keystore 保护。
- 当前主要限制为文件处理通常不超过 32 MiB、PDF 编辑和遮盖最多 40 页、单次转写最多 3 分钟。相机和不同文件提供器、真机内存和耗时、来电中断、各 AI 服务兼容性、扫描表格合并单元格及失败任务跨重启恢复需继续验收。

手机尺寸 Chromium 回归检查了 71 个 ID 的入口，并实测主要本地工作流。阻断远程请求后，验证了中英文转写、英译中和通用物品抠图。中文转写样例能产出时间轴，部分字词需要校对。独立视频样例通过音轨提取、取帧、GIF、MP4 转换和字幕烧录。Android 15 模拟器已覆盖安装、目录授权、拼音搜索、内容索引、更名与撤销、常用语保存及原生录音的暂停、续录和停止。再次覆盖安装后，目录授权、加密常用语和录音草稿仍可读取。

#### Android 0.1.5 迁移记录

该版本提供 37 个工具卡片，另有应用内工具搜索和任务中心，共覆盖 M1–M4 的 39 个原方案 ID。

| 阶段 | 在 Android 已有入口 | 仍待补齐的重点 |
| --- | ---: | --- |
| M1 | 19 / 19 | 分享文件自动建议、任务失败重试与结果定位、文本繁简选项 |
| M2 | 16 / 16 | 相机和分享入口、图片拖拽裁剪、批任务逐项恢复、PDF 裁剪预览和压缩深度 |
| M3 | 2 / 17 | 已有文档对比和整页图片 PDF 转 PPT；待迁移其他 15 项 |
| M4 | 2 / 19 | 已有提词器和 SRT/VTT 文本编辑、偏移、保存；字幕选段、试听和烧录待续 |

本批次复用桌面 JWT、利息、房贷、BMI、配色、颜色空间、Markdown、文档对比、字幕、图片颜色替换和 ICO 算法。哈希使用 Web Crypto 的 SHA-256、SHA-384 和 SHA-512。AES-GCM 文本加解密使用带随机盐的 PBKDF2 和 `TK1` 封装。PDF 压缩当前采用对象流重打包，未缩小时保留原大小。PDF 图片、逐页拆分和批量图片处理支持 ZIP 输出。现有文件上限仍为 32 MiB。

移动尺寸 Chromium 回归通过。Android 15 arm64 模拟器覆盖安装后，断网验证了 SHA-256、Markdown 公式及 Mermaid 渲染，并通过系统选择器导入两页 PDF、保存 PPTX。实体设备验收继续列入发布关卡。

| 状态 | 功能 / 桌面 tool ID | 落实方式 | 单项验收 |
| --- | --- | --- | --- |
| ☐ | JSON 格式化 `json-tools` | 复用 `developer-toolbox` | 格式化、压缩、校验与错误位置 |
| ☐ | Base64 `base64` | 复用 | 中文、Emoji、非法输入、双向转换 |
| ☐ | URL 编解码 `url-codec` | 复用 | 参数、中文、转义与错误提示 |
| ☐ | UUID `uuid` | 复用 | 安全随机、批量生成、一键复制 |
| ☐ | JWT 查看 `jwt` | 复用 | Header/Payload 可读、过期时间、提示签名未验证 |
| ☐ | XML 工具 `xml-tools` | 复用 | 格式化保留 CDATA、混合内容与错误反馈 |
| ☐ | Hash & Crypto `hash-crypto` | 复用 `crypto`，按算法验证 Web Crypto/Rust | 哈希测试向量、文件哈希、对称加解密往返 |
| ☐ | 密码生成器 `password-gen` | 复用 `password-generator` | 长度、字符集、排除项、随机生成与复制 |
| ☐ | 时间戳计算 `timestamp-calc` | 复用 `timestamp-calculator` | 秒/毫秒转换、本地时区及 UTC |
| ☐ | 利息计算 `interest-calc` | 复用 `interest-calculator` | 零利率、小数期限、分页明细及 CSV |
| ☐ | 房贷计算 `mortgage-calc` | 复用 `mortgage-calculator` | 等额本金/本息结果与桌面样例一致 |
| ☐ | BMI/体脂计算 `bmi-calc` | 复用 `bmi-calculator` | 合法输入结果与边界提示、单位一致 |
| ☐ | 文本统计 `text-stats` | 复用 | 中英混排、字数、行数与复制结果 |
| ☐ | 文本格式化 `text-format` | 复用 | 换行、空白、大小写、繁简等现有选项回归 |
| ☐ | 配色提取 `color-extractor` | 适配相册与颜色选择 | 选图取色、颜色值与复制 |
| ☐ | 颜色空间对比 `color-space-compare` | 复用/触控适配 | 色值转换、颜色预览一致 |
| ☐ | Markdown 编辑 `markdown-editor` | 复用编辑与渲染算法 | 中文、表格、公式、图表、草稿和本地导出 |
| ☐ | 快捷启动器 `quick-launcher` | 适配为应用内搜索与分享入口，复用 `workbench/launcher-core.js` | 按工具名/关键词打开，文件自动建议兼容工具 |
| ☐ | 任务中心 `task-center` | 适配 `productivity` 与 `app/task-center.js` | 进度、取消、失败重试、结果定位、重启历史 |

### M2 图片和 PDF 首发工具

| 状态 | 功能 / 桌面 tool ID | 落实方式 | 单项验收 |
| --- | --- | --- | --- |
| ☐ | 图片裁剪 `image-crop` | 复用裁剪逻辑，适配图集/拍照和双指操作 | 常用比例、自由裁剪、EXIF 方向、原图保留 |
| ☐ | 图片格式转换 `image-convert` | 适配 `image-batch` 与 native image，首批 JPEG/PNG/WebP | 透明通道、批量保存、尺寸和 MIME 一致 |
| ☐ | 图片压缩 `image-compress` | 复用 `image-batch` 参数及 Rust 压缩 | 质量预览、大小对比、失败重试与单项恢复 |
| ☐ | 长图拼接 `image-stitch` | 适配原生拼接、触控排序 | 横/纵向、间距、大小限制、结果可分享 |
| ☐ | 图片颜色替换 `image-color-replace` | 复用颜色算法，适配触控取样 | 容差、颜色预览、透明度与导出 |
| ☐ | 图标生成 `icon-gen` | 复用 `icon-generator` | 多尺寸、PNG 与可用图标包导出 |
| ☐ | 图像转 PDF `image-to-pdf` | 复用 `core.js`、`export.js` 与现有 Worker 方案，按需解码 | 多选/拍照、拖动排序、页面方向/尺寸、导出顺序一致 |
| ☐ | PDF 合并 `pdf-merge` | 复用 `exporter.js`、缩略图管理 | 三份不同大小 PDF 排序合并，原内容与页序正确 |
| ☐ | PDF 拆分 `pdf-split` | 复用选页、导出 Worker | 任意页、区间、逐页拆分、输出文件命名 |
| ☐ | PDF 旋转 `pdf-rotate` | 复用页面处理 | 单页/多页旋转，页面内容及方向正确 |
| ☐ | PDF 裁剪 `pdf-crop` | 复用参数与页面裁剪算法，适配手势 | 裁剪边界、所选页及预览导出一致 |
| ☐ | PDF 加页码 `pdf-page-number` | 复用页码排版与字体 | 起始页码、位置、页码范围、文字可检索 |
| ☐ | PDF 转图片 `pdf-to-image` | PDF.js 分页渲染，按需输出 MediaStore/文件 | 页选、清晰度、顺序、PNG/JPEG 可读 |
| ☐ | PDF 转扫描件 `pdf-to-scan` | 复用栅格化参数、分段写入 | 选页、分辨率、灰度/彩色、输出可重新打开 |
| ☐ | PDF 文本/Markdown 提取 `pdf-text-markdown` | 复用 `pdf-text-extract`，先支持原生文字 PDF | 中文、分页、复制及 TXT/Markdown 导出；扫描页可识别为需 OCR |
| ☐ | PDF 压缩 `pdf-compress` | 复用图片压缩和 PDF 导出流程，验证 Android 内存 | 页数完整、原生文字保留、体积反馈、取消与损坏文件处理 |

### M3 扫描、文档和文件效率

先完成本地 OCR 模型安装及识别公共能力，再实施相关工具。OCR 的第一组基准样例应覆盖打印体中英文、手机拍照旋转和扫描 PDF；按真实识别效果开放扫描相关功能。

| 状态 | 功能 / 桌面 tool ID | 落实方式 | 单项验收 |
| --- | --- | --- | --- |
| ☐ | OCR 改字 `ocr-editor` | 迁移 PP-OCRv5 与 `ocr-editor/core.js`，手机触控调整文字框 | 识别、原字覆盖、校正、撤销、PNG/可搜索 PDF 输出 |
| ☐ | 表格扫描 `table-scan` | 复用 `document-capture/table*` 与 OCR | 拍照表格识别、逐格校对、XLSX 导出 |
| ☐ | PDF 转 Excel `pdf-to-excel` | 迁移 `document-capture/pdf-table*` | 文本 PDF 和扫描表格分别识别，合并单元格、数值校验及 XLSX |
| ☐ | 图片背景移除 `bg-removal` | 验证 ONNX Android 分割模型，复用图像后处理 | 人像/物品样例、透明 PNG、取消/模型缺失提示 |
| ☐ | 快速截图 `quick-screenshot` | 移动端改为从系统截图/相册/分享导入立即标注、OCR；适配 `quick-screenshot` 算法 | 矩形、箭头、马赛克、文字、撤销、识别与导出 |
| ☐ | PDF 遮盖 `pdf-redact` | 复用 `document-capture/redaction.js`，验证彻底移除敏感内容 | 选区域遮盖后重新提取文本/检查对象和元数据，源文件保留 |
| ☐ | PDF 编辑器 `pdf-editor` | 分阶段适配工作台：先空白/注释、页面管理、基本文字与图片插入 | 双指缩放、页面定位、撤销重做、保存后重新打开；复杂对象编辑后续单独验收 |
| ☐ | PDF 转 PPT `pdf-to-ppt` | 复用选页与整页图像 PPTX 生成 | 选页、DPI 档位、MIME/尺寸、PPTX 每页图像正常打开 |
| ☐ | PPT 图片提取 `ppt-images` | 复用 PPTX 包解析和图片导出 | 常见 PPTX 多图提取、同名处理、ZIP 输出 |
| ☐ | PPT 压缩 `ppt-compress` | 复用 `ppt-workflows` ZIP/图像压缩 | 页数和文字保留、图片压缩、PowerPoint/WPS 可读 |
| ☐ | 文档对比 `document-compare` | 复用 `workbench/diff-core.js`，适配单列差异视图 | 中文、长文本逐行差异及文件导入 |
| ☐ | 文件快速搜索 `file-search` | 用户授权目录、本机已导入文件与允许访问的媒体，复用匹配筛选逻辑 | 中文/拼音、类型、排序、失效授权恢复 |
| ☐ | 文档内容搜索 `content-search` | 复用 `workbench/search-core.js` 与授权目录索引策略 | 搜索 TXT/Markdown/可抽取文字的 PDF，增量更新、暂停和重启 |
| ☐ | 批量重命名 `batch-rename` | 复用 `productivity/rename-core.js`，基于可写文档 URI | 预览、序号/日期/正则、文件名冲突、部分失败与可撤销性 |
| ☐ | 工具串联 `tool-workflows` | 复用 `productivity/workflow-core.js`，接入移动任务中心 | 图片转 PDF→页码、PDF 合并→页码、灰度/倒序预设，逐步失败可恢复 |
| ☐ | 剪贴板历史/常用语 `clipboard-history` | 适配主动粘贴、显式收藏和历史搜索；Android 前台访问约束 | 手动保存文字、搜索、收藏、复制、删除与数据加密 |
| ☐ | Logo 设计 `logo-design` | 适配已有编辑器的手机画布和操作面板 | 编辑文字和图形、预览、导出 PNG/SVG（以实际支持格式为准） |

### M4 录音、音视频和 AI

先实施本机录音、媒体编解码桥及安全的 AI 服务桥。模型下载应能暂停、校验损坏与重试，录音/录屏须有系统可见状态；无权限时仍保留可用的文件导入功能。

| 状态 | 功能 / 桌面 tool ID | 落实方式 | 单项验收 |
| --- | --- | --- | --- |
| ☐ | 音频剪辑 `audio-clip` | Android 媒体桥、复用 `audio-tools` 参数 | 波形、起止点、试听、导出对应时长 |
| ☐ | 音频提取 `audio-extract` | Android 媒体桥 | 从支持的视频容器提取音轨，音频可播放 |
| ☐ | 音频转换 `convert` | 适配 `audio-convert` | 支持格式矩阵、采样率、批量、取消、失败恢复 |
| ☐ | 视频单帧 `video-frame` | Android 媒体帧提取 | 定位帧、方向正确、PNG/JPEG 保存 |
| ☐ | 视频转 GIF `video-gif` | 编码专项并适配 `video-tools` | 选区间、尺寸、帧率、GIF 可播放且内存受控 |
| ☐ | 视频转换 `video-convert` | Android 编解码桥 | 目标格式矩阵、分辨率、音视频时长及同步、批量任务 |
| ☐ | BPM 测速 `bpm-detect` | 复用 `audio-tools` 节拍算法及 Android 解码 | 标准节拍样例、文件读取与结果稳定 |
| ☐ | 提词器 `teleprompter` | 全屏触控滚动，复用文本和速度逻辑 | 导入台词、速度/字号、镜像、暂停与恢复 |
| ☐ | 音视频转文字 `transcription` | 验证 Android Whisper 引擎/模型、现有转写参数和分段结构 | 离线中英音频、时间戳、取消、TXT/SRT/VTT（按实际支持） |
| ☐ | 会议录音与纪要 `meeting-notes` | 迁移 `meeting/core.js`，Android 麦克风、草稿与转写；AI 纪要按需请求 | 录音、暂停续录、锁屏、来电、草稿恢复、时间戳编辑、TXT/Markdown、纪要原文引用 |
| ☐ | 字幕工作台 `subtitle-workbench` | 复用 `workbench/subtitle-core.js`、时间轴及转写 | SRT/VTT 导入编辑导出、按文本选段、试听与烧录（后处理支持后开放） |
| ☐ | AI 文字润色 `ai-polish` | 复用提示词、结果格式及移动 AI 配置 | 选文→发送→结果比较、可取消及复制 |
| ☐ | AI 智能翻译 `ai-translate` | 复用 AI 翻译流程、独立验证本地中英翻译组件 | 中文/英文转换、长文本、错误重试；本地模型可在断网时运行 |
| ☐ | AI 文档生成 `ai-doc` | 复用 `ai-document` | 输入、结构化内容编辑、DOCX 导出 |
| ☐ | AI 表格生成 `ai-table` | 复用 `ai-table` 和 ExcelJS | 表头、单元格编辑、XLSX 导出，校验异常响应 |
| ☐ | PDF AI 转 Markdown `pdf-ai-markdown` | 复用抽取和 AI 转换流程 | 选页、明确提交范围、长输入分段、本地 Markdown 导出 |
| ☐ | PPT AI 文本提取 `ppt-text` | 复用 `ppt-workflows` 与 AI 服务 | 页面选择、文本提取、结果复制/导出 |
| ☐ | PPT AI 大纲 `ppt-outline` | 复用大纲生成与编辑 | 多页大纲、修改、失败重试、导出 |
| ☐ | PPT AI 草稿 `ppt-draft` | 复用现有 PPTX 生成和内容编辑流程 | 多页可编辑 PPTX、预览与导出，高页数专项负载测试 |

### M5 复杂引擎及系统能力专项

以下工具逐项建立专项验证记录。验证通过并完成用户操作闭环后，才进入 Android 工具目录。

| 状态 | 功能 / 桌面 tool ID | 落实方式 | 单项验收 |
| --- | --- | --- | --- |
| ☐ | PDF 加密 `pdf-encrypt` | 专项验证 pdf-lib-plus-encrypt / Android PDF 安全引擎 | 加密后正确密码打开，错误密码拒绝，权限及输出校验 |
| ☐ | PDF 解密 `pdf-decrypt` | 专项验证 QPDF Android 库或兼容引擎 | 授权密码、单/多文件、错误密码、原文件保留且输出可读 |
| ☐ | PDF 文字增强 `pdf-enhance` | 专项验证图像/文字增强及流式导出 | 扫描件可读性、页面完整性、清晰度和资源上限 |
| ☐ | PDF 水印/对象移除 `pdf-object-remove` | 专项验证 `pdf-object-remove/core.js`、内容流与对象定位 | 独立目标对象可移除，正文和其他图形内容保留 |
| ☐ | PDF 转 Word `pdf-to-word` | 锁定桌面稳定提交，验证 PDF.js/docx、OCR 场景与文档编辑器 | 原生文字、扫描件、结构/图形、可编辑 DOCX，长文档内存测试 |
| ☐ | Word 转 PDF `word-to-pdf` | 先验证 Android 可嵌入 Office 渲染引擎、中文字体、授权与包体 | DOCX/DOC 支持、页数/页面布局、表格和字体；批量、ZIP、水印、域和加密逐项补齐 |
| ☐ | Excel 转 PDF `excel-to-pdf` | Office 引擎专项，复用工作表和打印设置 | XLSX/XLS/ODS 格式矩阵、横纵纸张、分页、打印区域与缩放 |
| ☐ | PPT 转 PDF `ppt-to-pdf` | Office 渲染引擎专项 | PPT/PPTX 格式矩阵、字体、顺序、图文位置 |
| ☐ | PPT 转图片 `ppt-to-image` | 复用已经通过的 Office/PDF 渲染引擎 | 选页、DPI、每页图像尺寸和顺序 |
| ☐ | 屏幕录制 `screen-recording` | MediaProjection、前台服务、Android 编码器；适配录后编辑 | 系统授权、屏幕画面、麦克风/允许捕获的应用音频、停止与恢复、裁剪及保存 |
| ☐ | 文件夹自动处理 `folder-automation` | 授权目录 + 可恢复的定时/手动处理规则 | 复制归档、转换/压缩、重复处理防护、授权失效可恢复 |
| ☐ | 大文件清理 `large-file-cleanup` | 授权目录只读扫描及显式确认删除 | 文件大小排序、删除目标预览、拒绝/取消安全处理 |
| ☐ | 重复文件清理 `duplicate-file-cleanup` | 复用哈希策略，适配 Android 文件读取与删除授权 | 同内容确认、保留选项、批量处理与失败明细 |
| ☐ | 磁盘空间分析 `disk-space` | 复用可授权目录统计，适配图表 | 目录占用汇总、停止扫描、数据范围准确 |
| ☐ | 设备概览 `hardware-overview` | Android API 获取允许访问的设备信息 | 品牌、型号、Android 版本、公开配置字段 |
| ☐ | CPU 与内存 `hardware-cpu-memory` | Android 可用公开 API，记录可查询字段 | 内存总量/可用量、公开处理器信息 |
| ☐ | 磁盘与健康 `hardware-storage` | Android 存储统计公开 API | 容量/可用空间、用户授权范围内的明细 |
| ☐ | 网络与设备 `hardware-network-devices` | 查询当前允许获取的连接状态 | 网络类型、连接状态、权限拒绝时的状态 |
| ☐ | 电源与传感器 `hardware-power-sensors` | Android 电池及公开传感器能力 | 电量、充电状态、可用传感器列表 |

### 暂缓：桌面专属或移动价值有限的功能

| 状态 | 功能 / 桌面 tool ID | 当前 Android 决策 |
| --- | --- | --- |
| ☐ | C 盘清理 `c-drive-cleanup` | Windows 系统盘能力；Android 使用授权目录内的清理工具以及系统存储设置 |
| ☐ | 任务栏外观 `taskbar-appearance` | Windows 11 任务栏功能；手机端仅配置 ToolKnit 自身外观 |
| ☐ | 主板与固件 `hardware-mainboard` | Android 公开系统 API 的信息有限，先由设备概览承担可获取字段 |
| ☐ | 显卡与显示器 `hardware-gpu-display` | 先由设备概览提供基本屏幕信息，独立 GPU 检查工具待实际需求验证 |
| ☐ | 打字测试 `typing-test` | 手机输入法与桌面键盘测速场景不同；待明确触屏或外接键盘版本需求 |

## 5. 桌面公共功能及 Android 特殊适配

下列能力不属于首页独立的 95 个工具 ID，按跨工具基础设施安排实施。

| 桌面能力 | Android 落地安排 |
| --- | --- |
| 一键记录模式、开机自启、历史悬浮窗、全局热键 | M1/M3 实现最近使用、主动粘贴/保存常用语、App 分享入口和系统快捷方式；后续评估系统允许的通知快捷操作。 |
| 截图翻译 | M3 完成截图导入与本地 OCR，M4 验证中英本地翻译模型，提供识别结果编辑、翻译、复制与导出。 |
| 系统设置、窗口尺寸、托盘、显示设置 | M1 实施 App 内主题、字号、语言和设置；需要调整系统项目时打开对应 Android 系统设置页。 |
| 桌面悬浮录屏工具栏、窗口/区域选择、镜头平滑跟随 | M5 先验证系统录屏授权、通知控制及录后编辑；录屏范围和应用音频依据设备及系统版本能力展示。 |
| 输出目录、桌面文件夹定位 | M0 手机端采用系统保存位置、应用内任务结果和文件分享，记住用户允许的可持续目录授权。 |
| 依赖安装管理 | M3/M4 建立模型管理，公共原生库纳入 APK/AAB 构建，模型资源支持版本固定、校验、空间检查、进度、删除和重新安装。 |
| CLI / MCP 78 项能力 | Android 首发聚焦手机交互，跨端可复用算法与输入输出契约。CLI/MCP 独立保留其原有发行方式。 |
| 自定义背景、主题、诊断、帮助与反馈 | M1 先提供主题、字号、语言、缓存、版本和基本诊断，M3 补充模型及文件任务诊断。 |

## 6. 测试及发布标准

### 6.1 每项工具验收记录

每完成一个工具，在对应清单勾选，并填写实际记录。建议统一使用下列字段，附输入样例与输出可复验路径。

| 事项 | 验收记录内容 |
| --- | --- |
| ID / 版本 | 桌面 tool ID、Android 版本、源码提交 |
| 实现 | 复用的核心文件、Android 适配文件、支持格式及参数差异 |
| 基础测试 | 桌面原有 core/contract 测试结果，共享样例结果；Android 真机成功导入与输出 |
| 异常测试 | 非法输入、空文件、取消、权限拒绝、空间不足、后台恢复、连续重复运行 |
| 数据保护 | 原文件、输出不覆盖、密钥/密码保护、日志脱敏及缓存回收 |
| 性能 | 设备型号/系统版本、输入大小/页数、耗时、峰值内存、输出大小及实际支持上限 |
| 完成状态 | 未开始 / 开发中 / 待专项验证 / 已验收，以及测试样例位置 |

### 6.2 首发质量门槛（建议目标，M0 实测后调整）

- 至少 3 台 Android 真机，覆盖最低支持系统、中间系统和当前目标 SDK；另覆盖小屏、较大屏，以及一台 4 GB 内存档设备。模拟器用于权限和生命周期回归。
- 建议冷启动至可操作首页 ≤ 3 秒（在指定基准设备测试），基础计算和小文本操作 ≤ 300 ms；文件处理显示进度及取消入口。
- 首发基准样例使用 20 张手机照片、20 页原生文字 PDF 和 5 页扫描 PDF；另用较大或损坏文件验证内存限制和错误处理。大文件任务上限按真机数据确定。
- 连续执行 10 次图片批处理、PDF 合并与拆分，检查内存持续增长、临时文件、取消状态、结果一致性。
- 飞行模式下首发基础工具可运行；无模型或网络的功能给出明确状态，已下载本地模型的离线能力通过实测。
- 完成文件导入、修改、任务取消/恢复、保存、分享、重新打开的全链路验证；接收外部分享时校验 MIME、文件数、文件大小和真实内容。
- 正式 APK 关闭调试，安装覆盖升级保留设置及历史，签名保持一致，发布 APK/AAB 校验值及第三方许可信息。商店要求及 SDK 版本以实际发行渠道提交当日核查为准。

### 6.3 测试复用与产物管理

已有参考用例包括 `toolknit-desktop/scripts/test-developer-toolbox-core.mjs`、`test-interest-calculator-core.mjs`、`test-image-to-pdf-core.mjs`、`test-pdf-merge-core.mjs`、`test-pdf-split-core.mjs`、`test-image-stitch-core.mjs`、`test-task-runtime.mjs`、`test-meeting.mjs` 及 `test-ocr-editor.mjs` 等。开发共用模块时同步验证桌面现有 core、工具契约、架构及安全测试，避免移动端迁移造成桌面回归。

按仓库 `AGENTS.md`，临时输入、截图、验收 APK、日志与配置放在当前检出的 `toolknit-desktop/tmp/` 下。每次独立测试使用 `toolknit-desktop/tmp/test-runs/` 中的独立子目录，固定可复现的样例放到 `toolknit-desktop/scripts/fixtures/`。

## 7. 当前版本依据与后续验证入口

| 内容 | 当前仓库依据 |
| --- | --- |
| 版本、95 项分类和产品定位 | [README.md](../README.md)、[3.5.0 版本说明](desktop-update.md)、[changelog.md](../changelog.md) |
| 完整工具 ID、入口及加载关系 | [index.html](../toolknit-desktop/index.html)、[lazy-tools.js](../toolknit-desktop/src/features/lazy-tools.js) |
| 模块架构 | [V3 架构维护规范](v3-architecture-maintenance.md)、[features 目录](../toolknit-desktop/src/features)、[平台层](../toolknit-desktop/src/platform) |
| Tauri 与 Windows 依赖 | [Cargo.toml](../toolknit-desktop/src-tauri/Cargo.toml)、[tauri.conf.json](../toolknit-desktop/src-tauri/tauri.conf.json)、[原生 runner](../toolknit-desktop/src-tauri/src/native_runtime/runner.rs) |
| OCR 模型和任务状态 | [OCR 模型清单](../toolknit-desktop/src-tauri/src/native_runtime/ocr/models.json)、[任务中心](../toolknit-desktop/src/app/task-center.js) |
| 文档和效率工作台 | [WORKBENCH.zh-CN.md](WORKBENCH.zh-CN.md)、[PRODUCTIVITY.zh-CN.md](PRODUCTIVITY.zh-CN.md) |

Android 端的运行时兼容性、目标 SDK、应用商店政策及所提引擎可用性，需要在 M0/M5 技术验证中按当时官方文档确认。M0 已完成首轮 Android 模拟器打样，真机测试以及后续版本范围仍按阶段推进。
