package com.zhmedia.downloader

import android.content.ContentValues
import android.content.Intent
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.URLUtil
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

private const val API_BASE = "https://zh-private-space-production.up.railway.app"

class MainActivity : ComponentActivity() {
    private var sharedText by mutableStateOf("")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        acceptShare(intent)
        setContent {
            val light = lightColorScheme(
                primary = Color(0xFF465365), onPrimary = Color(0xFFFFFFFF),
                background = Color(0xFFF2F4F7), surface = Color(0xFFFFFFFF),
                onBackground = Color(0xFF252C36), onSurface = Color(0xFF252C36),
                secondary = Color(0xFF687588), surfaceVariant = Color(0xFFE9EDF2),
                onSurfaceVariant = Color(0xFF536174), outline = Color(0xFFD5DDE7)
            )
            MaterialTheme(colorScheme = light) {
                DownloaderScreen(
                    initialText = sharedText,
                    onParse = { link -> parse(link) },
                    onDownload = { link, id -> download(link, id) }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        acceptShare(intent)
    }

    private fun acceptShare(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            sharedText = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        }
    }

    private suspend fun parse(link: String): JSONObject = withContext(Dispatchers.IO) {
        val connection = (URL("$API_BASE/api/parse").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15000
            readTimeout = 45000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        try {
            connection.outputStream.use { it.write(JSONObject().put("url", link).toString().toByteArray()) }
            val stream = if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream
            val body = stream.bufferedReader().use { it.readText() }
            if (connection.responseCode !in 200..299) {
                throw IllegalStateException(JSONObject(body).optString("detail", "解析失败"))
            }
            JSONObject(body)
        } finally { connection.disconnect() }
    }

    private suspend fun download(link: String, formatId: String): String = withContext(Dispatchers.IO) {
        val encoded = URLEncoder.encode(formatId, "UTF-8")
        val connection = (URL("$API_BASE/api/download?format_id=$encoded").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15000
            readTimeout = 120000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        try {
            connection.outputStream.use { it.write(JSONObject().put("url", link).toString().toByteArray()) }
            if (connection.responseCode !in 200..299) {
                val message = connection.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                throw IllegalStateException(runCatching { JSONObject(message).optString("detail") }.getOrNull().orEmpty().ifBlank { "下载失败" })
            }
            val disposition = connection.getHeaderField("Content-Disposition").orEmpty()
            val rawName = Regex("filename\\*=UTF-8''([^;]+)", RegexOption.IGNORE_CASE).find(disposition)?.groupValues?.get(1)
                ?: Regex("filename=\"?([^\";]+)", RegexOption.IGNORE_CASE).find(disposition)?.groupValues?.get(1)
                ?: "ZH_Media_${System.currentTimeMillis()}.mp4"
            val fileName = runCatching { java.net.URLDecoder.decode(rawName, "UTF-8") }.getOrDefault(rawName)
                .replace(Regex("[/\\\\:*?\"<>|]"), "_")
            val mime = connection.contentType?.substringBefore(";") ?: "application/octet-stream"
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("无法创建手机下载文件")
            try {
                contentResolver.openOutputStream(uri)?.use { output ->
                    connection.inputStream.use { input -> input.copyTo(output, 256 * 1024) }
                } ?: throw IllegalStateException("无法写入下载文件")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                contentResolver.update(uri, values, null, null)
                "已保存到手机「下载」目录：$fileName"
            } catch (e: Exception) {
                contentResolver.delete(uri, null, null)
                throw e
            }
        } finally { connection.disconnect() }
    }
}

@Composable
private fun DownloaderScreen(
    initialText: String,
    onParse: suspend (String) -> JSONObject,
    onDownload: suspend (String, String) -> String
) {
    var link by remember { mutableStateOf(initialText) }
    var result by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("粘贴媒体分享链接，或从其他应用分享至 ZH Media。") }
    var selected by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()

    LaunchedEffect(initialText) { if (initialText.isNotBlank()) link = initialText }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().padding(horizontal = 20.dp, vertical = 22.dp)) {
            Text("ZH MEDIA", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
            Spacer(Modifier.height(8.dp))
            Text("媒体解析器", style = MaterialTheme.typography.headlineLarge)
            Text("解析 · 预览 · 下载", color = MaterialTheme.colorScheme.secondary)
            Spacer(Modifier.height(22.dp))
            OutlinedTextField(
                value = link, onValueChange = { link = it }, modifier = Modifier.fillMaxWidth(),
                minLines = 3, label = { Text("分享链接或分享文案") },
                placeholder = { Text("粘贴抖音等平台的分享内容…") },
                shape = RoundedCornerShape(16.dp),
                trailingIcon = {
                    if (link.isNotEmpty()) {
                        TextButton(onClick = { link = "" }) {
                            Text("清空", color = MaterialTheme.colorScheme.primary)
                        }
                    }
                },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                    focusedContainerColor = MaterialTheme.colorScheme.surface,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surface
                )
            )
            Spacer(Modifier.height(12.dp))
            Button(
                onClick = {
                    scope.launch {
                        busy = true; result = null; message = "正在解析…"
                        try { result = onParse(link); message = "解析完成" }
                        catch (e: Exception) { message = e.message ?: "解析失败" }
                        finally { busy = false }
                    }
                },
                enabled = !busy && link.isNotBlank(), modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(14.dp)
            ) { Text(if (busy) "请稍候…" else "开始解析") }
            Spacer(Modifier.height(12.dp))
            Text(message, color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.bodySmall)
            result?.let { data ->
                Spacer(Modifier.height(16.dp))
                Text(data.optString("title", "解析结果"), style = MaterialTheme.typography.titleLarge)
                val items = data.optJSONArray("items") ?: JSONArray()
                Text("${items.length()} 项媒体", color = MaterialTheme.colorScheme.secondary)
                Spacer(Modifier.height(8.dp))
                LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    itemsIndexed((0 until items.length()).map { items.optJSONObject(it) ?: JSONObject() }) { index, item ->
                        val type = item.optString("media_type", "video")
                        val formats = item.optJSONArray("formats") ?: (if (index == 0) data.optJSONArray("formats") else null) ?: JSONArray()
                        var quality by remember(item.optString("download_id")) { mutableIntStateOf(0) }
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                            Column(Modifier.fillMaxWidth().padding(14.dp)) {
                                Text(item.optString("title", "媒体 ${index + 1}"), style = MaterialTheme.typography.titleMedium)
                                val typeLabel = when (type) {
                                    "video" -> "视频"
                                    "animation" -> "动图"
                                    "live_photo" -> "Live Photo"
                                    "live_photo_partial" -> "Live Photo · 仅原图"
                                    else -> "图片"
                                }
                                Text(typeLabel, color = MaterialTheme.colorScheme.secondary)
                                if (formats.length() > 0) {
                                    val options = (0 until formats.length()).map { formats.optJSONObject(it) ?: JSONObject() }
                                    val labels = options.map { f ->
                                        val height = f.optInt("height")
                                        val bytes = f.optLong("filesize")
                                        (if (height > 0) "${height}P" else f.optString("note", "可用源")) +
                                            (if (bytes > 0) " · ${"%.2f".format(bytes / 1048576.0)} MB" else " · 大小暂不可用")
                                    }
                                    Text("画质与大小", color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.labelMedium)
                                    options.forEachIndexed { i, _ ->
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                                            RadioButton(selected = quality == i, onClick = { quality = i })
                                            Text(labels[i], modifier = Modifier.padding(top = 12.dp))
                                        }
                                    }
                                }
                                Button(
                                    onClick = {
                                        val fmt = if (formats.length() > 0) formats.optJSONObject(quality)?.optString("format_id").orEmpty() else ""
                                        val base = item.optString("download_id", "best")
                                        val id = when (type) {
                                            "live_photo" -> if (base.startsWith("live_")) "${base}_${quality}" else base
                                            else -> if (fmt.isNotBlank()) fmt else base
                                        }
                                        scope.launch {
                                            busy = true; message = "正在下载并保存到手机…"
                                            try { message = onDownload(link, id) }
                                            catch (e: Exception) { message = e.message ?: "下载失败" }
                                            finally { busy = false }
                                        }
                                    },
                                    enabled = !busy, modifier = Modifier.fillMaxWidth()
                                ) { Text("下载并保存到手机") }
                            }
                        }
                    }
                }
            }
        }
    }
}
