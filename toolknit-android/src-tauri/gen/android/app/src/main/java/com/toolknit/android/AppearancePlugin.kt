package com.toolknit.android

import android.app.Activity
import androidx.core.view.WindowCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class AppearanceArgs {
  var light: Boolean = false
}

@TauriPlugin
class AppearancePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun setSystemBars(invoke: Invoke) {
    val args = invoke.parseArgs(AppearanceArgs::class.java)
    activity.runOnUiThread {
      val window = activity.window
      WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = args.light
        isAppearanceLightNavigationBars = args.light
      }
      invoke.resolve()
    }
  }
}
