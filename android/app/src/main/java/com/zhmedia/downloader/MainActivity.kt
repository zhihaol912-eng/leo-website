package com.zhmedia.downloader

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.widget.VideoView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

private const val API_BASE = "https://zh-private-space-production.up.railway.app"
private val BrandGreen = Color(0xFF0BB86A)
private val Ink = Color(0xFF263548)
private val Muted = Color(0xFF778496)
private val Canvas = Color(0xFFF2F5F8)

private data class ThemePreset(
    val key: String,
    val label: String,
    val accent: Color,
    val canvas: Color,
    val surface: Color,
    val field: Color,
    val ink: Color,
    val muted: Color,
    val border: Color,
    val dark: Boolean
)

private val ThemePresets = listOf(
    ThemePreset("clean", "清爽实用", BrandGreen, Canvas, Color.White, Color(0xFFF7FAF8), Ink, Muted, Color(0xFFD8E1E8), false),
    ThemePreset("sakura", "樱花学园", Color(0xFFB64D7D), Color(0xFFFFF3F8), Color(0xFFFFF9FC), Color(0xFFFFF9FC), Color(0xFF493346), Color(0xFF8B7184), Color(0xFFF2D8E5), false),
    ThemePreset("moonlight", "月夜幻想", Color(0xFF5364B5), Color(0xFF171D36), Color(0xFF202642), Color(0xFF29314F), Color(0xFFF1F0FA), Color(0xFFB8B9CC), Color(0xFF414A70), true),
    ThemePreset("cyber", "赛博都市", Color(0xFF087E79), Color(0xFF0C2029), Color(0xFF101F28), Color(0xFF18303A), Color(0xFFE3F8F6), Color(0xFFA8CBC9), Color(0xFF35515A), true),
    ThemePreset("gothic", "暗夜哥特", Color(0xFF785392), Color(0xFF211A28), Color(0xFF2A2133), Color(0xFF342A3E), Color(0xFFF1E9F7), Color(0xFFC0B0CA), Color(0xFF51415E), true)
)

private fun ThemePreset.toColorScheme(): ColorScheme = if (dark) {
    darkColorScheme(
        primary = accent, onPrimary = Color.White,
        secondary = muted, onSecondary = canvas,
        background = canvas, onBackground = ink,
        surface = surface, onSurface = ink,
        surfaceVariant = field, onSurfaceVariant = muted,
        outline = border
    )
} else {
    lightColorScheme(
        primary = accent, onPrimary = Color.White,
        secondary = muted, onSecondary = Color.White,
        background = canvas, onBackground = ink,
        surface = surface, onSurface = ink,
        surfaceVariant = field, onSurfaceVariant = muted,
        outline = border
    )
}

class MainActivity : ComponentActivity() {
    private var sharedText by mutableStateOf("")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        acceptShare(intent)
        setContent {
            val light = lightColorScheme(
                primary = BrandGreen,
                onPrimary = Color.White,
                background = Canvas,
                surface = Color.White,
                onBackground = Ink,
                onSurface = Ink,
                secondary = Muted,
                surfaceVariant = Color(0xFFEAF0F4),
                onSurfaceVariant = Color(0xFF59687B),
                outline = Color(0xFFD9E1E8)
            )
            MaterialTheme(colorScheme = light) {
                DownloaderScreen(
                    initialText = sharedText,
                    onParse = { link -> parse(link) },
                    onDownload = { link, id, progress -> download(link, id, progress) }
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
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream.bufferedReader().use { it.readText() }
            if (status !in 200..299) {
                throw IllegalStateException(JSONObject(body).optString("detail", "解析失败"))
            }
            JSONObject(body)
        } finally { connection.disconnect() }
    }

    private suspend fun download(link: String, formatId: String, onProgress: (Long, Long) -> Unit): String = withContext(Dispatchers.IO) {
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
                throw IllegalStateException(
                    runCatching { JSONObject(message).optString("detail") }.getOrNull()
                        .orEmpty().ifBlank { "下载失败" }
                )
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
                val totalBytes = connection.getHeaderFieldLong("Content-Length", -1L)
                var downloadedBytes = 0L
                contentResolver.openOutputStream(uri)?.use { output ->
                    connection.inputStream.use { input ->
                        val buffer = ByteArray(256 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            downloadedBytes += read
                            onProgress(downloadedBytes, totalBytes)
                        }
                    }
                } ?: throw IllegalStateException("无法写入下载文件")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                contentResolver.update(uri, values, null, null)
                val warningHex = connection.getHeaderField("X-ZH-Warning").orEmpty()
                val warning = runCatching {
                    if (warningHex.isBlank() || warningHex.length % 2 != 0 ||
                        !warningHex.matches(Regex("(?:[0-9a-fA-F]{2})+"))) ""
                    else warningHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray().toString(Charsets.UTF_8)
                }.getOrDefault("")
                "已保存到手机「下载」目录：$fileName" +
                    if (warning.isNotBlank()) "\n注意：$warning" else ""
            } catch (e: Exception) {
                contentResolver.delete(uri, null, null)
                throw e
            }
        } finally { connection.disconnect() }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DownloaderScreen(
    initialText: String,
    onParse: suspend (String) -> JSONObject,
    onDownload: suspend (String, String, (Long, Long) -> Unit) -> String
) {
    var link by remember { mutableStateOf(initialText) }
    var result by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var downloadProgress by remember { mutableFloatStateOf(0f) }
    var progressKnown by remember { mutableStateOf(false) }
    var downloadStatus by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("粘贴分享内容，或从抖音等应用分享至 ZH MEDIA。") }
    var activeTab by remember { mutableStateOf("视频") }
    var sourceItem by remember { mutableStateOf<JSONObject?>(null) }
    val selectedQualities = remember { mutableStateMapOf<String, Int>() }
    var selectedMedia by remember { mutableStateOf(setOf<String>()) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences("zh_media_preferences", Context.MODE_PRIVATE) }
    val storedTheme = remember { preferences.getString("theme", "clean").orEmpty() }
    var themeName by remember {
        mutableStateOf(ThemePresets.firstOrNull { it.key == storedTheme }?.key ?: "clean")
    }
    val palette = remember(themeName) {
        ThemePresets.firstOrNull { it.key == themeName } ?: ThemePresets.first()
    }
    var showThemePicker by remember { mutableStateOf(false) }

    val allItems = remember(result) {
        val array = result?.optJSONArray("items") ?: JSONArray()
        (0 until array.length()).mapNotNull { array.optJSONObject(it) }
    }
    val videoItems = remember(allItems) { allItems.filter { it.optString("media_type") == "video" } }
    val imageItems = remember(allItems) {
        allItems.filter { it.optString("media_type") in listOf("image", "animation", "live_photo", "live_photo_partial") }
    }
    val visibleItems = when (activeTab) {
        "视频" -> videoItems
        "图片" -> imageItems
        else -> emptyList()
    }

    LaunchedEffect(initialText) {
        if (initialText.isNotBlank()) link = initialText
    }
    LaunchedEffect(result) {
        if (result != null) {
            selectedQualities.clear()
            selectedMedia = emptySet()
            activeTab = if (videoItems.isNotEmpty()) "视频" else if (imageItems.isNotEmpty()) "图片" else "标题"
        }
    }

    fun copyText(value: String, label: String) {
        if (value.isBlank()) {
            message = "没有可复制的内容。"
        } else {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText(label, value))
            message = "${label}已复制。"
        }
    }

    MaterialTheme(colorScheme = palette.toColorScheme()) {
    Surface(Modifier.fillMaxSize(), color = palette.canvas) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier.size(34.dp).background(palette.accent, RoundedCornerShape(10.dp)),
                            contentAlignment = Alignment.Center
                        ) { Text("ZH", color = Color.White, fontWeight = FontWeight.ExtraBold) }
                        Spacer(Modifier.width(10.dp))
                        Text("ZH MEDIA", color = palette.accent, fontWeight = FontWeight.ExtraBold)
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = { showThemePicker = true }) { Text("✦ 主题", color = palette.accent, fontWeight = FontWeight.Bold) }
                    }
                    Text("媒体解析器", style = MaterialTheme.typography.headlineMedium, color = palette.ink, fontWeight = FontWeight.Bold)
                    Text("解析 · 预览 · 选择画质 · 保存", color = palette.muted, style = MaterialTheme.typography.bodyMedium)
                }
            }

            item {
                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
                ) {
                    Column(Modifier.fillMaxWidth().padding(14.dp)) {
                        Text("分享链接或分享文案", color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = link,
                            onValueChange = { link = it },
                            modifier = Modifier.fillMaxWidth(),
                            minLines = 3,
                            placeholder = { Text("粘贴抖音、快手、B站、小红书等分享内容…") },
                            shape = RoundedCornerShape(13.dp),
                            trailingIcon = {
                                if (link.isNotEmpty()) {
                                    TextButton(onClick = { link = "" }) { Text("清空") }
                                }
                            },
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = MaterialTheme.colorScheme.primary,
                                unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                                focusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                                unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant
                            )
                        )
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                            OutlinedButton(
                                onClick = { link = ""; message = "输入框已清空。" },
                                modifier = Modifier.weight(0.38f).height(48.dp),
                                shape = RoundedCornerShape(12.dp)
                            ) { Text("清空链接") }
                            Button(
                                onClick = {
                                    scope.launch {
                                        busy = true
                                        result = null
                                        message = "正在提取…"
                                        try {
                                            result = onParse(link)
                                            message = "提取完成"
                                        } catch (e: Exception) {
                                            message = e.message ?: "解析失败"
                                        } finally { busy = false }
                                    }
                                },
                                enabled = !busy && link.isNotBlank(),
                                modifier = Modifier.weight(0.62f).height(48.dp),
                                shape = RoundedCornerShape(12.dp)
                            ) { Text(if (busy) "正在提取…" else "开始提取", fontWeight = FontWeight.Bold) }
                        }
                    }
                }
            }

            item {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (busy && downloadStatus.isNotBlank()) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.primary)
                            Spacer(Modifier.width(8.dp))
                            Text(downloadStatus, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodySmall)
                            Spacer(Modifier.weight(1f))
                            if (progressKnown) Text((downloadProgress * 100).toInt().toString() + "%", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                        }
                        LinearProgressIndicator(
                            progress = { if (progressKnown) downloadProgress else 0f },
                            modifier = Modifier.fillMaxWidth().height(7.dp),
                            color = MaterialTheme.colorScheme.primary,
                            trackColor = MaterialTheme.colorScheme.outline
                        )
                    }
                    Text(message, color = if (!busy && (message.contains("已保存") || message.contains("已分别保存"))) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                }
            }

            result?.let { data ->
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(data.optString("title", "解析结果"), style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.Bold)
                            val meta = listOf(
                                data.optString("uploader"),
                                if (data.optInt("duration") > 0) "${data.optInt("duration")} 秒" else "",
                                data.optString("platform")
                            ).filter { it.isNotBlank() }.joinToString(" · ")
                            Text(meta.ifBlank { "${allItems.size} 项媒体" }, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        }
                        Text("${allItems.size} 项", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                    }
                }
                item {
                    Row(
                        modifier = Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(13.dp)).padding(5.dp),
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        listOf("视频" to videoItems.size, "图片" to imageItems.size, "标题" to 0).forEach { (tab, count) ->
                            val active = activeTab == tab
                            Surface(
                                modifier = Modifier.weight(1f).clickable { activeTab = tab },
                                color = if (active) MaterialTheme.colorScheme.surface else Color.Transparent,
                                shape = RoundedCornerShape(10.dp),
                                shadowElevation = if (active) 1.dp else 0.dp
                            ) {
                                Row(
                                    modifier = Modifier.padding(vertical = 11.dp),
                                    horizontalArrangement = Arrangement.Center,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(tab, color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, fontWeight = FontWeight.Bold)
                                    if (tab != "标题") Text("  $count", color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                                }
                            }
                        }
                    }
                }
                if (activeTab == "标题") {
                    item {
                        Card(
                            shape = RoundedCornerShape(16.dp),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
                        ) {
                            Column(Modifier.fillMaxWidth().padding(16.dp)) {
                                Text("作品标题", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                                Spacer(Modifier.height(8.dp))
                                Text(data.optString("title", "平台没有提供标题"), color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyLarge)
                                Spacer(Modifier.height(12.dp))
                                OutlinedButton(onClick = { copyText(data.optString("title"), "作品标题") }) { Text("复制标题") }
                            }
                        }
                    }
                } else if (visibleItems.isEmpty()) {
                    item {
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), shape = RoundedCornerShape(14.dp)) {
                            Text("当前作品没有${activeTab}内容。", Modifier.padding(20.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                } else {
                    item {
                        val count = selectedMedia.size
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text("已选 $count 项", modifier = Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                            TextButton(onClick = {
                                selectedMedia = if (count == visibleItems.size) emptySet()
                                    else visibleItems.mapIndexed { i, media -> media.optString("download_id").ifBlank { "item_$i" } }.toSet()
                            }, enabled = !busy) {
                                Text(if (count == visibleItems.size && count > 0) "取消全选" else "全选")
                            }
                            Button(
                                enabled = !busy && count > 0,
                                onClick = {
                                    val tasks = visibleItems.mapIndexedNotNull { i, media ->
                                        val mediaKey = media.optString("download_id").ifBlank { "item_$i" }
                                        if (mediaKey !in selectedMedia) null else {
                                            val mediaFormats = formatsFor(media, data, i)
                                            val qualityIndex = (selectedQualities[mediaKey] ?: 0).coerceIn(0, maxOf(0, mediaFormats.size - 1))
                                            val format = mediaFormats.getOrNull(qualityIndex)
                                            val type = media.optString("media_type")
                                            val base = media.optString("download_id", "best")
                                            val formatId = format?.optString("format_id").orEmpty().ifBlank {
                                                if (type == "live_photo" && base.startsWith("live_")) "${base}_${qualityIndex}" else base
                                            }
                                            formatId
                                        }
                                    }
                                    scope.launch {
                                        busy = true
                                        var completed = 0
                                        val failures = mutableListOf<String>()
                                        try {
                                            tasks.forEachIndexed { taskIndex, formatId ->
                                                message = "正在分别保存第 ${taskIndex + 1}/${tasks.size} 项…"
                                                try {
                                                    downloadStatus = "正在保存第 " + (taskIndex + 1) + "/" + tasks.size + " 项"
                                                    downloadProgress = 0f
                                                    progressKnown = false
                                                    onDownload(link, formatId) { bytes, total ->
                                                        scope.launch {
                                                            if (total > 0) {
                                                                progressKnown = true
                                                                downloadProgress = (bytes.toFloat() / total).coerceIn(0f, 1f)
                                                                downloadStatus = "第 " + (taskIndex + 1) + "/" + tasks.size + " 项 · " +
                                                                    "%.1f".format(bytes / 1048576f) + " / " + "%.1f".format(total / 1048576f) + " MB"
                                                            } else {
                                                                downloadStatus = "第 " + (taskIndex + 1) + "/" + tasks.size + " 项 · 已接收 " +
                                                                    "%.1f".format(bytes / 1048576f) + " MB"
                                                            }
                                                        }
                                                    }
                                                    completed++
                                                } catch (e: Exception) {
                                                    failures += e.message ?: "下载失败"
                                                }
                                            }
                                            downloadProgress = 1f
                                            progressKnown = true
                                            downloadStatus = "下载任务完成"
                                            message = if (failures.isEmpty()) "已分别保存 $completed 个文件到手机「下载」目录，没有生成 ZIP。"
                                                else "已保存 $completed 项，另有 ${failures.size} 项失败：${failures.first()}"
                                            if (failures.isEmpty()) selectedMedia = emptySet()
                                        } finally { busy = false }
                                    }
                                },
                                shape = RoundedCornerShape(11.dp)
                            ) { Text("分别下载") }
                        }
                    }
                    itemsIndexed(visibleItems, key = { _, item -> item.optString("download_id") + item.optString("media_type") }) { index, item ->
                        val key = item.optString("download_id").ifBlank { "item_$index" }
                        val formats = formatsFor(item, data, index)
                        val selected = (selectedQualities[key] ?: 0).coerceIn(0, maxOf(0, formats.size - 1))
                        MediaCard(
                            item = item,
                            index = index,
                            shareLink = link,
                            formats = formats,
                            selectedQuality = selected,
                            busy = busy,
                            isSelected = key in selectedMedia,
                            onToggleSelection = { checked ->
                                selectedMedia = if (checked) selectedMedia + key else selectedMedia - key
                            },
                            onSelectSource = { sourceItem = item },
                            onQualityChange = { selectedQualities[key] = it },
                            onCopyLink = { copyText(link, "分享链接") },
                            onDownload = { formatId ->
                                scope.launch {
                                    busy = true
                                    message = "正在下载并保存到手机…"
                                    downloadProgress = 0f
                                    progressKnown = false
                                    downloadStatus = "正在连接下载源…"
                                    try {
                                        message = onDownload(link, formatId) { bytes, total ->
                                            scope.launch {
                                                if (total > 0) {
                                                    progressKnown = true
                                                    downloadProgress = (bytes.toFloat() / total).coerceIn(0f, 1f)
                                                    downloadStatus = "%.1f".format(bytes / 1048576f) + " / " +
                                                        "%.1f".format(total / 1048576f) + " MB"
                                                } else {
                                                    downloadStatus = "已接收 " + "%.1f".format(bytes / 1048576f) + " MB"
                                                }
                                            }
                                        }
                                        downloadProgress = 1f
                                        progressKnown = true
                                        downloadStatus = "下载完成"
                                    } catch (e: Exception) {
                                        message = e.message ?: "下载失败"
                                        downloadStatus = "下载失败"
                                    } finally { busy = false }
                                }
                            }
                        )
                    }
                }
            }
        }
    }

    if (showThemePicker) {
        AlertDialog(
            onDismissRequest = { showThemePicker = false },
            containerColor = MaterialTheme.colorScheme.surface,
            titleContentColor = MaterialTheme.colorScheme.onSurface,
            textContentColor = MaterialTheme.colorScheme.onSurface,
            title = { Text("选择视觉主题") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ThemePresets.forEach { theme ->
                        val key = theme.key
                        val label = theme.label
                        val active = themeName == key
                        TextButton(
                            onClick = {
                                themeName = key
                                preferences.edit().putString("theme", key).apply()
                                showThemePicker = false
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                (if (active) "✓  " else "　 ") + label,
                                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showThemePicker = false }) { Text("完成") }
            }
        )
    }

    val sheetItem = sourceItem
    if (sheetItem != null) {
        val key = sheetItem.optString("download_id")
        val formats = formatsFor(sheetItem, result ?: JSONObject(), 0)
        val selected = (selectedQualities[key] ?: 0).coerceIn(0, maxOf(0, formats.size - 1))
        ModalBottomSheet(
            onDismissRequest = { sourceItem = null },
            containerColor = MaterialTheme.colorScheme.surface,
            dragHandle = { BottomSheetDefaults.DragHandle(color = MaterialTheme.colorScheme.outline) }
        ) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp)) {
                Text("请选择视频源", Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                formats.forEachIndexed { index, format ->
                    val active = index == selected
                    Row(
                        modifier = Modifier.fillMaxWidth()
                            .clickable { selectedQualities[key] = index; sourceItem = null }
                            .padding(vertical = 16.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("源${index + 1}（${qualityLabel(format)}）", color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.SemiBold)
                            Text(if (qualityLabel(format) == "原视频") "平台提供的原始视频源" else "平台提供的媒体源", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        }
                        Text(
                            formatSize(format) + if (active) "  ← 当前选择" else "",
                            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.Normal
                        )
                    }
                    if (index != formats.lastIndex) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                }
                Spacer(Modifier.height(8.dp))
                OutlinedButton(onClick = { sourceItem = null }, modifier = Modifier.fillMaxWidth().padding(bottom = 22.dp)) {
                    Text("取消")
                }
            }
        }
    }
    }
}

@Composable
private fun MediaCard(
    item: JSONObject,
    index: Int,
    shareLink: String,
    formats: List<JSONObject>,
    selectedQuality: Int,
    busy: Boolean,
    isSelected: Boolean,
    onToggleSelection: (Boolean) -> Unit,
    onSelectSource: () -> Unit,
    onQualityChange: (Int) -> Unit,
    onCopyLink: () -> Unit,
    onDownload: (String) -> Unit
) {
    val type = item.optString("media_type", "video")
    val baseId = item.optString("download_id", "best")
    val selectedFormat = formats.getOrNull(selectedQuality)
    val quality = selectedFormat?.let { qualityLabel(it) } ?: "原始资源"
    val size = selectedFormat?.let { formatSize(it) } ?: "大小未知"
    val title = item.optString("title").ifBlank { "媒体 ${index + 1}" }
    val typeLabel = when (type) {
        "live_photo" -> "Live Photo"
        "live_photo_partial" -> "Live Photo · 仅原图"
        "animation" -> "动图"
        "image" -> "图片"
        else -> "视频"
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(17.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
    ) {
        Column(Modifier.fillMaxWidth().padding(13.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(
                    checked = isSelected,
                    onCheckedChange = onToggleSelection,
                    enabled = !busy,
                    colors = CheckboxDefaults.colors(checkedColor = MaterialTheme.colorScheme.primary)
                )
                Column(Modifier.weight(1f)) {
                    Text(title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(typeLabel, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                }
                Surface(color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(99.dp)) {
                    Text(typeLabel, Modifier.padding(horizontal = 10.dp, vertical = 5.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall)
                }
            }
            Spacer(Modifier.height(10.dp))
            MediaPreview(item, Modifier.fillMaxWidth().height(218.dp))
            if (formats.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("清晰度：$quality", color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.SemiBold)
                        Text("体积：$size", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    }
                    OutlinedButton(
                        onClick = onSelectSource,
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 7.dp)
                    ) { Text("源${selectedQuality + 1} ⇄") }
                }
            } else {
                Spacer(Modifier.height(10.dp))
                Text("原始媒体文件 · 大小以实际下载为准", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            }
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                OutlinedButton(
                    onClick = onCopyLink,
                    modifier = Modifier.weight(0.42f).height(46.dp),
                    shape = RoundedCornerShape(11.dp)
                ) { Text("复制链接") }
                Button(
                    onClick = {
                        val id = selectedFormat?.optString("format_id").orEmpty().ifBlank {
                            if (type == "live_photo" && baseId.startsWith("live_")) "${baseId}_$selectedQuality" else baseId
                        }
                        onDownload(id)
                    },
                    enabled = !busy,
                    modifier = Modifier.weight(0.58f).height(46.dp),
                    shape = RoundedCornerShape(11.dp)
                ) {
                    Text(
                        when (type) {
                            "live_photo" -> "保存动态照片"
                            "live_photo_partial" -> "保存原图"
                            "image" -> "保存图片"
                            "animation" -> "保存动图"
                            else -> "保存视频"
                        },
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

@Composable
private fun MediaPreview(item: JSONObject, modifier: Modifier = Modifier) {
    val type = item.optString("media_type")
    val videoUrl = when (type) {
        "live_photo" -> item.optString("live_video_preview")
        "video" -> item.optString("preview_url")
        else -> ""
    }
    val poster = item.optString("thumbnail").ifBlank { item.optString("preview_url") }
    if (videoUrl.isNotBlank()) {
        VideoPreview(videoUrl, poster, modifier)
    } else {
        RemoteImage(poster, modifier)
    }
}

@Composable
private fun VideoPreview(url: String, poster: String, modifier: Modifier = Modifier) {
    var playing by remember(url) { mutableStateOf(false) }
    val context = LocalContext.current
    val videoView = remember(url) { VideoView(context) }
    DisposableEffect(videoView) {
        onDispose { videoView.stopPlayback() }
    }
    if (playing) {
        AndroidView(
            factory = { videoView },
            modifier = modifier.background(Color.Black, RoundedCornerShape(13.dp)),
            update = { view ->
                if (view.tag != url) {
                    view.tag = url
                    view.setOnPreparedListener { player -> player.start() }
                    view.setOnErrorListener { _, _, _ -> playing = false; true }
                    view.setVideoURI(
                        Uri.parse(url),
                        mapOf("User-Agent" to "Mozilla/5.0", "Referer" to "https://www.douyin.com/")
                    )
                }
            }
        )
    } else {
        Box(modifier = modifier.background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(13.dp))) {
            RemoteImage(poster, Modifier.fillMaxSize())
            Button(
                onClick = { playing = true },
                modifier = Modifier.align(Alignment.Center),
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                shape = RoundedCornerShape(99.dp)
            ) { Text("▶ 预览视频", color = Color.White) }
        }
    }
}

@Composable
private fun RemoteImage(url: String, modifier: Modifier = Modifier) {
    var bitmap by remember(url) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(url) {
        bitmap = if (url.isBlank()) null else withContext(Dispatchers.IO) {
            runCatching {
                val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8000
                    readTimeout = 12000
                    setRequestProperty("User-Agent", "Mozilla/5.0")
                    setRequestProperty("Referer", "https://www.douyin.com/")
                }
                try { connection.inputStream.use { BitmapFactory.decodeStream(it) } }
                finally { connection.disconnect() }
            }.getOrNull()
        }
    }
    if (bitmap != null) {
        Image(bitmap!!.asImageBitmap(), contentDescription = "媒体预览", modifier = modifier, contentScale = ContentScale.Fit)
    } else {
        Box(modifier.background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(13.dp)), contentAlignment = Alignment.Center) {
            Text("媒体预览", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun formatsFor(item: JSONObject, data: JSONObject, index: Int): List<JSONObject> {
    val formats = item.optJSONArray("formats") ?: (if (index == 0) data.optJSONArray("formats") else null) ?: JSONArray()
    return (0 until formats.length()).mapNotNull { formats.optJSONObject(it) }
        .sortedWith(
            compareByDescending<JSONObject> { it.optBoolean("is_original") || it.optString("note").contains("原视频") }
                .thenByDescending { minOf(it.optInt("width"), it.optInt("height")) }
                .thenByDescending { it.optLong("bitrate") }
        )
}

private fun qualityLabel(format: JSONObject): String {
    if (format.optBoolean("is_original")) return "原视频"
    val note = format.optString("note")
    if (note.contains("原视频") || note.contains("原始") || note.contains("original", ignoreCase = true)) return "原视频"
    val noteMatch = Regex("(2160|1440|1080|720|540|480|360)\\s*[pP]?").find(note)
    if (noteMatch != null) return noteMatch.groupValues[1] + "P"
    val width = format.optInt("width")
    val height = format.optInt("height")
    val shortSide = when {
        width > 0 && height > 0 -> minOf(width, height)
        width > 0 -> width
        else -> height
    }
    return when {
        shortSide >= 1800 -> "2K"
        shortSide >= 1300 -> "1440P"
        shortSide >= 950 -> "1080P"
        shortSide >= 650 -> "720P"
        shortSide >= 480 -> "540P"
        shortSide >= 340 -> "360P"
        shortSide > 0 -> "${shortSide}P"
        else -> "平台可用画质"
    }
}

private fun formatSize(format: JSONObject): String {
    val bytes = format.optLong("filesize").takeIf { it > 0 } ?: format.optLong("filesize_approx")
    return if (bytes > 0) "${"%.2f".format(bytes / 1048576.0)} MB" else "大小未知"
}
