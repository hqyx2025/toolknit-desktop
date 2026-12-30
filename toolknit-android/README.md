# ToolKnit Android · M0 技术体验版

按照 [安卓版实施方案](../docs/ANDROID_APP_IMPLEMENTATION.zh-CN.md) 建立的独立 Tauri 2 工程。应用 ID 为 `com.toolknit.android`，最低 Android 10（API 29），当前体验版本为 `0.1.4`。工具箱延续 [ToolKnit 中文网页版](https://toolknit.com/zh/) 手机端的黑白主题、搜索、收藏夹和分类结构，复用桌面 3.5.0 的核心代码和任务中心。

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
npm ci
npm run build
npm run android:build
```

`npm run android:build` 产生 arm64 调试 APK。`npm run dev` 可在浏览器预览移动端页面，但使用浏览器文件选择及下载作为本地开发环境的输入输出方式。Android 构建通过原生 Rust 命令调用系统文件选择与保存能力。

## 当前试验范围

- 首页工具库、工具搜索、收藏夹、深浅主题、导航、任务状态持久化及运行环境检测。
- 开发者工具支持 JSON 和 XML 格式化、Base64 和 URL 编解码，以及 UUID v4 批量生成。文本和实用工具支持字符与行数统计、文本格式化、时间戳转换与密码生成。
- PDF 合并支持批量导入、调整文件顺序及导出。PDF 页面提取将指定页面保存为一份新 PDF，PDF 旋转可指定页码与角度。新增指定页面加页码、按比例裁边、单页导出 PNG/JPEG，以及有文字层的页面选页导出 TXT/Markdown。PDF 文件任务支持取消、系统保存及任务记录。试验上限为 10 个文件、32 MiB 输入总量及输出大小、200 页。PDF.js 的离线资源及相应许可打包在 `assets/pdfjs/`。
- 图片支持 JPEG、PNG、WebP 单张转换与压缩、按比例居中裁剪、横纵拼接、多图转 PDF。每次最多选择 10 张、共 32 MiB，单张图片上限为长边 8192 像素且总像素不超过 2400 万。动图使用首帧。图片转 PDF 可选 A4 或原图尺寸，嵌入图片最长边上限为 2200 像素。
- Android 文件选择后由原生层持有授权对象，前端只传选择序号。PDF 和图片共用 512 KiB 分块保存至私有临时文件的流程，系统交互选取目标文件后由原生层复制结果。

M0 的外部分享 Intent、文件持久授权、输入缓存、系统恢复与正式发布签名等公共能力仍需继续开发。当前体验版任务记录仅保留状态元数据，重启中断的 PDF 合并需要重新选取文件。

## 验证

```powershell
Set-Location toolknit-desktop
node scripts/test-developer-toolbox-core.mjs
node scripts/test-pdf-merge-core.mjs
node scripts/test-task-runtime.mjs
node scripts/test-android-m0-browser.mjs
```

最后一项从独立 Android 工程的 `dist` 提供生产静态页面，在手机尺寸的 Chromium 环境验证移动布局、离线文字工具、PDF 页码校验、合并、提取、旋转与保存。可以用 `TOOLKNIT_ANDROID_TEST_OUTPUT` 指定 `tmp/test-runs/` 内的独立验收目录。
