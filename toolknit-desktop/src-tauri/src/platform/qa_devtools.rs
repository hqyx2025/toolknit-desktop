pub fn install<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    if webview.label() != "main" {
        return;
    }
    if webview.eval(include_str!("qa-devtools.js")).is_err() {
        log::warn!("error_id=TK-CORE-005 stage=qa-devtools-install reason=webview-eval-failed");
    }
    #[cfg(target_os = "macos")]
    if let Ok(run_id) = std::env::var("TOOLKNIT_QA_MACOS_RUN_ID") {
        if let Err(reason) = install_macos_acceptance(webview, &run_id) {
            log::warn!("error_id=TK-CORE-005 stage=qa-macos-acceptance reason={reason}");
        }
    }
}

#[cfg(target_os = "macos")]
fn install_macos_acceptance<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    run_id: &str,
) -> Result<(), &'static str> {
    if run_id.len() != 32 || !run_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("invalid-run-id");
    }
    let url = webview.url().map_err(|_| "webview-url-unavailable")?;
    if !matches!(
        url.as_str(),
        "tauri://localhost" | "tauri://localhost/" | "tauri://localhost/index.html"
    ) {
        return Err("packaged-main-page-required");
    }

    let temporary = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| "temporary-directory-unavailable")?;
    let run_directory = temporary.join(format!("macos-installed-tools-{run_id}"));
    if !run_directory.is_dir() || run_directory.canonicalize().ok().as_ref() != Some(&run_directory)
    {
        return Err("invalid-run-directory");
    }
    let app_data = std::env::var_os("TOOLKNIT_QA_APP_DATA_DIR")
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_absolute())
        .and_then(|path| path.canonicalize().ok());
    if app_data.as_ref() != Some(&run_directory.join("app-data")) {
        return Err("isolated-app-data-required");
    }

    let arguments = serde_json::json!({
        "runId": run_id,
        "reportDirectory": run_directory.to_str().ok_or("invalid-run-directory-encoding")?,
    });
    let script = include_str!("qa-macos-installed-tools.js");
    webview
        .eval(format!("({script})({arguments});"))
        .map_err(|_| "webview-eval-failed")
}
