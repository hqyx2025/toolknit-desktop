package com.toolknit.android

import android.app.Activity
import android.Manifest
import android.content.Intent
import android.content.ClipData
import android.content.pm.PackageManager
import android.icu.text.Transliterator
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import android.provider.MediaStore
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.net.URI
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class WorkspaceArgs {
  lateinit var operation: String
  var payload: String = "{}"
}

@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")])
class WorkspacePlugin(private val activity: Activity) : Plugin(activity) {
  private data class Entry(
    val id: String, val uri: Uri, val parent: String, val name: String, val path: String,
    val mime: String, val bytes: Long, val modified: Long, val flags: Int
  )

  private val executor = Executors.newSingleThreadExecutor()
  private val network = Executors.newFixedThreadPool(2)
  private class Request {
    val cancelled = AtomicBoolean()
    @Volatile var connection: HttpsURLConnection? = null
  }
  private val requests = ConcurrentHashMap<String, Request>()
  private val resolver = activity.contentResolver
  private val prefs = activity.getSharedPreferences("document-workspace", Activity.MODE_PRIVATE)
  private val transliterator by lazy { Transliterator.getInstance("Han-Latin; Latin-ASCII; Lower()") }
  private val files = linkedMapOf<String, Entry>()
  private var cameraPhoto: File? = null
  private val permissionFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

  @Command
  fun request(invoke: Invoke) {
    val args = invoke.parseArgs(WorkspaceArgs::class.java)
    if (args.operation == "camera-start") {
      activity.runOnUiThread { startCamera(invoke) }
      return
    }
    if (args.operation == "record-start") {
      activity.runOnUiThread {
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
          startRecording(invoke)
        } else requestPermissionForAlias("microphone", invoke, "afterMicrophone")
      }
      return
    }
    if (args.operation == "ai-complete") {
      complete(invoke, JSONObject(args.payload))
      return
    }
    if (args.operation == "ai-cancel") {
      requests[JSONObject(args.payload).getString("id")]?.let { request ->
        request.cancelled.set(true)
        executor.execute { request.connection?.disconnect() }
      }
      invoke.resolve(JSObject().put("value", "{\"data\":true}"))
      return
    }
    if (args.operation == "pick-folder") {
      activity.runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(permissionFlags or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
          startActivityForResult(invoke, intent, "folderResult")
        } catch (_: Exception) { invoke.reject("无法打开目录选择器") }
      }
      return
    }
    execute(invoke) {
      val payload = JSONObject(args.payload)
      when (args.operation) {
        "list" -> listFiles()
        "forget-folder" -> forgetFolder()
        "read" -> readDocument(payload.getString("id"))
        "open" -> openDocument(payload.getString("id"))
        "rename" -> renameDocuments(payload.getJSONArray("entries"))
        "read-private" -> readPrivate(userSlot(payload))
        "write-private" -> writePrivate(userSlot(payload), payload.getString("value"))
        "ai-profile" -> {
          val saved = readPrivate("ai-provider")
          if (saved.isEmpty()) JSONObject() else JSONObject(saved).apply { remove("key") }
        }
        "ai-configure" -> configureAi(payload)
        "record-status" -> recordingStatus()
        "record-pause", "record-resume", "record-stop" -> {
          val action = args.operation.removePrefix("record-")
          if (MeetingRecorder.phase != "idle") activity.startService(Intent(activity, MeetingRecorder::class.java).setAction(action))
          true
        }
        "record-read" -> readRecording(payload.getLong("offset"))
        "record-delete" -> recordingFile().delete()
        "shared-list" -> listShared()
        "shared-read" -> readShared(payload.getInt("index"))
        "shared-clear" -> { (activity as MainActivity).clearSharedFiles(); true }
        "camera-read" -> readCamera(payload.getLong("offset"))
        "camera-clear" -> { cameraPhoto?.delete(); cameraPhoto = null; true }
        else -> throw IllegalArgumentException("不支持的工作区操作")
      }
    }
  }

  private fun startCamera(invoke: Invoke) {
    try {
      cameraPhoto?.delete()
      val directory = File(activity.cacheDir, "toolknit-camera").apply { mkdirs() }
      val file = File.createTempFile("capture-", ".jpg", directory)
      cameraPhoto = file
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
      val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
        .addFlags(permissionFlags).apply { clipData = ClipData.newRawUri("ToolKnit", uri) }
      startActivityForResult(invoke, intent, "cameraResult")
    } catch (_: Exception) {
      cameraPhoto?.delete()
      cameraPhoto = null
      invoke.reject("无法启动系统相机")
    }
  }

  @ActivityCallback
  fun cameraResult(invoke: Invoke, result: ActivityResult) {
    execute(invoke) {
      val size = cameraPhoto?.length() ?: 0L
      if (result.resultCode != Activity.RESULT_OK || size < 3) {
        cameraPhoto?.delete()
        cameraPhoto = null
        return@execute JSONObject().put("bytes", 0)
      }
      require(size <= 32 * 1024 * 1024) { "拍摄文件超过 32 MiB" }
      JSONObject().put("bytes", size)
    }
  }

  private fun readCamera(offset: Long): String {
    val photo = cameraPhoto ?: throw IllegalArgumentException("拍照结果已失效")
    RandomAccessFile(photo, "r").use { file ->
      require(offset in 0 until file.length()) { "拍照文件已改变" }
      file.seek(offset)
      val bytes = ByteArray(minOf(512L * 1024L, file.length() - offset).toInt())
      file.readFully(bytes)
      return Base64.encodeToString(bytes, Base64.NO_WRAP)
    }
  }

  private fun listShared(): JSONArray {
    val result = JSONArray()
    val incoming = (activity as MainActivity).sharedFiles
    require(incoming.size <= 10) { "分享导入一次最多接受 10 个文件" }
    for ((index, uri) in incoming.withIndex()) {
      val mime = resolver.getType(uri).orEmpty()
      val metadata = JSONObject().put("index", index).put("mime", mime)
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          metadata.put("name", cursor.getString(0) ?: "共享文件")
          metadata.put("size", cursor.getLong(1))
        }
      }
      result.put(metadata)
    }
    return result
  }

  private fun readShared(index: Int): String {
    val uri = (activity as MainActivity).sharedFiles.getOrNull(index) ?: throw IllegalArgumentException("共享文件已失效")
    val source = resolver.openInputStream(uri) ?: throw IllegalArgumentException("无法打开共享文件")
    val bytes = source.use { input ->
      val output = ByteArrayOutputStream()
      val buffer = ByteArray(32768)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        require(output.size() + count <= 5 * 1024 * 1024) { "共享导入单个文件最多 5 MiB，请用工具内系统选择器导入大文件" }
        output.write(buffer, 0, count)
      }
      output.toByteArray()
    }
    return Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  @PermissionCallback
  fun afterMicrophone(invoke: Invoke) {
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startRecording(invoke)
    else invoke.reject("请授权麦克风后开始录音")
  }

  private fun startRecording(invoke: Invoke) {
    try {
      ContextCompat.startForegroundService(activity, Intent(activity, MeetingRecorder::class.java).setAction("start"))
      invoke.resolve(JSObject().put("value", "{\"data\":true}"))
    } catch (_: Exception) { invoke.reject("请在应用前台开始录音") }
  }

  private fun recordingFile() = File(activity.noBackupFilesDir, MeetingRecorder.LATEST)

  private fun recordingStatus(): JSONObject {
    val file = recordingFile()
    return JSONObject().put("phase", MeetingRecorder.phase).put("message", MeetingRecorder.message)
      .put("elapsed", MeetingRecorder.durationMs()).put("bytes", file.length()).put("modified", file.lastModified())
  }

  private fun readRecording(offset: Long): String {
    RandomAccessFile(recordingFile(), "r").use { source ->
      require(offset >= 0 && offset < source.length()) { "录音文件已改变" }
      source.seek(offset)
      val bytes = ByteArray(minOf(512L * 1024L, source.length() - offset).toInt())
      source.readFully(bytes)
      return Base64.encodeToString(bytes, Base64.NO_WRAP)
    }
  }

  private fun userSlot(payload: JSONObject): String {
    val slot = payload.getString("slot")
    require(slot in setOf("clipboard", "content-index", "meeting-transcript")) { "数据类别无效" }
    return slot
  }

  private fun normalizeEndpoint(value: String): String {
    val uri = try { URI(value.trim()) } catch (_: Exception) { throw IllegalArgumentException("请输入有效的 HTTPS 地址") }
    require(uri.scheme == "https" && uri.host != null && uri.rawUserInfo == null &&
      uri.rawQuery == null && uri.rawFragment == null) { "请输入有效的 HTTPS 地址" }
    val path = (uri.rawPath ?: "").trimEnd('/')
    return if (path.endsWith("/chat/completions")) uri.toString().trimEnd('/')
      else uri.toString().trimEnd('/') + "/chat/completions"
  }

  private fun configureAi(payload: JSONObject): Boolean {
    if (payload.optBoolean("remove")) return writePrivate("ai-provider", "")
    val endpoint = normalizeEndpoint(payload.getString("endpoint"))
    val model = payload.getString("model").trim()
    val key = payload.getString("key").trim()
    require(model.length in 1..160 && key.length in 1..2048 && key.none { it.code < 32 }) { "请填写有效的模型名称和密钥" }
    return writePrivate("ai-provider", JSONObject().put("endpoint", endpoint).put("model", model).put("key", key).toString())
  }

  private fun complete(invoke: Invoke, payload: JSONObject) {
    val id = payload.optString("id")
    if (!id.matches(Regex("[a-f0-9-]{36}")) || requests.size >= 2) {
      invoke.reject("当前 AI 请求无法开始")
      return
    }
    val request = Request()
    if (requests.putIfAbsent(id, request) != null) {
      invoke.reject("请求已在处理")
      return
    }
    network.execute {
      try {
        val saved = readPrivate("ai-provider")
        require(saved.isNotEmpty()) { "请先配置 AI 服务" }
        val profile = JSONObject(saved)
        val endpoint = normalizeEndpoint(profile.getString("endpoint"))
        require(payload.optString("endpoint") == endpoint) { "AI 服务地址已更改，请刷新后重试" }
        val messages = payload.getJSONArray("messages")
        require(messages.length() in 1..8) { "AI 请求内容无效" }
        for (index in 0 until messages.length()) {
          val message = messages.getJSONObject(index)
          require(message.optString("role") in setOf("system", "user") &&
            message.getString("content").length in 1..50000) { "AI 请求内容超出限制" }
        }
        val body = JSONObject().put("model", profile.getString("model")).put("messages", messages)
          .put("stream", false).toString().toByteArray()
        require(body.size <= 512 * 1024) { "AI 请求内容超出限制" }
        if (request.cancelled.get()) throw IllegalArgumentException("AI 请求已取消")
        val connection = URI(endpoint).toURL().openConnection() as HttpsURLConnection
        request.connection = connection
        if (request.cancelled.get()) throw IllegalArgumentException("AI 请求已取消")
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15000
        connection.readTimeout = 90000
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Authorization", "Bearer " + profile.getString("key"))
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setFixedLengthStreamingMode(body.size)
        connection.outputStream.use { it.write(body) }
        val code = connection.responseCode
        require(code in 200..299) { "AI 服务返回 HTTP $code" }
        val text = connection.inputStream.use { input ->
          val output = ByteArrayOutputStream()
          val buffer = ByteArray(8192)
          while (true) {
            if (request.cancelled.get()) throw IllegalArgumentException("AI 请求已取消")
            val size = input.read(buffer)
            if (size < 0) break
            require(output.size() + size <= 1024 * 1024) { "AI 响应超出大小限制" }
            output.write(buffer, 0, size)
          }
          output.toString("UTF-8")
        }
        val content = JSONObject(text).optJSONArray("choices")?.optJSONObject(0)
          ?.optJSONObject("message")?.optString("content").orEmpty()
        require(content.isNotBlank()) { "AI 服务没有返回可编辑的正文" }
        invoke.resolve(JSObject().put("value", JSONObject().put("data", content).toString()))
      } catch (error: IllegalArgumentException) {
        invoke.reject(error.message ?: "AI 请求失败")
      } catch (_: Exception) {
        invoke.reject(if (request.cancelled.get()) "AI 请求已取消" else "AI 连接失败或响应无效")
      } finally {
        request.connection?.disconnect()
        requests.remove(id, request)
      }
    }
  }

  @ActivityCallback
  fun folderResult(invoke: Invoke, result: ActivityResult) {
    val data = result.data
    val uri = if (result.resultCode == Activity.RESULT_OK) data?.data else null
    if (uri == null || data == null) {
      invoke.resolve(JSObject().put("value", "{\"data\":false}"))
      return
    }
    execute(invoke) {
      require(uri.scheme == "content" && DocumentsContract.isTreeUri(uri)) { "无效的目录授权" }
      val old = tree()
      resolver.takePersistableUriPermission(uri, data.flags and permissionFlags)
      if (!prefs.edit().putString("tree", uri.toString()).commit()) throw IllegalArgumentException("无法保留目录授权")
      if (old != null && old != uri) release(old)
      files.clear()
      true
    }
  }

  private fun execute(invoke: Invoke, block: () -> Any) {
    executor.execute {
      try {
        invoke.resolve(JSObject().put("value", JSONObject().put("data", block()).toString()))
      } catch (error: IllegalArgumentException) {
        invoke.reject(error.message ?: "参数无效")
      } catch (_: SecurityException) {
        invoke.reject("目录授权已失效，请重新选择目录")
      } catch (_: Exception) {
        invoke.reject("工作区操作失败，请检查文件和存储空间")
      }
    }
  }

  private fun tree(): Uri? = prefs.getString("tree", null)?.let(Uri::parse)

  private fun release(uri: Uri) {
    val grant = resolver.persistedUriPermissions.find { it.uri == uri } ?: return
    var flags = 0
    if (grant.isReadPermission) flags = flags or Intent.FLAG_GRANT_READ_URI_PERMISSION
    if (grant.isWritePermission) flags = flags or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    if (flags != 0) resolver.releasePersistableUriPermission(uri, flags)
  }

  private fun forgetFolder(): Boolean {
    tree()?.let(::release)
    prefs.edit().remove("tree").apply()
    files.clear()
    return true
  }

  private fun listFiles(): JSONObject {
    val uri = tree() ?: return JSONObject().put("authorized", false).put("files", JSONArray())
    if (resolver.persistedUriPermissions.none { it.uri == uri && it.isReadPermission }) throw SecurityException()
    val root = DocumentsContract.getTreeDocumentId(uri)
    val directories = ArrayDeque(listOf(root to ""))
    val visited = mutableSetOf(root)
    val next = linkedMapOf<String, Entry>()
    val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
      Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS)
    var scanned = 0
    while (directories.isNotEmpty() && scanned < 3000) {
      val (parent, path) = directories.removeFirst()
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(uri, parent)
      resolver.query(children, columns, null, null, null)?.use { cursor ->
        while (scanned < 3000 && cursor.moveToNext()) {
          scanned++
          val id = cursor.getString(0) ?: continue
          val name = cursor.getString(1) ?: continue
          val mime = cursor.getString(2) ?: "application/octet-stream"
          val relativePath = if (path.isEmpty()) name else "$path/$name"
          if (mime == Document.MIME_TYPE_DIR) {
            if (visited.add(id)) directories.addLast(id to relativePath)
          } else {
            next[id] = Entry(id, DocumentsContract.buildDocumentUriUsingTree(uri, id), parent, name, relativePath,
              mime, cursor.getLong(3), cursor.getLong(4), cursor.getInt(5))
          }
        }
      }
      if (parent == root && scanned == 0 && !DocumentsContract.isDocumentUri(activity,
          DocumentsContract.buildDocumentUriUsingTree(uri, root))) throw SecurityException()
    }
    files.clear()
    files.putAll(next)
    val result = JSONArray()
    for (entry in next.values) {
      result.put(JSONObject().put("id", entry.id).put("name", entry.name).put("path", entry.path)
        .put("mime", entry.mime).put("bytes", entry.bytes).put("modified", entry.modified)
        .put("pinyin", transliterator.transliterate(entry.name).replace(Regex("\\s+"), ""))
        .put("writable", entry.flags and Document.FLAG_SUPPORTS_RENAME != 0))
    }
    return JSONObject().put("authorized", true).put("limited", scanned >= 3000).put("files", result)
  }

  private fun document(id: String) = files[id] ?: throw IllegalArgumentException("文件已改变，请刷新目录")

  private fun readDocument(id: String): String {
    val entry = document(id)
    val maxBytes = 3 * 1024 * 1024
    require(entry.bytes <= maxBytes) { "文件超过 3 MiB 索引上限" }
    val source = resolver.openInputStream(entry.uri) ?: throw IllegalArgumentException("无法读取文件")
    val bytes = source.use { input ->
      val output = ByteArrayOutputStream()
      val buffer = ByteArray(16384)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        require(output.size() + count <= maxBytes) { "文件超过 3 MiB 索引上限" }
        output.write(buffer, 0, count)
      }
      output.toByteArray()
    }
    return Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  private fun openDocument(id: String): Boolean {
    val entry = document(id)
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(entry.uri, entry.mime)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    activity.startActivity(Intent.createChooser(intent, "打开文件"))
    return true
  }

  private fun renameDocuments(changes: JSONArray): JSONArray {
    require(changes.length() in 1..100) { "一次最多重命名 100 个文件" }
    val uri = tree() ?: throw SecurityException()
    if (resolver.persistedUriPermissions.none { it.uri == uri && it.isWritePermission }) throw SecurityException()
    val updates = (0 until changes.length()).map { index ->
      val record = changes.getJSONObject(index)
      val entry = document(record.getString("id"))
      val name = record.getString("name")
      require(name.length in 1..240 && !name.endsWith('.') && !name.endsWith(' ') &&
        name.none { it.code < 32 || it in "/\\:*?\"<>|" }) { "文件名无效" }
      entry to name
    }
    require(updates.map { it.first.id }.distinct().size == updates.size) { "存在重复文件" }
    val taken = mutableMapOf<String, MutableSet<String>>()
    for (parent in updates.map { it.first.parent }.distinct()) {
      val names = mutableSetOf<String>()
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(uri, parent)
      resolver.query(children, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { cursor ->
        while (cursor.moveToNext()) cursor.getString(0)?.let { names.add(it.lowercase()) }
      } ?: throw IllegalArgumentException("无法核对目标目录")
      taken[parent] = names
    }
    val results = JSONArray()
    for ((entry, name) in updates) {
      val existing = taken.getValue(entry.parent)
      val target = name.lowercase()
      val row = JSONObject().put("name", entry.name).put("target", name)
      val updated = try {
        if (target in existing && target != entry.name.lowercase()) {
          row.put("error", "目标名称已存在")
          null
        } else if (entry.flags and Document.FLAG_SUPPORTS_RENAME == 0) {
          row.put("error", "文件提供器限制重命名")
          null
        } else DocumentsContract.renameDocument(resolver, entry.uri, name)
      } catch (_: Exception) { null }
      if (updated == null) {
        if (!row.has("error")) row.put("error", "重命名失败")
      } else {
        val id = DocumentsContract.getDocumentId(updated)
        val actual = resolver.query(updated, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) cursor.getString(0) else null
        } ?: name
        files.remove(entry.id)
        files[id] = entry.copy(id = id, uri = updated, name = actual, path = entry.path.removeSuffix(entry.name) + actual)
        existing.remove(entry.name.lowercase())
        existing.add(actual.lowercase())
        row.put("id", id).put("target", actual)
      }
      results.put(row)
    }
    return results
  }

  private fun privateFile(slot: String): AtomicFile {
    require(slot in setOf("clipboard", "content-index", "ai-provider", "meeting-transcript")) { "数据类别无效" }
    return AtomicFile(File(activity.noBackupFilesDir, "workspace-$slot"))
  }

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val alias = "toolknit-workspace-aes"
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
    return generator.generateKey()
  }

  private fun readPrivate(slot: String): String {
    val file = privateFile(slot)
    if (!file.baseFile.exists()) return ""
    val data = file.readFully()
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
    cipher.updateAAD(slot.toByteArray())
    return cipher.doFinal(data, 12, data.size - 12).toString(Charsets.UTF_8)
  }

  private fun writePrivate(slot: String, value: String): Boolean {
    val file = privateFile(slot)
    if (value.isEmpty()) { file.delete(); return true }
    val bytes = value.toByteArray()
    require(bytes.size <= 3 * 1024 * 1024) { "本地数据空间已满" }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    cipher.updateAAD(slot.toByteArray())
    val output = file.startWrite()
    try {
      output.write(cipher.iv)
      output.write(cipher.doFinal(bytes))
      file.finishWrite(output)
      return true
    } catch (error: Exception) {
      file.failWrite(output)
      throw error
    }
  }
}
