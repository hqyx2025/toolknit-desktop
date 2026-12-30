package com.toolknit.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaRecorder
import android.os.IBinder
import android.os.SystemClock
import java.io.File

class MeetingRecorder : Service() {
  companion object {
    @Volatile var phase = "idle"
      private set
    @Volatile var message = ""
      private set
    @Volatile private var elapsed = 0L
    @Volatile private var resumedAt = 0L
    fun durationMs(): Long = elapsed + if (phase == "recording") SystemClock.elapsedRealtime() - resumedAt else 0
    const val CHANNEL = "toolknit-meeting-audio"
    const val NOTIFICATION_ID = 214
    const val LATEST = "toolknit-meeting-latest.m4a"
    private const val PARTIAL = "toolknit-meeting-partial.m4a"
  }
  private var media: MediaRecorder? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      "start" -> if (media == null) start()
      "pause" -> if (phase == "recording") {
        try {
          media?.pause()
          elapsed += SystemClock.elapsedRealtime() - resumedAt
          phase = "paused"
          notifyRecording()
        } catch (_: Exception) { stop("无法暂停录音") }
      }
      "resume" -> if (phase == "paused") {
        try {
          media?.resume()
          resumedAt = SystemClock.elapsedRealtime()
          phase = "recording"
          notifyRecording()
        } catch (_: Exception) { stop("无法继续录音") }
      }
      "stop" -> stop("")
    }
    return START_NOT_STICKY
  }

  private fun notification(): Notification {
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "会议录音", NotificationManager.IMPORTANCE_LOW))
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    val stop = PendingIntent.getService(this, 1, Intent(this, MeetingRecorder::class.java).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
    val action = if (phase == "paused") "resume" else "pause"
    val toggle = PendingIntent.getService(this, 2, Intent(this, MeetingRecorder::class.java).setAction(action),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    return Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentTitle(if (phase == "paused") "ToolKnit 录音已暂停" else "ToolKnit 正在录音")
      .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
      .addAction(Notification.Action.Builder(null, if (phase == "paused") "继续" else "暂停", toggle).build())
      .addAction(Notification.Action.Builder(null, "停止", stop).build())
      .build()
  }

  private fun notifyRecording() {
    getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification())
  }

  @Suppress("DEPRECATION")
  private fun start() {
    try {
      if (android.os.Build.VERSION.SDK_INT >= 30) startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      else startForeground(NOTIFICATION_ID, notification())
      val target = File(noBackupFilesDir, PARTIAL)
      val recorder = if (android.os.Build.VERSION.SDK_INT >= 31) MediaRecorder(this) else MediaRecorder()
      media = recorder
      recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
      recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      recorder.setAudioEncodingBitRate(64000)
      recorder.setAudioSamplingRate(44100)
      recorder.setMaxFileSize(30L * 1024L * 1024L)
      recorder.setOutputFile(target.absolutePath)
      recorder.setOnErrorListener { _, _, _ -> stop("录音被系统中断") }
      recorder.setOnInfoListener { _, what, _ ->
        if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) stop("已达到单次录音大小上限")
      }
      recorder.prepare()
      recorder.start()
      elapsed = 0
      resumedAt = SystemClock.elapsedRealtime()
      message = ""
      phase = "recording"
      notifyRecording()
    } catch (_: Exception) {
      media?.release()
      media = null
      phase = "idle"
      message = "无法开始录音，请检查麦克风权限和占用状态"
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
    }
  }

  private fun stop(reason: String) {
    val recorder = media ?: return
    media = null
    if (phase == "recording") elapsed += SystemClock.elapsedRealtime() - resumedAt
    val partial = File(noBackupFilesDir, PARTIAL)
    try {
      recorder.stop()
      check(partial.length() > 16L && partial.renameTo(File(noBackupFilesDir, LATEST)))
      message = reason
    } catch (_: Exception) {
      partial.delete()
      message = reason.ifEmpty { "录音过短或无法保存" }
    } finally {
      recorder.release()
      phase = "idle"
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
    }
  }

  override fun onDestroy() {
    if (media != null) stop("录音已结束")
    super.onDestroy()
  }
}
