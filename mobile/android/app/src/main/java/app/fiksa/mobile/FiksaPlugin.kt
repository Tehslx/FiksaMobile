package app.fiksa.mobile

import android.Manifest
import android.app.Activity
import android.app.RecoverableSecurityException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ActivityInfo
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.media.metrics.LogSessionId
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Size
import android.view.HapticFeedbackConstants
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.AudioEncoderSettings
import androidx.media3.transformer.Codec
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.EncoderUtil
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max

/**
 * Everything the phone build needs from Android that the WebView cannot do:
 * the recordings on the phone (MediaStore), their previews, a frame into the
 * gallery, a clip cut with Media3 Transformer, deleting, the system bars, and the
 * browser round trip of the Google / Discord sign-in.
 *
 * JS side: mobile/src/native.js.
 */
@UnstableApi
@CapacitorPlugin(
    name = "Fiksa",
    permissions = [
        Permission(alias = "video", strings = [Manifest.permission.READ_MEDIA_VIDEO]),
        Permission(alias = "storage", strings = [Manifest.permission.READ_EXTERNAL_STORAGE]),
        Permission(alias = "mic", strings = [Manifest.permission.RECORD_AUDIO]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class FiksaPlugin : Plugin() {
    // ponytail: two workers for thumbnails, frames, shots and copies; a queue per kind if lists ever stall behind a copy.
    private val io = Executors.newFixedThreadPool(2)
    // A long file's waveform takes seconds: not in the way of thumbnails.
    private val slow = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val resolver get() = context.contentResolver

    private lateinit var deleteLauncher: ActivityResultLauncher<IntentSenderRequest>
    private var pendingDelete: PluginCall? = null
    private var pendingUris: List<Uri> = emptyList()

    private lateinit var pickLauncher: ActivityResultLauncher<Array<String>>
    private var pendingPick: PluginCall? = null

    override fun load() {
        pickLauncher = bridge.registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            val call = pendingPick ?: return@registerForActivityResult
            pendingPick = null
            if (uri == null) call.resolve(JSObject()) else io.execute { describePicked(call, uri) }
        }
        deleteLauncher = bridge.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
            val call = pendingDelete ?: return@registerForActivityResult
            pendingDelete = null
            var deleted = result.resultCode == Activity.RESULT_OK
            // Android 10 asked about one file; the delete itself is still ours to do.
            if (deleted && Build.VERSION.SDK_INT < 30) {
                deleted = runCatching { pendingUris.forEach { resolver.delete(it, null, null) } }.isSuccess
            }
            call.resolve(JSObject().put("deleted", deleted))
        }
        resolver.registerContentObserver(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, mediaObserver)
    }

    override fun handleOnDestroy() {
        resolver.unregisterContentObserver(mediaObserver)
        recorder?.let { runCatching { it.stop() }; it.release() }
        recorder = null
        oauthFinish(JSObject().put("error", "cancelled"))
    }

    /**
     * Back in the app while a sign-in tab was open: the tab is gone (it sits on top of
     * this activity, in its task), so nothing is coming. A finished sign-in has already
     * delivered its code by now — it is taken before the tab is sent back here.
     */
    override fun handleOnResume() {
        if (oauthCall != null) oauthFinish(JSObject().put("error", "cancelled"))
    }

    // ── Device ───────────────────────────────────────────────────────────────

    /** ANDROID_ID (per app signing key and user) and a readable model name, for the account's device seat. */
    @PluginMethod
    fun device(call: PluginCall) {
        val id = Settings.Secure.getString(resolver, Settings.Secure.ANDROID_ID) ?: ""
        val maker = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
        val model = if (Build.MODEL.startsWith(Build.MANUFACTURER, ignoreCase = true)) Build.MODEL else "$maker ${Build.MODEL}"
        call.resolve(JSObject().put("id", id).put("model", model))
    }

    // ── System bars ──────────────────────────────────────────────────────────

    /**
     * The bars take the page's --bg: the page is drawn under them (edge to edge), and
     * where the WebView is too old for that, the window behind it shows this colour.
     */
    private var themeColor = Color.BLACK

    @PluginMethod
    fun setTheme(call: PluginCall) {
        val dark = call.getBoolean("dark", true)!!
        val color = runCatching { Color.parseColor(call.getString("color")) }.getOrDefault(Color.BLACK)
        themeColor = color
        activity.runOnUiThread {
            val window = activity.window
            window.decorView.setBackgroundColor(color)
            bridge.webView.setBackgroundColor(color)
            // No grey scrim over a 3-button navigation bar: it is the page's colour.
            window.isNavigationBarContrastEnforced = false
            WindowCompat.getInsetsController(window, window.decorView).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
            call.resolve()
        }
    }

    /** Player full screen: bars hidden (a swipe brings them back), landscape for a landscape video. */
    @PluginMethod
    fun setFullscreen(call: PluginCall) {
        val on = call.getBoolean("on", false)!!
        val landscape = call.getBoolean("landscape", true)!!
        activity.runOnUiThread {
            val window = activity.window
            val bars = WindowCompat.getInsetsController(window, window.decorView)
            // Around a camera cutout the window itself shows: black under a video.
            window.decorView.setBackgroundColor(if (on) Color.BLACK else themeColor)
            if (on) {
                bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                bars.hide(WindowInsetsCompat.Type.systemBars())
                if (landscape) activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                bars.show(WindowInsetsCompat.Type.systemBars())
                activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            }
            call.resolve()
        }
    }

    /**
     * The clip handles sit at the screen edges, where a swipe is Android's "back".
     * This band (CSS px from the top of the page, full width) keeps the swipe for
     * the page; height 0 gives it back. Android honours up to 200 dp per edge.
     */
    @PluginMethod
    fun excludeGestures(call: PluginCall) {
        val d = context.resources.displayMetrics.density
        val top = (((call.data.opt("top") as? Number)?.toDouble() ?: 0.0) * d).toInt()
        val height = (((call.data.opt("height") as? Number)?.toDouble() ?: 0.0) * d).toInt()
        activity.runOnUiThread {
            val view = bridge.webView
            view.systemGestureExclusionRects = if (height > 0) listOf(Rect(0, top, view.width, top + height)) else emptyList()
            call.resolve()
        }
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        activity.startActivity(intent)
        call.resolve()
    }

    // ── Recordings on the phone ──────────────────────────────────────────────

    /**
     * Any video added, changed or removed, by anybody (a file manager, the gallery, a
     * PC over USB): "mediaChanged" to the page, which reads the list again. A burst of
     * changes (a clip being written) is one event.
     */
    private val mediaChanged = Runnable { notifyListeners("mediaChanged", JSObject()) }
    private val mediaObserver = object : ContentObserver(main) {
        override fun onChange(selfChange: Boolean) {
            main.removeCallbacks(mediaChanged)
            main.postDelayed(mediaChanged, 400)
        }
    }

    /** Whether the file behind a MediaStore entry still opens: the player asks when a video fails to load. */
    @PluginMethod
    fun exists(call: PluginCall) {
        val uri = Uri.parse(call.getString("uri") ?: return call.reject("uri required"))
        io.execute {
            val ok = runCatching { resolver.openFileDescriptor(uri, "r")?.use { true } ?: false }.getOrDefault(false)
            call.resolve(JSObject().put("exists", ok))
        }
    }

    private fun mediaAlias() = if (Build.VERSION.SDK_INT >= 33) "video" else "storage"

    /** Every video on the phone, newest first. Asks for access the first time. */
    /** `ask: true` shows Android's permission dialog when access is missing; without it, only checks. */
    @PluginMethod
    fun listVideos(call: PluginCall) {
        if (call.getBoolean("ask", false)!! && getPermissionState(mediaAlias()) != PermissionState.GRANTED) {
            requestPermissionForAlias(mediaAlias(), call, "onMediaPermission")
        } else onMediaPermission(call)
    }

    @PermissionCallback
    private fun onMediaPermission(call: PluginCall) {
        if (getPermissionState(mediaAlias()) == PermissionState.GRANTED) io.execute { queryVideos(call) }
        else call.resolve(JSObject().put("permission", "denied").put("videos", JSArray()))
    }

    private fun queryVideos(call: PluginCall) {
        val cols = arrayOf(
            MediaStore.Video.Media._ID, MediaStore.Video.Media.DISPLAY_NAME, MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE, MediaStore.Video.Media.DATE_MODIFIED, MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.RELATIVE_PATH, MediaStore.Video.Media.DATA,
            MediaStore.Video.Media.WIDTH, MediaStore.Video.Media.HEIGHT, MediaStore.Video.Media.ORIENTATION,
        )
        // Every video the gallery sees: Telegram and WhatsApp keep theirs in Android/media,
        // other apps in Pictures or a folder of their own.
        val list = JSArray()
        try {
            resolver.query(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cols, null, null, "${MediaStore.Video.Media.DATE_MODIFIED} DESC")?.use { c ->
                while (c.moveToNext()) {
                    // An entry whose file was deleted behind MediaStore's back stays until the
                    // folder is scanned again. Android 11+ reads media by path; 10 cannot.
                    val file = c.getString(7)
                    if (Build.VERSION.SDK_INT >= 30 && file != null && !File(file).exists()) continue
                    val id = c.getLong(0)
                    // The picture as shown: a phone held upright stores it sideways and says so.
                    val turned = c.getInt(10) % 180 != 0
                    list.put(JSObject()
                        .put("width", if (turned) c.getInt(9) else c.getInt(8))
                        .put("height", if (turned) c.getInt(8) else c.getInt(9))
                        .put("id", id)
                        .put("uri", ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id).toString())
                        .put("name", c.getString(1) ?: "")
                        .put("duration", c.getLong(2))
                        .put("size", c.getLong(3))
                        .put("modified", c.getLong(4) * 1000)
                        .put("folder", c.getString(5) ?: "")
                        .put("path", c.getString(6) ?: ""))
                }
            }
            call.resolve(JSObject().put("permission", "granted").put("videos", list))
        } catch (e: Exception) {
            call.reject(e.message, "list_failed", e)
        }
    }

    /** A 16:9-ish preview for the list, cached per file version. Returns a file path for convertFileSrc. */
    @PluginMethod
    fun thumbnail(call: PluginCall) {
        val id = call.num("id") ?: return call.reject("id required")
        val version = call.num("modified") ?: 0L
        io.execute {
            try {
                val file = File(context.cacheDir, "thumbs/$id-$version.jpg")
                if (!file.exists()) {
                    val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
                    val bmp = resolver.loadThumbnail(uri, Size(640, 360), null)
                    save(bmp, file)
                }
                call.resolve(JSObject().put("path", file.absolutePath))
            } catch (e: Exception) {
                call.reject(e.message, "thumbnail_failed", e)
            }
        }
    }

    /** Frames across the whole video for the clip strip, `count` of them, `width`×`height` px each. */
    @PluginMethod
    fun frames(call: PluginCall) {
        val uri = Uri.parse(call.getString("uri") ?: return call.reject("uri required"))
        val key = call.getString("key") ?: "x"
        val count = call.getInt("count", 10)!!.coerceIn(1, 30)
        val w = call.getInt("width", 160)!!
        val h = call.getInt("height", 90)!!
        io.execute {
            val r = MediaMetadataRetriever()
            try {
                r.setDataSource(context, uri)
                val durationUs = (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLong() ?: 0L) * 1000
                val paths = JSArray()
                for (i in 0 until count) {
                    val file = File(context.cacheDir, "frames/$key-$count-$i.jpg")
                    if (!file.exists()) {
                        val at = durationUs * (2 * i + 1) / (2 * count)
                        val bmp = r.getScaledFrameAtTime(at, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, w, h) ?: continue
                        save(bmp, file)
                    }
                    paths.put(file.absolutePath)
                }
                call.resolve(JSObject().put("paths", paths))
            } catch (e: Exception) {
                call.reject(e.message, "frames_failed", e)
            } finally {
                r.release()
            }
        }
    }

    /**
     * The sound's loudness, `rate` values a second over the whole file, 0 (−48 dB or less) to 255
     * (full scale), comma-separated: the timeline's waveform. Decoded once, then cached.
     */
    @PluginMethod
    fun peaks(call: PluginCall) {
        val uri = Render.uri(call.getString("uri") ?: return call.reject("uri required"))
        val rate = call.getInt("rate", 20)!!.coerceIn(1, 100)
        slow.execute {
            val file = File(context.cacheDir, "peaks/${Integer.toHexString(uri.toString().hashCode())}-$rate.txt")
            try {
                val text = if (file.exists()) file.readText()
                    else peaksOf(uri, rate).joinToString(",").also { file.parentFile?.mkdirs(); file.writeText(it) }
                call.resolve(JSObject().put("peaks", text))
            } catch (e: Exception) {
                call.reject(e.message, "peaks_failed", e)
            }
        }
    }

    private fun peaksOf(uri: Uri, rate: Int): List<Int> {
        val ex = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            if (uri.scheme == "file") ex.setDataSource(uri.path!!) else ex.setDataSource(context, uri, null)
            val track = (0 until ex.trackCount).first { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty().startsWith("audio/") }
            val f = ex.getTrackFormat(track)
            ex.selectTrack(track)
            val c = MediaCodec.createDecoderByType(f.getString(MediaFormat.KEY_MIME)!!)
            codec = c
            c.configure(f, null, null, 0)
            c.start()
            val out = ArrayList<Int>()
            val info = MediaCodec.BufferInfo()
            var fed = false
            while (true) {
                // Fed as fast as the decoder takes it, so it never waits on us.
                while (!fed) {
                    val i = c.dequeueInputBuffer(0)
                    if (i < 0) break
                    val n = ex.readSampleData(c.getInputBuffer(i)!!, 0)
                    if (n < 0) { c.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); fed = true }
                    else { c.queueInputBuffer(i, 0, n, ex.sampleTime, 0); ex.advance() }
                }
                val o = c.dequeueOutputBuffer(info, 2_000)
                if (o < 0) continue
                // A decoder's buffer is ~20 ms: its loudness (RMS, 16-bit PCM) goes to the slot it starts in.
                val pcm = c.getOutputBuffer(o)!!.order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                // Every 4th sample is plenty for a loudness.
                var sum = 0.0
                var n = 0
                var k = pcm.position()
                while (k < pcm.limit()) { val v = pcm.get(k).toDouble(); sum += v * v; n++; k += 4 }
                c.releaseOutputBuffer(o, false)
                if (n > 0) {
                    val db = 20 * Math.log10(max(1e-9, Math.sqrt(sum / n) / 32768))
                    val v = ((db + 48) / 48 * 255).toInt().coerceIn(0, 255)
                    val at = (info.presentationTimeUs * rate / 1_000_000).toInt()
                    if (at >= 0) {
                        while (out.size <= at) out += 0
                        out[at] = max(out[at], v)
                    }
                }
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
            }
            return out
        } finally {
            codec?.release()
            ex.release()
        }
    }

    // ── Into the gallery ─────────────────────────────────────────────────────

    /** The exact frame at `timeMs`, full resolution, as a PNG in Pictures/FIKSA. */
    @PluginMethod
    fun screenshot(call: PluginCall) {
        val uri = Uri.parse(call.getString("uri") ?: return call.reject("uri required"))
        val timeMs = call.num("timeMs") ?: 0L
        val name = fileName(call.getString("name"), "FIKSA")
        io.execute {
            val r = MediaMetadataRetriever()
            try {
                r.setDataSource(context, uri)
                val bmp = r.getFrameAtTime(timeMs * 1000, MediaMetadataRetriever.OPTION_CLOSEST)
                    ?: return@execute call.reject("no frame", "screenshot_failed")
                val out = publish(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), "$name.png", "image/png", "Pictures/FIKSA") {
                    bmp.compress(Bitmap.CompressFormat.PNG, 100, it)
                }
                call.resolve(JSObject().put("uri", out.toString()))
            } catch (e: Exception) {
                call.reject(e.message, "screenshot_failed", e)
            } finally {
                r.release()
            }
        }
    }

    /**
     * [startMs, endMs) of the video as a new mp4 in Movies/FIKSA.
     *
     * The streams are copied as they are, as the desktop app's clips are: the picture is
     * the source's own and no encoder is waited on. The copy starts at the keyframe before
     * startMs, and an edit list has players start at startMs itself. Only a copy the muxer
     * refuses is re-encoded. (Trim optimization, which re-encodes up to the first keyframe,
     * gives up when this phone's encoder writes a stream setup unlike the source's, as it
     * did for every Telegram video, and then re-encoded the whole clip.)
     */
    @PluginMethod
    fun clip(call: PluginCall) {
        val src = Uri.parse(call.getString("uri") ?: return call.reject("uri required"))
        val startMs = call.num("startMs") ?: return call.reject("startMs required")
        val endMs = call.num("endMs") ?: return call.reject("endMs required")
        if (endMs <= startMs) return call.reject("empty clip", "clip_empty")
        val name = fileName(call.getString("name"), "FIKSA clip")

        val (videoBitrate, audioBitrate) = bitrates(src)
        val p = probe(src)
        val mime = encodable(p.mime, p.width, p.height)
        val item = EditedMediaItem.Builder(
            MediaItem.Builder()
                .setUri(src)
                .setClippingConfiguration(
                    MediaItem.ClippingConfiguration.Builder().setStartPositionMs(startMs).setEndPositionMs(endMs).build()
                )
                .build()
        ).build()

        fun attempt(copy: Boolean) {
            val composition = Composition.Builder(EditedMediaItemSequence.withAudioAndVideoFrom(listOf(item)))
                .apply { if (copy) setTransmuxVideo(true).setTransmuxAudio(true) }
                .build()
            export(call, name, "clipProgress", {
                if (copy) it.experimentalSetMp4EditListTrimEnabled(true)
                else it.setEncoderFactory(encoders(videoBitrate, audioBitrate)).apply { if (mime != p.mime) setVideoMimeType(mime) }
            }, { t, path -> t.start(composition, path) }) { e ->
                if (copy) attempt(false) else call.reject(e.message, "clip_failed", e)
            }
        }
        attempt(true)
    }

    /**
     * Several recordings, one after another, as one new mp4 in Movies/FIKSA.
     *
     * Recordings of one format (the same OBS settings, say) are copied as they are:
     * nothing is re-encoded, so it is quick and loses nothing. Any mismatch, or a copy
     * the muxer refuses, re-encodes everything at the largest picture among them, scaled
     * to fit, with the highest bitrates among them (or the floor in [encoders]).
     */
    @PluginMethod
    fun merge(call: PluginCall) {
        val arr = call.getArray("uris") ?: return call.reject("uris required")
        val uris = (0 until arr.length()).map { Uri.parse(arr.getString(it)) }
        if (uris.size < 2) return call.reject("two or more needed", "merge_few")
        val name = fileName(call.getString("name"), "FIKSA")

        io.execute {
            val probes = uris.map { probe(it) }
            val same = probes.distinctBy { it.format }.size == 1
            val big = probes.maxBy { it.width * it.height }
            val mime = encodable(probes[0].mime, big.width, big.height)
            val videoBitrate = uris.maxOf { bitrates(it).first }
            val audioBitrate = uris.maxOf { bitrates(it).second }
            val items = uris.map { EditedMediaItem.Builder(MediaItem.fromUri(it)).build() }

            fun attempt(copy: Boolean) {
                val composition = Composition.Builder(EditedMediaItemSequence.withAudioAndVideoFrom(items))
                    .apply {
                        if (copy) setTransmuxVideo(true).setTransmuxAudio(true)
                        else setEffects(Effects(emptyList(), listOf(Presentation.createForWidthAndHeight(big.width, big.height, Presentation.LAYOUT_SCALE_TO_FIT))))
                    }
                    .build()
                export(call, name, "mergeProgress", { if (!copy) it.setEncoderFactory(encoders(videoBitrate, audioBitrate)).apply { if (mime.isNotEmpty()) setVideoMimeType(mime) } },
                    { t, path -> t.start(composition, path) }) { e ->
                    if (copy) attempt(false) else call.reject(e.message, "merge_failed", e)
                }
            }
            attempt(same)
        }
    }

    /** The picture as shown (rotation applied) and everything a plain copy has to agree on. */
    private data class Probe(val width: Int, val height: Int, val mime: String, val format: String)

    private fun probe(uri: Uri): Probe {
        val r = MediaMetadataRetriever()
        val ex = MediaExtractor()
        try {
            r.setDataSource(context, uri)
            val w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            ex.setDataSource(context, uri, null)
            val formats = (0 until ex.trackCount).map { ex.getTrackFormat(it) }
            val mime = formats.map { it.getString(MediaFormat.KEY_MIME).orEmpty() }.firstOrNull { it.startsWith("video/") }.orEmpty()
            val tracks = formats.joinToString("|") { f ->
                val mime = f.getString(MediaFormat.KEY_MIME).orEmpty()
                fun int(key: String) = if (f.containsKey(key)) f.getInteger(key) else 0
                // The decoder setup (SPS/PPS for H.264): one copied stream can carry only one.
                fun csd(key: String) = f.getByteBuffer(key)?.duplicate()?.let { b -> ByteArray(b.remaining()).also { b.get(it) }.contentHashCode() } ?: 0
                val setup = "${csd("csd-0")}/${csd("csd-1")}"
                if (mime.startsWith("video/")) "$mime ${int(MediaFormat.KEY_WIDTH)}x${int(MediaFormat.KEY_HEIGHT)} $setup"
                else "$mime ${int(MediaFormat.KEY_SAMPLE_RATE)} ${int(MediaFormat.KEY_CHANNEL_COUNT)} $setup"
            }
            return if (rot % 180 != 0) Probe(h, w, mime, "$tracks r$rot") else Probe(w, h, mime, "$tracks r$rot")
        } catch (e: Exception) {
            return Probe(0, 0, "", "?${uri}")
        } finally {
            r.release()
            ex.release()
        }
    }

    /**
     * The codec to encode a w×h picture in: the source's own, unless no encoder here takes
     * that size (the emulator's HEVC encoder stops at 512 px), then H.264 at full size. Left
     * alone, Media3 would quietly shrink the picture to what the encoder takes.
     */
    private fun encodable(mime: String, w: Int, h: Int): String {
        fun fits(m: String) = EncoderUtil.getSupportedEncoders(m).any {
            EncoderUtil.isSizeSupported(it, m, w, h) || EncoderUtil.isSizeSupported(it, m, h, w)
        }
        return if (mime.isEmpty() || fits(mime) || !fits(MimeTypes.VIDEO_H264)) mime else MimeTypes.VIDEO_H264
    }

    /**
     * Encoders asked for the given bitrates (0: the encoder's own choice), the video one
     * never under 0.1 bit per pixel per frame (1080p30: 6.2 Mbit/s, Media3's own default).
     * A phone's hardware encoder needs more bits than whatever made the source: at a
     * Telegram video's own 217 kbit/s its re-encode came out blocky.
     */
    private fun encoders(videoBitrate: Int, audioBitrate: Int, floor: Boolean = true): Codec.EncoderFactory {
        fun at(video: Int) = DefaultEncoderFactory.Builder(context)
            .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().apply { if (video > 0) setBitrate(video) }.build())
            .setRequestedAudioEncoderSettings(AudioEncoderSettings.Builder().apply { if (audioBitrate > 0) setBitrate(audioBitrate) }.build())
            .build()
        val rated = at(videoBitrate)
        // A size limit (the editor's "fit Discord") is the bitrate it asked for, floor or not, and
        // constant where an encoder can: variable bitrate overshoots on busy game footage.
        if (!floor) return object : Codec.EncoderFactory by rated {
            override fun createForVideoEncoding(format: Format, id: LogSessionId?): Codec {
                val mime = format.sampleMimeType.orEmpty()
                val cbr = EncoderUtil.getSupportedEncoders(mime).any { EncoderUtil.isBitrateModeSupported(it, mime, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR) }
                if (!cbr) return rated.createForVideoEncoding(format, id)
                return DefaultEncoderFactory.Builder(context)
                    .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(videoBitrate)
                        .setBitrateMode(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR).build())
                    .build().createForVideoEncoding(format, id)
            }
        }
        return object : Codec.EncoderFactory by rated {
            override fun createForVideoEncoding(format: Format, id: LogSessionId?): Codec {
                val floor = (format.width * format.height * (if (format.frameRate > 0) format.frameRate else 30f) * 0.1f).toInt()
                return (if (videoBitrate in 1 until floor) at(floor) else rated).createForVideoEncoding(format, id)
            }
        }
    }

    /**
     * One Transformer export into the cache, then into Movies/FIKSA as `name`.mp4; progress
     * goes to JS as `event`. `fail` gets the error (the cache file is already gone).
     * The Transformer lives on the main thread: it may be touched only from the thread
     * that built it, and the progress tick runs there.
     */
    private fun export(
        call: PluginCall, name: String, event: String,
        setup: (Transformer.Builder) -> Unit, start: (Transformer, String) -> Unit,
        note: org.json.JSONObject? = null, again: ((Long) -> Boolean)? = null, fail: (ExportException) -> Unit,
    ) {
        main.post {
            val tmp = File(context.cacheDir, "export-${System.currentTimeMillis()}.mp4")
            lateinit var transformer: Transformer
            val progress = ProgressHolder()
            // `note` (the editor's): a foreground service holds the app while it runs, its
            // notification shows the progress, and cancelRender can stop it.
            val title = note?.optString("title")
            var shown = -1
            val tick = object : Runnable {
                override fun run() {
                    if (transformer.getProgress(progress) == Transformer.PROGRESS_STATE_AVAILABLE) {
                        notifyListeners(event, JSObject().put("progress", progress.progress))
                        if (title != null && progress.progress != shown) {
                            shown = progress.progress
                            ExportService.progress(context, title, shown)
                        }
                    }
                    main.postDelayed(this, 300)
                }
            }
            fun end() {
                main.removeCallbacks(tick)
                cancelExport = null
                if (title != null) ExportService.stop(context)
            }
            transformer = Transformer.Builder(context)
                .also(setup)
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, result: ExportResult) {
                        end()
                        // `again`: the caller took the file's size as a reason to export once more.
                        if (again?.invoke(tmp.length()) == true) { tmp.delete(); return }
                        io.execute {
                            try {
                                // ponytail: export to cache, then copy into MediaStore — needs the result's size free twice; write through a MediaStore fd if that bites.
                                val out = publish(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), "$name.mp4", "video/mp4", "Movies/FIKSA") { o ->
                                    tmp.inputStream().use { it.copyTo(o) }
                                }
                                call.resolve(JSObject()
                                    .put("uri", out.toString())
                                    .put("durationMs", result.durationMs)
                                    .put("size", result.fileSizeBytes)
                                    .put("optimization", result.optimizationResult)
                                    .put("video", result.videoConversionProcess)
                                    .put("audio", result.audioConversionProcess))
                                // MediaStore may have renamed it ("… (1).mp4") when the name was taken.
                                if (title != null) ExportService.finished(context, note.optString("done"), nameOf(out) ?: "$name.mp4")
                            } catch (e: Exception) {
                                if (title != null) ExportService.finished(context, note.optString("failed"), null)
                                call.reject(e.message, "export_failed", e)
                            } finally {
                                tmp.delete()
                            }
                        }
                    }

                    override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                        end()
                        tmp.delete()
                        fail(exception)
                    }
                })
                .build()
            if (title != null) ExportService.start(context, title)
            cancelExport = {
                transformer.cancel()
                end()
                tmp.delete()
                call.reject("cancelled", "cancelled")
            }
            start(transformer, tmp.absolutePath)
            main.post(tick)
        }
    }

    /** The export in flight: stops it, clears up and rejects its call. Main thread only. */
    private var cancelExport: (() -> Unit)? = null

    /** Video and audio bitrates of the source's own tracks, 0 where the file does not say. */
    private fun bitrates(uri: Uri): Pair<Int, Int> {
        val ex = MediaExtractor()
        return try {
            ex.setDataSource(context, uri, null)
            var video = 0
            var audio = 0
            for (i in 0 until ex.trackCount) {
                val f = ex.getTrackFormat(i)
                val mime = f.getString(MediaFormat.KEY_MIME) ?: continue
                val rate = if (f.containsKey(MediaFormat.KEY_BIT_RATE)) f.getInteger(MediaFormat.KEY_BIT_RATE) else 0
                if (mime.startsWith("video/") && video == 0) video = rate
                if (mime.startsWith("audio/") && audio == 0) audio = rate
            }
            if (video == 0) {
                // Container-level total when the track does not carry one: an upper bound, which errs towards quality.
                val r = MediaMetadataRetriever()
                try {
                    r.setDataSource(context, uri)
                    video = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toIntOrNull() ?: 0
                } finally {
                    r.release()
                }
            }
            video to audio
        } catch (e: Exception) {
            0 to 0
        } finally {
            ex.release()
        }
    }

    // ── The editor (mobile/src/editor) ───────────────────────────────────────

    /**
     * The editor's project, `spec` from editor/project.js → toSpec, as a new mp4 in
     * Movies/FIKSA (Render.kt builds it). `spec.copy`: only cuts, nothing to re-encode —
     * the streams are copied when that comes out exact (see canCopy), otherwise and on any
     * refusal it is encoded like everything else. Runs under a foreground service with
     * its progress in a notification; cancelRender stops it.
     */
    @PluginMethod
    fun render(call: PluginCall) {
        // Asked once per export at most: Android stops showing the dialog after two refusals,
        // and the export runs either way (the notification just stays out of the shade).
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "onNotifyPermission")
        } else startRender(call)
    }

    @PermissionCallback
    private fun onNotifyPermission(call: PluginCall) = startRender(call)

    private fun startRender(call: PluginCall) {
        val spec = call.getObject("spec") ?: return call.reject("spec required")
        val name = fileName(spec.optString("name"), "FIKSA")
        val note = spec.optJSONObject("notify")
        io.execute {
            try {
                val clips = spec.getJSONArray("clips")
                val uris = (0 until clips.length()).map { Render.uri(clips.getJSONObject(it).getString("uri")) }
                val first = probe(uris[0])
                val plan = Render.build(context, spec) { uri, image ->
                    if (image) Render.imageDim(context, uri) else probe(uri).let { Render.Dim(it.width, it.height) }
                }
                val asked = spec.optInt("bitrate", 0)
                val rates = uris.map { bitrates(it) }
                val videoBitrate = if (asked > 0) asked else rates.maxOf { it.first }
                val audioBitrate = if (asked > 0) 128_000 else rates.maxOf { it.second }
                val mime = if (spec.optBoolean("h264")) MimeTypes.VIDEO_H264 else encodable(first.mime, plan.width, plan.height)

                // A size limit the encoder overshot (rate control is loose, the emulator's ignores
                // it): again with the video bitrate cut by the overshoot, twice at most.
                val maxBytes = spec.optLong("maxBytes", 0)
                fun attempt(copy: Boolean, video: Int = videoBitrate, tries: Int = 0) {
                    val composition = if (copy) Render.plain(spec) else plan.composition
                    export(call, name, "renderProgress", {
                        if (copy) it.experimentalSetMp4EditListTrimEnabled(clips.length() == 1)
                        else it.setEncoderFactory(encoders(video, audioBitrate, floor = asked <= 0)).apply { if (mime.isNotEmpty()) setVideoMimeType(mime) }
                    }, { t, path -> t.start(composition, path) }, note, again = { size ->
                        val over = !copy && maxBytes > 0 && size > maxBytes && tries < 2
                        if (over) attempt(false, max(100_000, (video * 0.93 * maxBytes / size).toInt()), tries + 1)
                        over
                    }) { e ->
                        if (copy) attempt(false)
                        else {
                            if (note != null) ExportService.finished(context, note.optString("failed"), e.message)
                            call.reject(e.message, "render_failed", e)
                        }
                    }
                }
                attempt(spec.optBoolean("copy") && canCopy(spec, uris))
            } catch (e: Exception) {
                call.reject(e.message, "render_failed", e)
            }
        }
    }

    @PluginMethod
    fun cancelRender(call: PluginCall) {
        main.post {
            cancelExport?.invoke()
            call.resolve()
        }
    }

    /**
     * Whether copying the streams gives exactly the cut asked for. One clip: always (an edit
     * list starts it at the cut). Several: only of one format, each cut on a keyframe — a copy
     * starts every piece at the keyframe before its cut, which would replay a second or more.
     */
    private fun canCopy(spec: org.json.JSONObject, uris: List<Uri>): Boolean {
        val clips = spec.getJSONArray("clips")
        if ((0 until clips.length()).any { clips.getJSONObject(it).optString("kind") == "image" }) return false
        if (uris.size == 1) return true
        if (uris.map { probe(it).format }.distinct().size != 1) return false
        return (0 until clips.length()).all {
            val inUs = clips.getJSONObject(it).optLong("in") * 1000
            inUs == 0L || keyframeAt(uris[it], inUs)
        }
    }

    private fun keyframeAt(uri: Uri, us: Long): Boolean {
        val ex = MediaExtractor()
        return try {
            ex.setDataSource(context, uri, null)
            val track = (0 until ex.trackCount).first { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty().startsWith("video/") }
            ex.selectTrack(track)
            ex.seekTo(us, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            abs(ex.sampleTime - us) <= 20_000
        } catch (e: Exception) {
            false
        } finally {
            ex.release()
        }
    }

    /** The exact frame at `timeMs`, full size, as a JPEG of the app's own: a freeze frame's picture. */
    @PluginMethod
    fun frameAt(call: PluginCall) {
        val uri = Render.uri(call.getString("uri") ?: return call.reject("uri required"))
        val timeMs = call.num("timeMs") ?: 0L
        io.execute {
            val r = MediaMetadataRetriever()
            try {
                if (uri.scheme == "file") r.setDataSource(uri.path) else r.setDataSource(context, uri)
                val bmp = r.getFrameAtTime(timeMs * 1000, MediaMetadataRetriever.OPTION_CLOSEST)
                    ?: return@execute call.reject("no frame", "frame_failed")
                val file = File(context.filesDir, "editor/freeze-${System.currentTimeMillis()}.jpg")
                file.parentFile?.mkdirs()
                file.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 95, it) }
                call.resolve(JSObject().put("path", file.absolutePath).put("width", bmp.width).put("height", bmp.height))
            } catch (e: Exception) {
                call.reject(e.message, "frame_failed", e)
            } finally {
                r.release()
            }
        }
    }

    /**
     * Android's own file picker for `mime` (music: audio, a logo: an image). Access is kept
     * across restarts, so a draft still opens it tomorrow. Resolves { uri, name, durationMs },
     * or nothing when the picker was closed.
     */
    @PluginMethod
    fun pickFile(call: PluginCall) {
        pendingPick = call
        pickLauncher.launch(arrayOf(call.getString("mime") ?: "*/*"))
    }

    private fun describePicked(call: PluginCall, uri: Uri) {
        runCatching { resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        call.resolve(JSObject().put("uri", uri.toString()).put("name", nameOf(uri) ?: "").put("durationMs", durationOf(uri)))
    }

    private fun nameOf(uri: Uri): String? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    }.getOrNull()

    private fun durationOf(uri: Uri): Long {
        val r = MediaMetadataRetriever()
        return try {
            if (uri.scheme == "file") r.setDataSource(uri.path) else r.setDataSource(context, uri)
            r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        } catch (e: Exception) {
            0L
        } finally {
            r.release()
        }
    }

    private var recorder: MediaRecorder? = null
    private var recordFile: File? = null

    /** A voice-over from the microphone into the app's own files; recordStop ends it. */
    @PluginMethod
    fun recordStart(call: PluginCall) {
        if (getPermissionState("mic") != PermissionState.GRANTED) requestPermissionForAlias("mic", call, "onMicPermission")
        else startRecording(call)
    }

    @PermissionCallback
    private fun onMicPermission(call: PluginCall) {
        if (getPermissionState("mic") == PermissionState.GRANTED) startRecording(call) else call.reject("denied", "mic_denied")
    }

    private fun startRecording(call: PluginCall) {
        recorder?.let { runCatching { it.stop() }; it.release() }
        try {
            val file = File(context.filesDir, "editor/voice-${System.currentTimeMillis()}.m4a")
            file.parentFile?.mkdirs()
            val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioEncodingBitRate(128_000)
            r.setAudioSamplingRate(44_100)
            r.setOutputFile(file.absolutePath)
            r.prepare()
            r.start()
            recorder = r
            recordFile = file
            call.resolve()
        } catch (e: Exception) {
            recorder = null
            call.reject(e.message, "record_failed", e)
        }
    }

    /** Resolves { path, durationMs } of what was said; a take too short to keep is rejected. */
    @PluginMethod
    fun recordStop(call: PluginCall) {
        val r = recorder ?: return call.reject("not recording", "record_failed")
        recorder = null
        val ok = runCatching { r.stop() }.isSuccess
        r.release()
        val file = recordFile
        if (!ok || file == null) {
            file?.delete()
            return call.reject("too short", "record_failed")
        }
        call.resolve(JSObject().put("path", file.absolutePath).put("durationMs", durationOf(Uri.fromFile(file))))
    }

    /** Android's share sheet for a video in the gallery: Telegram, Discord, Drive… */
    @PluginMethod
    fun share(call: PluginCall) {
        val uri = Uri.parse(call.getString("uri") ?: return call.reject("uri required"))
        val send = Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        activity.startActivity(Intent.createChooser(send, null))
        call.resolve()
    }

    /** A light tick under the finger: the timeline snapping onto an edge. */
    @PluginMethod
    fun haptic(call: PluginCall) {
        activity.runOnUiThread {
            bridge.webView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            call.resolve()
        }
    }

    /** Freeze frames and voice-overs of a deleted draft. Only the editor's own folder. */
    @PluginMethod
    fun deleteFiles(call: PluginCall) {
        val paths = call.getArray("paths")?.toList<String>() ?: emptyList()
        val root = File(context.filesDir, "editor").canonicalPath + File.separator
        paths.map { File(it) }.filter { it.canonicalPath.startsWith(root) }.forEach { it.delete() }
        call.resolve()
    }

    // ── Deleting ─────────────────────────────────────────────────────────────

    /** Deletes recordings; Android asks the user to confirm once more in its own dialog. */
    @PluginMethod
    fun deleteVideos(call: PluginCall) {
        val ids = call.getArray("ids")?.toList<Any>()?.map { (it as Number).toLong() } ?: return call.reject("ids required")
        val uris = ids.map { ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, it) }
        if (Build.VERSION.SDK_INT >= 30) {
            pendingDelete = call
            pendingUris = uris
            deleteLauncher.launch(IntentSenderRequest.Builder(MediaStore.createDeleteRequest(resolver, uris).intentSender).build())
            return
        }
        // Android 10: files the app did not create need one confirmation each.
        // ponytail: asks for the first file only; several at once on Android 10 would need a loop over these.
        try {
            uris.forEach { resolver.delete(it, null, null) }
            call.resolve(JSObject().put("deleted", true))
        } catch (e: RecoverableSecurityException) {
            pendingDelete = call
            pendingUris = uris
            deleteLauncher.launch(IntentSenderRequest.Builder(e.userAction.actionIntent.intentSender).build())
        } catch (e: Exception) {
            call.reject(e.message, "delete_failed", e)
        }
    }

    // ── Google / Discord sign-in ─────────────────────────────────────────────
    // The desktop's flow (electron-auth.cjs → oauthSignIn), RFC 8252: the provider's
    // page in a Custom Tab, the redirect caught on a 127.0.0.1 port of our own.
    // JS side: mobile/src/bridge.js → oauth.

    @Volatile private var oauthSocket: ServerSocket? = null
    @Volatile private var oauthCall: PluginCall? = null

    /** A port on 127.0.0.1 for the redirect; the page asks the API for the provider's URL with it. */
    @PluginMethod
    fun oauthListen(call: PluginCall) {
        oauthFinish(JSObject().put("error", "cancelled"))   // one sign-in at a time
        try {
            // Loopback only: the redirect must not be reachable from the network.
            val socket = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
            oauthSocket = socket
            call.resolve(JSObject().put("port", socket.localPort))
        } catch (e: Exception) {
            call.reject(e.message, "oauth_failed", e)
        }
    }

    /**
     * Opens `url` in a Custom Tab and resolves with what the redirect brought back:
     * { code, state } or { error }. "cancelled" when the person came back without it.
     */
    @PluginMethod
    fun oauthOpen(call: PluginCall) {
        val socket = oauthSocket ?: return call.reject("not listening", "oauth_failed")
        val url = call.getString("url") ?: return call.reject("url required")
        oauthCall = call
        Thread {
            try {
                while (oauthCall != null) socket.accept().use { oauthAnswer(it) }
            } catch (_: Exception) {
                // Closed by oauthFinish: cancelled, or a newer sign-in took over.
            }
        }.start()
        activity.runOnUiThread {
            // A Custom Tab without the androidx.browser library: a VIEW intent carrying the
            // session extra (null is "no session") is what CustomTabsIntent sends. Without
            // the activity's NEW_TASK it opens in this task, over the app.
            val extras = Bundle().apply {
                putBinder("android.support.customtabs.extra.SESSION", null)
                putInt("android.support.customtabs.extra.TOOLBAR_COLOR", themeColor)
            }
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).putExtras(extras))
            } catch (e: Exception) {
                oauthFinish(JSObject().put("error", "no_browser"))
            }
        }
    }

    @PluginMethod
    fun oauthCancel(call: PluginCall) {
        oauthFinish(JSObject().put("error", "cancelled"))
        call.resolve()
    }

    /** One request on the port. Only /callback counts; anything else is answered and ignored. */
    private fun oauthAnswer(client: Socket) {
        client.soTimeout = 10_000
        val target = client.getInputStream().bufferedReader().readLine()?.split(" ")?.getOrNull(1) ?: "/"
        val uri = Uri.parse("http://127.0.0.1$target")
        if (uri.path != "/callback") return reply(client, "404 Not Found", null)
        val code = uri.getQueryParameter("code")
        val error = uri.getQueryParameter("error") ?: if (code == null) "no_code" else null
        // Delivered BEFORE the tab is sent back, so the app never resumes without it.
        oauthFinish(
            if (error != null) JSObject().put("error", error.take(100))
            else JSObject().put("code", code).put("state", uri.getQueryParameter("state") ?: "")
        )
        // Back to the app: the activity (singleTask) comes forward and the tab above it
        // closes. The code is already read, so the tab keeps nothing of it. A browser
        // that will not open apps shows fiksa.app/done instead.
        val pkg = context.packageName
        reply(client, "303 See Other",
            "intent://oauth#Intent;scheme=$pkg;package=$pkg;S.browser_fallback_url=https%3A%2F%2Ffiksa.app%2Fdone;end")
    }

    private fun reply(client: Socket, status: String, location: String?) {
        val head = "HTTP/1.1 $status\r\n" + (location?.let { "Location: $it\r\n" } ?: "") +
            "Content-Length: 0\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n"
        client.getOutputStream().apply { write(head.toByteArray()); flush() }
    }

    /** Ends the sign-in in flight, if any, with `result`; closes the port either way. */
    @Synchronized
    private fun oauthFinish(result: JSObject) {
        runCatching { oauthSocket?.close() }
        oauthSocket = null
        val call = oauthCall ?: return
        oauthCall = null
        call.resolve(result)
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private fun save(bmp: Bitmap, file: File) {
        file.parentFile?.mkdirs()
        val part = File(file.path + ".part")
        part.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 85, it) }
        part.renameTo(file)
    }

    /** A new MediaStore item, written while still pending so the gallery never shows half a file. */
    private fun publish(collection: Uri, displayName: String, mime: String, dir: String, write: (java.io.OutputStream) -> Unit): Uri {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, displayName)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, dir)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(collection, values) ?: throw IllegalStateException("MediaStore refused $displayName")
        try {
            resolver.openOutputStream(uri)!!.use(write)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        return uri
    }

    /** A JS number as a Long: PluginCall.getLong gives null when JSON parsed it as an Int. */
    private fun PluginCall.num(name: String): Long? = (data.opt(name) as? Number)?.toLong()

    /** Safe for a file name on any filesystem; the extension is added by the caller. */
    private fun fileName(raw: String?, fallback: String): String {
        val clean = raw.orEmpty().replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), " ").trim().take(120)
        return clean.ifEmpty { fallback }
    }
}
