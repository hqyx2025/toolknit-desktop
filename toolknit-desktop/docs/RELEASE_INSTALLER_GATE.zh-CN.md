# 正式 NSIS 安装包上传前验收

Release 必须先通过生产浏览器、原生内存和现有发布检查，再构建正式 NSIS。构建前验证旧版升级基线配置；构建后只接受本次生成、版本一致且 SHA256 明确的安装器和原生可执行文件。验收成功后才写校验文件，并将精确路径传给 Release 上传步骤。

Tauri CLI 2.11.2 打包时会将原生 exe 中唯一的 `__TAURI_BUNDLE_TYPE_VAR_UNK` 改为 `__TAURI_BUNDLE_TYPE_VAR_NSS`，打包后恢复构建目录的原 exe，所以两者 SHA256 正常情况下不同。`verify-release-installer-payload.mjs` 用 7-Zip 只解出指定应用 exe，在内存中对同次构建原 exe 做这一次完整标记替换，要求其余每个字节完全一致。标记缺失、重复或任意其他差异均失败；报告同时保留原始构建与实际安装 payload 散列。安装后的硬校验使用经过该验证的 payload SHA256，不能直接传原始构建 exe SHA256。

仓库管理员须在 Actions repository variables 配置：

- `TOOLKNIT_UPGRADE_BASELINE_URL`：可信 HTTPS 来源的正式 Windows x64 NSIS 安装器。
- `TOOLKNIT_UPGRADE_BASELINE_SHA256`：该固定文件的 64 位十六进制 SHA256，独立核实后填写。
- `TOOLKNIT_UPGRADE_BASELINE_VERSION`：旧版 `x.y.z`，必须严格小于当前候选版本。

项目没有可自动选择且可核验的公开旧版 GitHub Release，本仓库没有填入猜测的下载地址。缺少上述配置会在依赖安装和正式构建之前失败。更换升级基线时同时更新地址、散列和版本；下载内容与散列不符直接终止。

`scripts/qa-release-installer.ps1` 实际验证：

1. 当前正式候选包静默安装到包含空格和中文的目录，核验 HKCU 版本、安装路径和可执行文件 SHA256。
2. 在真实交互桌面启动应用，通过原生窗口句柄、对应 WebView2 子进程和 UI Automation 的文档/首页元素验证页面已渲染，并截图。
3. 卸载后安装真实旧版本，在实际 KnownFolder 的核心配置和应用/WebView 数据目录写入合成数据。
4. 用同一候选包升级，核验旧安装位置、版本、可执行文件及所有合成数据散列；再次启动首页。
5. 默认卸载后核验可执行文件和注册项移除，用户数据仍保留。

正式构建不启用 `qa-devtools` 或调试端口。该门禁验证安装生命周期与首页，不能替代每项工具的功能测试，也不覆盖所有历史版本、每台硬件或所有 Windows 策略。

GitHub 托管分支尚未在远端 Actions 实跑；它要求 runner 提供真实交互桌面，Session 0 会明确失败，不会跳过首页检查。截图是补充证据，屏幕捕获不可用时记录原因，窗口/WebView/UI Automation 首页检查仍为硬断言。

本机只能通过 `scripts/qa-release-installer-vm.ps1` 执行：它要求项目临时目录内、关机且无联网交换机的 QA 父 VM，以新差分盘创建独立来宾；通过 PowerShell Direct 复制明确的包，核对来宾 UUID/无默认网关，再在已登录桌面的 InteractiveToken 中执行。结束后移除临时 VM 注册，保留差分盘和证据，并校验父盘前后 SHA256 及关机状态。父 VM 不启动，不向宿主安装。

示例参数应全部换成当次实际产物和已核实的散列：

```powershell
node scripts/verify-release-installer-payload.mjs `
  --installer '<本轮正式安装包绝对路径>' `
  --build-binary '<同次构建原始exe绝对路径>' `
  --output 'tmp/test-runs/本轮独立目录'
# 从以上 payload.json 读取 candidateBinarySha256，再执行：
./scripts/qa-release-installer-vm.ps1 `
  -CandidateInstaller '<本轮正式安装包绝对路径>' `
  -CandidateSha256 '<当次安装包SHA256>' `
  -CandidateBinarySha256 '<payload.json的candidateBinarySha256>' `
  -CandidateBuildBinary '<同次构建原始exe绝对路径>' `
  -CandidateVersion '3.4.0' `
  -BaselineInstaller '<正式旧版包绝对路径>' `
  -BaselineSha256 '<已核实旧版安装包SHA256>' `
  -BaselineVersion '3.3.0' `
  -CredentialPath '<QA来宾凭据clixml路径>'
```

测试的 TEMP/TMP、日志、截图、安装路径和配置均放在该次测试目录下；正式应用自身使用来宾实际 KnownFolder，隔离边界是可丢弃虚拟机。报告保存在 `tmp/test-runs/release-installer-vm-<id>/`。本地历史包只可调试验收工具，不得作为当前版本的验收证据。

浏览器日常 CI 只上传 JSON 报告、日志和图片，明确排除 dist、FFmpeg fixture 和 Vite cache；失败时仍上传这些证据。
