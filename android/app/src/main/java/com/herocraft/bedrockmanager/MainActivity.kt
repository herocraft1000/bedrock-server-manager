package com.herocraft.bedrockmanager

import android.os.Bundle
import android.app.DownloadManager
import android.os.Environment
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import org.json.JSONObject
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private val Navy = Color(0xFF0B1220)
private val Panel = Color(0xFF151F31)
private val Gold = Color(0xFFD6AD55)
private val Muted = Color(0xFF9AA8BC)
private val BlockShadow = Color(0xFF050A12)
private val BlockEdge = Color(0xFF34465A)
private val Emerald = Color(0xFF39B96B)
private val PixelGold = Color(0xFFE8B94F)
private val Http = OkHttpClient()

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { BedrockManagerApp() }
    }

    fun request(baseUrl: String, token: String, method: String, path: String, body: String? = null,
                callback: (Boolean, String) -> Unit) {
        Thread {
            try {
                val cleanUrl = baseUrl.trim().trimEnd('/')
                val builder = Request.Builder().url(cleanUrl + path)
                    .header("Authorization", "Bearer $token")
                    .header("Accept", "application/json")
                when (method) {
                    "POST" -> builder.post((body ?: "{}").toRequestBody("application/json; charset=utf-8".toMediaType()))
                    "PUT" -> builder.put((body ?: "{}").toRequestBody("application/json; charset=utf-8".toMediaType()))
                    "DELETE" -> builder.delete()
                    else -> builder.get()
                }
                Http.newCall(builder.build()).execute().use { response ->
                    val result = response.body?.string().orEmpty()
                    Handler(Looper.getMainLooper()).post { callback(response.isSuccessful, result.ifBlank { "HTTP ${response.code}" }) }
                }
            } catch (e: Exception) {
                Handler(Looper.getMainLooper()).post { callback(false, e.message ?: "Connection failed") }
            }
        }.start()
    }

    fun download(baseUrl: String, token: String, path: String, fileName: String): Long {
        val request = DownloadManager.Request(Uri.parse(baseUrl.trim().trimEnd('/') + path))
            .addRequestHeader("Authorization", "Bearer $token")
            .setTitle(fileName)
            .setDescription("Downloading Minecraft world backup")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
        val manager = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        return manager.enqueue(request)
    }

    fun upload(baseUrl: String, token: String, path: String, uri: Uri, callback: (Boolean, String) -> Unit) {
        Thread {
            try {
                val resolver = contentResolver
                val fileName = resolver.query(uri, null, null, null, null)?.use { cursor ->
                    val index = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
                    if (cursor.moveToFirst() && index >= 0) cursor.getString(index) else null
                } ?: "addon.mcpack"
                val bytes = resolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("Could not read selected file")
                if (bytes.size > 100 * 1024 * 1024) throw IllegalArgumentException("Add-on exceeds 100 MB")
                val media = "application/octet-stream".toMediaType()
                val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
                    .addFormDataPart("file", fileName, bytes.toRequestBody(media)).build()
                val request = Request.Builder().url(baseUrl.trim().trimEnd('/') + path)
                    .header("Authorization", "Bearer $token").post(multipart).build()
                Http.newCall(request).execute().use { response ->
                    val result = response.body?.string().orEmpty()
                    Handler(Looper.getMainLooper()).post { callback(response.isSuccessful, result.ifBlank { "HTTP ${response.code}" }) }
                }
            } catch (e: Exception) {
                Handler(Looper.getMainLooper()).post { callback(false, e.message ?: "Upload failed") }
            }
        }.start()
    }

}

private class SecureStore(context: android.content.Context) {
    private val prefs = context.getSharedPreferences("private_agent_connection", android.content.Context.MODE_PRIVATE)
    private val alias = "bedrock_manager_connection_key"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    fun save(name: String, value: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        prefs.edit()
            .putString("${name}_iv", Base64.getEncoder().encodeToString(cipher.iv))
            .putString("${name}_data", Base64.getEncoder().encodeToString(encrypted))
            .apply()
    }

    fun read(name: String): String {
        return try {
            val iv = Base64.getDecoder().decode(prefs.getString("${name}_iv", null) ?: return "")
            val data = Base64.getDecoder().decode(prefs.getString("${name}_data", null) ?: return "")
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(data), Charsets.UTF_8)
        } catch (_: Exception) { "" }
    }
}

@Composable
private fun BedrockManagerApp() {
    val context = LocalContext.current
    val activity = context as? MainActivity
    val store = remember { SecureStore(context) }
    var baseUrl by remember { mutableStateOf(store.read("url")) }
    var token by remember { mutableStateOf(store.read("token")) }
    var connected by remember { mutableStateOf(false) }
    var serverState by remember { mutableStateOf("Not connected") }
    var message by remember { mutableStateOf("Connect to your private host agent to begin.") }
    var command by remember { mutableStateOf("") }
    var consoleText by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var showStopConfirm by remember { mutableStateOf(false) }
    var serverAddress by remember { mutableStateOf("Not detected") }
    var serverPort by remember { mutableStateOf("19132") }
    var telemetryText by remember { mutableStateOf("No telemetry loaded yet.") }
    var settingsLoaded by remember { mutableStateOf(false) }
    var serverName by remember { mutableStateOf("") }
    var maxPlayers by remember { mutableStateOf("5") }
    var viewDistance by remember { mutableStateOf("10") }
    var tickDistance by remember { mutableStateOf("4") }
    var difficulty by remember { mutableStateOf("normal") }
    var gameMode by remember { mutableStateOf("survival") }
    var allowList by remember { mutableStateOf(false) }
    var onlineMode by remember { mutableStateOf(true) }
    var allowCheats by remember { mutableStateOf(false) }
    var playerName by remember { mutableStateOf("") }
    var playersText by remember { mutableStateOf("Refresh players to see the latest server list.") }
    var allowlistText by remember { mutableStateOf("Load allowlist to view entries.") }
    var backupsText by remember { mutableStateOf("Load backups to view saved worlds.") }
    var addonsText by remember { mutableStateOf("Load add-ons to view installed packs.") }
    var addonFolder by remember { mutableStateOf("") }
    var addonType by remember { mutableStateOf("behavior_packs") }
    var restoreTarget by remember { mutableStateOf("") }
    var showRestoreConfirm by remember { mutableStateOf(false) }
    fun call(path: String, method: String = "GET", body: String? = null, done: ((Boolean, String) -> Unit)? = null) {
        if (baseUrl.isBlank() || token.isBlank() || activity == null) {
            message = "Enter the private Agent URL and access token first."
            return
        }
        busy = true
        activity.request(baseUrl, token, method, path, body) { ok, result ->
            busy = false
            message = result
            if (path == "/health") { connected = ok; if (ok) call("/network") }
            if (path == "/network" && ok) {
                try {
                    val network = JSONObject(result)
                    serverAddress = network.optString("ip_address").takeUnless { it == "null" || it.isBlank() } ?: "Not detected"
                    serverPort = network.optString("port", "19132")
                } catch (_: Exception) { serverAddress = "Not detected" }
            }
            if (done != null) done(ok, result)
        }
    }


    val addonPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null && activity != null) {
            activity.upload(baseUrl, token, "/addons", uri) { ok, result ->
                message = result
                if (ok) call("/addons") { good, data -> if (good) addonsText = data }
            }
        }
    }

    MaterialTheme(colorScheme = darkColorScheme(
        background = Navy, surface = Panel, primary = Gold,
        onBackground = Color.White, onSurface = Color.White
    )) {
        Column(
            Modifier.fillMaxSize().background(Navy).verticalScroll(rememberScrollState()).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text("BEDROCK", color = Gold, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            Text("Server Manager", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Bold)
            Text("Full control for your Bedrock world", color = Muted, fontSize = 14.sp)

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("HOST CONNECTION", color = Gold, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        Text(if (connected) "CONNECTED" else "OFFLINE", color = if (connected) Color(0xFF80D6A5) else Muted, fontSize = 11.sp)
                    }
                    OutlinedTextField(baseUrl, { baseUrl = it }, label = { Text("Agent URL (e.g. http://127.0.0.1:8787)") }, singleLine = true, shape = RectangleShape, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(token, { token = it }, label = { Text("Agent access token") }, singleLine = true, shape = RectangleShape, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PixelButton(onClick = { store.save("url", baseUrl.trim()); store.save("token", token); message = "Connection details saved securely on this device." }, modifier = Modifier.weight(1f)) { Text("Save securely") }
                        PixelButton(outlined = true, onClick = { call("/health") }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Test") }
                    }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("SERVER ADDRESS", color = Gold, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        Text("LAN", color = Emerald, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    }
                    Text(serverAddress, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                    Text("UDP Port  $serverPort", color = Muted, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PixelButton(onClick = {
                            call("/network") { ok, result ->
                                if (ok) {
                                    try {
                                        val network = JSONObject(result)
                                        serverAddress = network.optString("ip_address").takeUnless { it == "null" || it.isBlank() } ?: "Not detected"
                                        serverPort = network.optString("port", "19132")
                                    } catch (_: Exception) { serverAddress = "Not detected" }
                                }
                            }
                        }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Refresh address") }
                        PixelButton(outlined = true, onClick = {
                            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            val value = if (serverAddress == "Not detected") "" else "$serverAddress:$serverPort"
                            if (value.isNotBlank()) {
                                clipboard.setPrimaryClip(ClipData.newPlainText("Bedrock Server Address", value))
                                message = "Server address copied: $value"
                            } else message = "Address is not available yet. Refresh it first."
                        }, modifier = Modifier.weight(1f), enabled = serverAddress != "Not detected") { Text("Copy address") }
                    }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("SERVER CONTROL", color = Gold, fontWeight = FontWeight.Bold)
                    Text(serverState, color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PixelButton(onClick = { call("/server/start", "POST") }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Start") }
                        PixelButton(onClick = { showStopConfirm = true }, modifier = Modifier.weight(1f), enabled = !busy, containerColor = Color(0xFF743D42)) { Text("Stop") }
                        PixelButton(outlined = true, onClick = { call("/server/restart", "POST") }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Restart") }
                    }
                    PixelButton(outlined = true, onClick = {
                        call("/status") { ok, result ->
                            if (ok) {
                                val status = JSONObject(result)
                                val running = status.optBoolean("running")
                                val managed = status.optBoolean("managed_by_agent")
                                serverState = if (running) {
                                    if (managed) "SERVER ONLINE • APP MANAGED" else "SERVER ONLINE • TERMUX"
                                } else "SERVER OFFLINE"
                                if (running && !managed) message = "Server is currently running from Termux. Stop it safely once, then start it from this app to enable console, player and full process controls."
                            }
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy) { Text("Refresh live status") }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("DEVICE & SERVER TELEMETRY", color = Gold, fontWeight = FontWeight.Bold)
                    Text(telemetryText, color = Muted, fontSize = 12.sp, lineHeight = 18.sp)
                    PixelButton(outlined = true, onClick = {
                        call("/telemetry") { ok, data ->
                            if (ok) try {
                                val j = JSONObject(data)
                                val total = j.optLong("memory_total_bytes") / (1024*1024)
                                val free = j.optLong("memory_available_bytes") / (1024*1024)
                                val disk = j.optLong("disk_free_bytes") / (1024*1024*1024)
                                val rss = j.optLong("server_rss_bytes") / (1024*1024)
                                telemetryText = "RAM: ${free} MB free / ${total} MB\nServer memory: ${rss} MB\nFree storage: ${disk} GB\nPID: ${j.optString("pid")}\nManaged by app: ${j.optBoolean("managed_by_agent")}"
                            } catch (_: Exception) { telemetryText = data } else telemetryText = data
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy) { Text("Refresh telemetry") }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("SERVER SETTINGS", color = Gold, fontWeight = FontWeight.Bold)
                    PixelButton(outlined = true, onClick = {
                        call("/settings") { ok, data ->
                            if (ok) try {
                                val j = JSONObject(data)
                                serverName = j.optString("server-name", "")
                                maxPlayers = j.optString("max-players", "5")
                                viewDistance = j.optString("view-distance", "10")
                                tickDistance = j.optString("tick-distance", "4")
                                difficulty = j.optString("difficulty", "normal")
                                gameMode = j.optString("gamemode", "survival")
                                allowList = j.optString("allow-list", "false").toBoolean()
                                onlineMode = j.optString("online-mode", "true").toBoolean()
                                allowCheats = j.optString("allow-cheats", "false").toBoolean()
                                settingsLoaded = true
                            } catch (_: Exception) { message = data }
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy) { Text("Load current settings") }
                    OutlinedTextField(serverName, { serverName = it }, label = { Text("Server name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(maxPlayers, { maxPlayers = it }, label = { Text("Max players") }, singleLine = true, modifier = Modifier.weight(1f))
                        OutlinedTextField(viewDistance, { viewDistance = it }, label = { Text("View distance") }, singleLine = true, modifier = Modifier.weight(1f))
                        OutlinedTextField(tickDistance, { tickDistance = it }, label = { Text("Tick distance") }, singleLine = true, modifier = Modifier.weight(1f))
                    }
                    Text("Difficulty: $difficulty • Mode: $gameMode", color = Muted, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("peaceful", "easy", "normal", "hard").forEach { v ->
                            PixelButton(outlined = difficulty != v, onClick = { difficulty = v }, modifier = Modifier.weight(1f), contentPadding = PaddingValues(horizontal = 3.dp)) { Text(v, fontSize = 10.sp) }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("survival", "creative", "adventure", "spectator").forEach { v ->
                            PixelButton(outlined = gameMode != v, onClick = { gameMode = v }, modifier = Modifier.weight(1f), contentPadding = PaddingValues(horizontal = 2.dp)) { Text(v.take(4), fontSize = 10.sp) }
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Allowlist", modifier = Modifier.weight(1f), color = Muted)
                        Switch(allowList, { allowList = it })
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Online authentication", modifier = Modifier.weight(1f), color = Muted)
                        Switch(onlineMode, { onlineMode = it })
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Allow cheats", modifier = Modifier.weight(1f), color = Muted)
                        Switch(allowCheats, { allowCheats = it })
                    }
                    PixelButton(onClick = {
                        val payload = JSONObject()
                            .put("server_name", serverName).put("max_players", maxPlayers.toIntOrNull() ?: 5)
                            .put("view_distance", viewDistance.toIntOrNull() ?: 10).put("tick_distance", tickDistance.toIntOrNull() ?: 4)
                            .put("difficulty", difficulty).put("gamemode", gameMode)
                            .put("allow_list", allowList).put("online_mode", onlineMode).put("allow_cheats", allowCheats).toString()
                        call("/settings", "PUT", payload) { ok, data -> message = if (ok) "Settings saved. Restart required. $data" else data }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy && settingsLoaded) { Text("Save settings (server must be stopped)") }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("PLAYERS & ALLOWLIST", color = Gold, fontWeight = FontWeight.Bold)
                    OutlinedTextField(playerName, { playerName = it }, label = { Text("Minecraft player name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PixelButton(outlined = true, onClick = {
                            call("/players") { ok, data ->
                                if (ok) try {
                                    val j = JSONObject(data)
                                    val names = j.optJSONArray("players")
                                    val online = if (names == null || names.length() == 0) "No names returned" else (0 until names.length()).joinToString(", ") { names.getString(it) }
                                    playersText = "Online: ${j.optString("online_count", "?")} / ${j.optString("max_players", "?")}\n$online"
                                } catch (_: Exception) { playersText = data } else playersText = data
                            }
                        }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Refresh players") }
                        PixelButton(outlined = true, onClick = { call("/allowlist") { ok, data -> if (ok) allowlistText = data else message = data } }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Load allowlist") }
                    }
                    Text(playersText, color = Muted, fontSize = 11.sp)
                    Text(allowlistText, color = Muted, fontSize = 11.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PixelButton(onClick = {
                            call("/allowlist", "POST", JSONObject().put("name", playerName).toString()) { ok, data -> message = data; if (ok) call("/allowlist") { good, result -> if (good) allowlistText = result } }
                        }, modifier = Modifier.weight(1f), enabled = !busy && playerName.isNotBlank()) { Text("Add allowlist") }
                        PixelButton(outlined = true, onClick = {
                            call("/allowlist/${playerName}", "DELETE") { ok, data -> message = data; if (ok) call("/allowlist") { good, result -> if (good) allowlistText = result } }
                        }, modifier = Modifier.weight(1f), enabled = !busy && playerName.isNotBlank()) { Text("Remove") }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PixelButton(outlined = true, onClick = { call("/players/${playerName}/kick", "POST") }, modifier = Modifier.weight(1f), enabled = !busy && playerName.isNotBlank()) { Text("Kick") }
                        PixelButton(outlined = true, onClick = { call("/players/${playerName}/ban", "POST") }, modifier = Modifier.weight(1f), enabled = !busy && playerName.isNotBlank()) { Text("Ban") }
                        PixelButton(outlined = true, onClick = { call("/players/${playerName}/pardon", "POST") }, modifier = Modifier.weight(1f), enabled = !busy && playerName.isNotBlank()) { Text("Pardon") }
                    }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("WORLD BACKUPS", color = Gold, fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        PixelButton(onClick = { call("/backups", "POST") }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Create backup") }
                        PixelButton(outlined = true, onClick = { call("/backups") { ok, data -> if (ok) backupsText = data else message = data } }, modifier = Modifier.weight(1f), enabled = !busy) { Text("List backups") }
                    }
                    Text(backupsText, color = Muted, fontSize = 11.sp)
                    OutlinedTextField(restoreTarget, { restoreTarget = it }, label = { Text("Backup filename to restore") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        PixelButton(onClick = { showRestoreConfirm = true }, modifier = Modifier.weight(1f), enabled = !busy && restoreTarget.startsWith("world-") && restoreTarget.endsWith(".zip"), containerColor = Color(0xFF743D42)) { Text("Restore") }
                        PixelButton(outlined = true, onClick = {
                            call("/backups/${restoreTarget}", "DELETE") { ok, data -> message = data; if (ok) call("/backups") { good, result -> if (good) backupsText = result } }
                        }, modifier = Modifier.weight(1f), enabled = !busy && restoreTarget.startsWith("world-") && restoreTarget.endsWith(".zip")) { Text("Delete backup") }
                    }
                    PixelButton(outlined = true, onClick = {
                        if (activity != null && baseUrl.isNotBlank() && token.isNotBlank()) {
                            activity.download(baseUrl, token, "/backups/${restoreTarget}/download", restoreTarget)
                            message = "Backup download was added to Android Downloads."
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy && restoreTarget.startsWith("world-") && restoreTarget.endsWith(".zip")) { Text("Download backup") }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("ADD-ONS", color = Gold, fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        PixelButton(onClick = { addonPicker.launch("*/*") }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Upload .mcpack / .mcaddon") }
                        PixelButton(outlined = true, onClick = { call("/addons") { ok, data -> if (ok) addonsText = data else message = data } }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Refresh packs") }
                    }
                    Text(addonsText, color = Muted, fontSize = 11.sp)
                    OutlinedTextField(addonFolder, { addonFolder = it }, label = { Text("Installed add-on folder name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PixelButton(outlined = addonType != "behavior_packs", onClick = { addonType = "behavior_packs" }, modifier = Modifier.weight(1f)) { Text("Behavior pack", fontSize = 10.sp) }
                        PixelButton(outlined = addonType != "resource_packs", onClick = { addonType = "resource_packs" }, modifier = Modifier.weight(1f)) { Text("Resource pack", fontSize = 10.sp) }
                    }
                    PixelButton(outlined = true, onClick = {
                        call("/addons/${addonType}/${addonFolder}", "DELETE") { ok, data -> message = data; if (ok) call("/addons") { good, result -> if (good) addonsText = result } }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy && addonFolder.isNotBlank()) { Text("Remove selected add-on (server stopped)") }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("GAME MODE", color = Gold, fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Survival", "Creative").forEach { mode ->
                            PixelButton(outlined = true, onClick = { sendMcCommand(modeCommand(mode), ::call) }, modifier = Modifier.weight(1f), enabled = !busy) { Text(mode) }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Adventure", "Spectator").forEach { mode ->
                            PixelButton(outlined = true, onClick = { sendMcCommand(modeCommand(mode), ::call) }, modifier = Modifier.weight(1f), enabled = !busy) { Text(mode) }
                        }
                    }
                    Text("DIFFICULTY", color = Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("Peaceful", "Easy", "Normal", "Hard").forEach { level ->
                            PixelButton(outlined = true, onClick = { sendMcCommand("difficulty ${level.lowercase()}", ::call) }, modifier = Modifier.weight(1f), contentPadding = PaddingValues(horizontal = 4.dp), enabled = !busy) { Text(level, fontSize = 10.sp) }
                        }
                    }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("WORLD CONTROLS", color = Gold, fontWeight = FontWeight.Bold)
                    Text("Time", color = Muted, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Day" to "time set day", "Noon" to "time set noon", "Night" to "time set night").forEach { (label, cmd) ->
                            PixelButton(outlined = true, onClick = { sendMcCommand(cmd, ::call) }, modifier = Modifier.weight(1f), enabled = !busy) { Text(label) }
                        }
                    }
                    Text("Weather", color = Muted, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Clear" to "weather clear", "Rain" to "weather rain", "Thunder" to "weather thunder").forEach { (label, cmd) ->
                            PixelButton(outlined = true, onClick = { sendMcCommand(cmd, ::call) }, modifier = Modifier.weight(1f), contentPadding = PaddingValues(horizontal = 5.dp), enabled = !busy) { Text(label, fontSize = 11.sp) }
                        }
                    }
                    Text("Quick gamerules", color = Muted, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PixelButton(outlined = true, onClick = { sendMcCommand("gamerule keepinventory true", ::call) }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Keep inventory ON") }
                        PixelButton(outlined = true, onClick = { sendMcCommand("gamerule keepinventory false", ::call) }, modifier = Modifier.weight(1f), enabled = !busy) { Text("Keep inventory OFF") }
                    }
                }
            }

            PixelPanel {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("MINECRAFT CONSOLE", color = Gold, fontWeight = FontWeight.Bold)
                    OutlinedTextField(command, { command = it }, label = { Text("Minecraft command (without /)") }, shape = RectangleShape, modifier = Modifier.fillMaxWidth(), singleLine = true)
                    PixelButton(onClick = {
                        val payload = JSONObject().put("command", command).toString()
                        call("/command", "POST", payload) { ok, result ->
                            if (ok) { consoleText = "$ ${command}\n${result}\n" + consoleText; command = "" }
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy && command.isNotBlank()) { Text("Send command") }
                    PixelButton(outlined = true, onClick = {
                        call("/logs?lines=80") { ok, result ->
                            if (ok) consoleText = try { JSONObject(result).getJSONArray("lines").let { arr -> (0 until arr.length()).joinToString("\n") { arr.getString(it) } } } catch (_: Exception) { result }
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !busy) { Text("Refresh server logs") }
                    PixelConsole(consoleText.ifBlank { "Console output will appear here." })
                }
            }

            Text(message, color = Muted, fontSize = 12.sp)
            Text("PRIVATE OWNER BUILD • 0.2.0", color = Muted, fontSize = 10.sp)
        }
    }

    if (showRestoreConfirm) {
        AlertDialog(
            onDismissRequest = { showRestoreConfirm = false },
            title = { Text("Restore world backup?") },
            text = { Text("This replaces the configured world folder. The Agent creates a safety copy first. The server must be stopped.") },
            confirmButton = {
                PixelButton(onClick = {
                    showRestoreConfirm = false
                    call("/backups/restore", "POST", JSONObject().put("filename", restoreTarget).put("confirm", true).toString()) { ok, data -> message = data }
                }) { Text("Confirm restore") }
            },
            dismissButton = { PixelButton(outlined = true, onClick = { showRestoreConfirm = false }) { Text("Cancel") } }
        )
    }

    if (showStopConfirm) {
        AlertDialog(
            onDismissRequest = { showStopConfirm = false },
            title = { Text("Stop Minecraft Server?") },
            text = { Text("The manager will send the safe stop command and wait for the world to save.") },
            confirmButton = {
                PixelButton(outlined = true, onClick = { showStopConfirm = false; call("/server/stop", "POST") }) { Text("Stop server") }
            },
            dismissButton = { PixelButton(outlined = true, onClick = { showStopConfirm = false }) { Text("Cancel") } }
        )
    }
}


@Composable
private fun PixelPanel(content: @Composable BoxScope.() -> Unit) {
    Box(Modifier.fillMaxWidth().padding(bottom = 5.dp)) {
        Box(Modifier.matchParentSize().padding(top = 5.dp).background(BlockShadow, RectangleShape))
        Box(
            Modifier.fillMaxWidth().border(BorderStroke(1.dp, BlockEdge), RectangleShape)
                .background(Panel, RectangleShape).padding(14.dp)
        ) { content() }
        Box(Modifier.align(Alignment.TopStart).height(3.dp).width(34.dp).background(PixelGold))
        Box(Modifier.align(Alignment.TopEnd).height(3.dp).width(18.dp).background(Emerald))
    }
}

@Composable
private fun PixelButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    outlined: Boolean = false,
    containerColor: Color? = null,
    contentPadding: PaddingValues = PaddingValues(horizontal = 12.dp, vertical = 9.dp),
    content: @Composable RowScope.() -> Unit
) {
    val face = containerColor ?: if (outlined) Color(0xFF111B29) else Color(0xFF267A4B)
    val edge = when {
        containerColor != null -> Color(0xFF9C5555)
        outlined -> BlockEdge
        else -> Color(0xFF55D889)
    }
    Box(modifier = modifier.heightIn(min = 42.dp)) {
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(5.dp).background(BlockShadow))
        Surface(
            onClick = onClick, enabled = enabled,
            modifier = Modifier.fillMaxWidth().padding(bottom = 5.dp),
            shape = RectangleShape,
            color = if (enabled) face else Color(0xFF293341),
            contentColor = Color.White,
            border = BorderStroke(1.dp, edge)
        ) {
            Row(
                Modifier.defaultMinSize(minHeight = 37.dp).padding(contentPadding),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
                content = content
            )
        }
    }
}

@Composable
private fun PixelConsole(value: String) {
    Box(
        Modifier.fillMaxWidth().heightIn(min = 90.dp, max = 210.dp)
            .border(BorderStroke(2.dp, BlockEdge), RectangleShape)
            .background(Color(0xFF050B12), RectangleShape).padding(11.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                Box(Modifier.size(7.dp).background(Emerald, RectangleShape))
                Text("LIVE TERMINAL", color = Emerald, fontSize = 9.sp, fontWeight = FontWeight.Bold)
            }
            Text(value, color = Color(0xFFB8D7C4), fontSize = 11.sp, lineHeight = 16.sp)
        }
    }
}


private fun modeCommand(mode: String) = "gamemode ${mode.lowercase()} @a"

private fun sendMcCommand(command: String, call: (String, String, String?, ((Boolean, String) -> Unit)?) -> Unit) {
    call("/command", "POST", JSONObject().put("command", command).toString(), null)
}
