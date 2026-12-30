# ToolKnit Android · 技术体验版

按照 [安卓版实施方案](../docs/ANDROID_APP_IMPLEMENTATION.zh-CN.md) 建立的独立 Tauri 2 工程。应用 ID 为 `com.toolknit.android`，最低 Android 10（API 29），当前体验版本为 `0.1.6`。工具箱延续 [ToolKnit 中文网页版](https://toolknit.com/zh/) 手机端的黑白主题、搜索、收藏夹和分类结构，复用桌面 3.5.0 的核心代码和任务中心。

## 本地构建

当前 Windows 开发环境使用 JDK 17、Android SDK 36、Build Tools 35.0.0 / 36.0.0、NDK 27.2.12479018、Rust 的 `aarch64-linux-android` 目标与 Node.js 24。Android Gradle 工程已生成；npm 和 Cargo 的解析版本均保存在锁文件中。

在仓库根目录执行（SDK/JDK 路径可按自己的安装位置调整）：

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
$env:ANDROID_HOME = (Resolve-Path 'toolknit-desktop/tmp/android-sdk').Path
$env:NDK_HOME = Join-Path $env:ANDROID_HOME 'ndk\27.2.12479018'
$env:Path = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:Path
rustup target add aarch64-linux-android
Set-Location toolknit-desktop
npm ci
Set-Location ../toolknit-android
npm ci --ignore-scripts
npm run build
npm run android:build
```

`npm run android:build` 产生 arm64 调试 APK。`npm run dev` 可在浏览器预览移动端页面，但使用浏览器文件选择及下载作为本地开发环境的输入输出方式。Android 构建通过原生 Rust 命令调用系统文件选择与保存能力。

## 当前试验范围

- 首页工具库、工具搜索、收藏夹、深浅主题、导航、任务状态持久化及运行环境检测。
- 开发者工具支持 JSON、XML、Base64、URL、UUID、JWT 查看、文本和文件 SHA-2 哈希与 AES-GCM 文本加解密。计算工具包含时间戳、利息、房贷和 BMI/体脂估算。
- 文本支持统计、格式化、密码生成、Markdown 编辑与本地草稿、UTF-8 文档对比、SRT/VTT 字幕转换和全屏提词。
- PDF 支持合并、选页提取或逐页拆分、旋转、页码、裁边、对象流压缩、文字提取、转图片 ZIP、转灰度或彩色扫描 PDF、转整页图片 PPTX。PDF.js 离线资源和对应许可打包在 `assets/pdfjs/`。
- 图片支持 JPEG、PNG、WebP 单张及批量转换与压缩、居中裁剪和自由裁边、横纵拼接、多图转 PDF、配色提取、色彩空间对比、颜色替换、PNG/ICO 图标包。动图使用首帧。通用图片限制为长边 8192 像素、2400 万像素，颜色替换最多 800 万像素。
- Android 文件选择后由原生层持有授权对象，前端只传选择序号。文件一般限制为 10 个、输入总量和结果各 32 MiB，PDF 最多 200 页。输出按 512 KiB 分块写入私有临时文件，经系统保存交互发布。
- 文件与效率工具支持 Android 授权目录、文件与文档内容搜索、批量更名和撤销、加密常用语、工具串联、PPT 图片 ZIP 提取与压缩。
- 扫描与文档工具支持离线中英 OCR、截图标注、图像改字、可搜索 PDF、图片或 PDF 表格转 XLSX、PDF 遮盖与基础编辑、Logo 设计。
- 音视频工具支持 WAV、MP3、M4A、FLAC、MP4、WebM、PNG/JPEG、GIF、BPM 测速和字幕选段试听与烧录。会议录音在 Android 前台服务中运行，可暂停、续录及恢复最近一份录音草稿。
- 本地抠图、转写和翻译模型可在对应工具下载、暂停、校验和删除。网络 AI 工具由用户配置 OpenAI 兼容 HTTPS 服务；文档、表格和幻灯片结果可编辑和导出。

当前任务记录保留状态元数据。跨重启继续文件任务、完整真机矩阵及正式签名仍是发布关卡。Android 分享导入单文件上限 5 MiB，较大文件可通过工具内部的系统选择器导入。

## 引擎和模型来源

- 离线媒体引擎使用 FFmpeg.wasm 的 [v0.12.10 源码和构建脚本](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10)，调试 APK 内附 [GPL 许可文本](public/licenses/ffmpeg-core-GPL-2.0.txt)。
- OCR 使用 [Tesseract.js](https://github.com/naptha/tesseract.js) 和 [tessdata_best 的整数量化模型](https://github.com/naptha/tesseract.js-data)。
- 本地模型的来源、版本、大小和权重校验值见 [local-models.js](src/local-models.js)。APK 携带 WebAssembly 运行时，模型权重由用户按需安装。

## 验证

```powershell
Set-Location toolknit-desktop
node scripts/test-developer-toolbox-core.mjs
node scripts/test-pdf-merge-core.mjs
node scripts/test-task-runtime.mjs
node scripts/test-android-m0-browser.mjs
```

最后一项从独立 Android 工程的 `dist` 提供生产静态页面，在手机尺寸的 Chromium 环境核对全部 71 个计划 ID，并验证本地文本、图像、OCR、PDF、Office、文件串联和 WAV 剪辑。可以用 `TOOLKNIT_ANDROID_TEST_OUTPUT` 指定 `tmp/test-runs/` 内的独立验收目录。
