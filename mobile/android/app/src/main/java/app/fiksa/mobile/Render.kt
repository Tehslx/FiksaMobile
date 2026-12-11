package app.fiksa.mobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.net.Uri
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.media3.common.util.Size
import androidx.media3.common.C
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.OverlaySettings
import androidx.media3.common.VideoCompositorSettings
import android.media.MediaExtractor
import android.media.MediaFormat
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.audio.SpeedProvider
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.Crop
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.GaussianBlur
import androidx.media3.effect.GaussianBlurWithFrameOverlaid
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.RgbMatrix
import androidx.media3.effect.ScaleAndRotateTransformation
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import java.nio.ByteBuffer
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The editor's project (mobile/src/editor/project.js → toSpec) as a Media3 Composition:
 * the clips one after another, each trimmed, sped up, recoloured, turned and fitted into
 * the output frame; music and voice as audio-only sequences beside them; videos over the
 * picture as video layers of their own; text, a logo, transitions and the camera push-in over
 * the whole. All times in the spec are milliseconds; the overlays' are on the output
 * timeline, after speed changes.
 */
@UnstableApi
internal object Render {
    /** A picture as shown (rotation applied). */
    data class Dim(val w: Int, val h: Int)

    class Plan(val composition: Composition, val width: Int, val height: Int)

    /** A file path the app wrote (a freeze frame, a voice-over) or a content:// URI. */
    fun uri(s: String): Uri = if (s.startsWith("/")) Uri.fromFile(File(s)) else Uri.parse(s)

    private fun even(x: Double) = max(2, (x / 2).roundToInt() * 2)

    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }

    /** The output frame: the spec's aspect and short side, or the first clip's own. */
    fun frame(spec: JSONObject, first: Dim): Size {
        val aspect = spec.optDouble("aspect", 0.0).takeIf { it > 0 } ?: (first.w.toDouble() / first.h)
        val short = spec.optInt("short", 0).takeIf { it > 0 } ?: min(first.w, first.h)
        return if (aspect >= 1) Size(even(short * aspect), even(short.toDouble())) else Size(even(short.toDouble()), even(short / aspect))
    }

    fun turned(d: Dim, rotate: Int) = if (rotate % 180 != 0) Dim(d.h, d.w) else d

    /**
     * The clips as they are, trimmed and nothing else: for a copy of the streams, which takes
     * no effect at all (Composition.transmuxVideo ignores them).
     */
    fun plain(spec: JSONObject): Composition {
        val items = spec.getJSONArray("clips").objects().map { EditedMediaItem.Builder(mediaItem(it)).build() }
        return Composition.Builder(EditedMediaItemSequence.withAudioAndVideoFrom(items))
            .setTransmuxVideo(true).setTransmuxAudio(true).build()
    }

    fun build(context: Context, spec: JSONObject, dim: (Uri, Boolean) -> Dim): Plan {
        val clips = spec.getJSONArray("clips").objects()
        require(clips.isNotEmpty()) { "no clips" }
        val dims = clips.map { turned(dim(uri(it.getString("uri")), it.optString("kind") == "image"), it.optInt("rotate")) }
        val out = frame(spec, dims[0])
        val fill = spec.optString("fill", "blur")
        val fps = spec.optDouble("fps", 0.0).toFloat()

        // A clip that starts past its file's start: its sound comes early by the file's priming.
        fun late(c: JSONObject) = if (c.optLong("in") > 0 && c.optString("kind") != "image") primingUs(context, uri(c.getString("uri"))) else 0L
        // Bars of a colour: one picture of them per shape of clip, the same for every clip of it.
        val bg = runCatching { Color.parseColor(spec.optString("bg", "#000000")) }.getOrDefault(Color.BLACK)
        val bars = HashMap<Float, Effect>()
        fun barsFor(a: Float): Effect? = if (fill != "black" || bg == Color.BLACK) null
            else bars.getOrPut(a) { OverlayEffect(listOf(BitmapOverlay.createStaticBitmapOverlay(barsBitmap(out, a, bg)))) }
        val items = clips.mapIndexed { i, c -> clipItem(c, dims[i], out, fill, fps, late(c), ::barsFor) }
        // Audio and video both: a freeze frame (an image) and a silent recording get silence.
        val sequences = mutableListOf(
            EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO, C.TRACK_TYPE_VIDEO)).addItems(items).build(),
        )

        // Music and voice-over: audio-only, from their place on the timeline.
        for (a in spec.optJSONArray("audio").objects()) {
            // A sound detached from a clip comes from a video file: its picture is dropped.
            val item = EditedMediaItem.Builder(mediaItem(a))
                .setRemoveVideo(true)
                .setEffects(Effects(skip(late(a)) + gain(a, (a.getLong("out") - a.getLong("in")) * 1000), emptyList()))
                .build()
            sequences += EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
                .apply { if (a.optLong("start") > 0) addGap(a.getLong("start") * 1000) }
                .addItem(item).build()
        }

        // Videos over the picture. DefaultVideoCompositor draws its first input on top, so the
        // top one (the spec's last) goes first; input i is sequence i.
        var compositor: VideoCompositorSettings? = null
        val pips = spec.optJSONArray("pips").objects().asReversed()
        if (pips.isNotEmpty()) {
            // The compositor's first sequence is drawn on top but also clocks the output: its frames
            // are the output's frames. So each runs the whole timeline, a see-through picture at the
            // main video's rate before and after its video (a gap would give black at 30 fps).
            // ponytail: inside the top video's window the output has that video's frame rate.
            val mainUs = clips.sumOf { c ->
                val len = (c.getLong("out") - c.getLong("in")) * 1000
                if (c.optString("kind") == "image") len else (len / c.optDouble("speed", 1.0)).toLong()
            }
            val rate = if (fps > 0) fps else clips.filter { it.optString("kind") != "image" }
                .maxOfOrNull { frameRate(context, uri(it.getString("uri"))) } ?: 30f
            class Window(val start: Long, val end: Long, val on: OverlaySettings)
            val windows = pips.mapIndexed { i, p ->
                val pd = dim(uri(p.getString("uri")), false)
                val pw = even(out.width * p.optDouble("size", 0.3))
                val ph = even(pw.toDouble() * pd.h / pd.w)
                val sound = p.optDouble("volume", 0.0) > 0
                val item = EditedMediaItem.Builder(mediaItem(p))
                    .setRemoveAudio(!sound)
                    .setEffects(Effects(if (sound) skip(late(p)) + gain(p, (p.getLong("out") - p.getLong("in")) * 1000) else emptyList(),
                        listOf(Presentation.createForWidthAndHeight(pw, ph, Presentation.LAYOUT_SCALE_TO_FIT))))
                    .build()
                val startUs = p.optLong("start") * 1000
                val endUs = startUs + (p.getLong("out") - p.getLong("in")) * 1000
                sequences.add(i, EditedMediaItemSequence.Builder(if (sound) setOf(C.TRACK_TYPE_AUDIO, C.TRACK_TYPE_VIDEO) else setOf(C.TRACK_TYPE_VIDEO))
                    .apply { if (startUs > 0) addItem(clear(context, startUs, rate)) }
                    .addItem(item)
                    .apply { if (mainUs - endUs > 1000) addItem(clear(context, mainUs - endUs, rate)) }
                    .build())
                val x = p.optDouble("x", 0.8).toFloat()
                val y = p.optDouble("y", 0.2).toFloat()
                Window(startUs, endUs, StaticOverlaySettings.Builder().setBackgroundFrameAnchor(2 * x - 1, 1 - 2 * y)
                    .setAlphaScale(p.optDouble("opacity", 1.0).toFloat()).build())
            }
            val off = StaticOverlaySettings.Builder().setAlphaScale(0f).build()
            val plain = StaticOverlaySettings.Builder().build()
            compositor = object : VideoCompositorSettings {
                override fun getOutputSize(inputSizes: List<Size>) = out
                override fun getOverlaySettings(inputId: Int, presentationTimeUs: Long): OverlaySettings {
                    val w = windows.getOrNull(inputId) ?: return plain
                    return if (presentationTimeUs in w.start until w.end) w.on else off
                }
            }
        }

        // Over the whole picture, on the output timeline.
        val over = mutableListOf<Effect>()
        val dips = spec.optJSONArray("transitions").objects().map { Dip(it.getLong("at") * 1000, it.getLong("dur") * 500, it.optString("color") == "white") }
        if (dips.isNotEmpty()) over += Dips(dips)
        val zooms = spec.optJSONArray("zooms").objects().map {
            Zoom(it.getLong("start") * 1000, it.getLong("end") * 1000, it.getDouble("from").toFloat(), it.getDouble("to").toFloat())
        }
        if (zooms.isNotEmpty()) over += Zooms(zooms)
        val overlays = mutableListOf<TextureOverlay>()
        for (t in spec.optJSONArray("texts").objects()) {
            val keys = t.optJSONArray("keys").objects().map {
                it.getLong("t") * 1000 to Pose(it.getDouble("x").toFloat(), it.getDouble("y").toFloat(), it.getDouble("scale").toFloat(),
                    it.optDouble("rot", 0.0).toFloat(), it.optDouble("opacity", 1.0).toFloat())
            }
            val base = Pose(t.optDouble("x", .5).toFloat(), t.optDouble("y", .8).toFloat(), 1f,
                t.optDouble("rot", 0.0).toFloat(), t.optDouble("opacity", 1.0).toFloat())
            overlays += Timed(layerBitmap(context, t, out), base, t.getLong("start") * 1000, t.getLong("end") * 1000, t.optString("anim", "none"), keys)
        }
        spec.optJSONObject("logo")?.let { l ->
            val bmp = image(context, uri(l.getString("uri")), (out.width * l.optDouble("size", .18)).roundToInt())
            overlays += Timed(bmp, Pose(l.optDouble("x", .85).toFloat(), l.optDouble("y", .1).toFloat(), 1f, 0f, l.optDouble("opacity", .9).toFloat()),
                0, Long.MAX_VALUE, "none")
        }
        if (overlays.isNotEmpty()) over += OverlayEffect(overlays)

        val composition = Composition.Builder(sequences)
            .setEffects(Effects(emptyList(), over))
            .apply { compositor?.let { setVideoCompositorSettings(it) } }
            .build()
        return Plan(composition, out.width, out.height)
    }

    /** A transparent still lasting `us` at `fps`: the PiP sequence's filler. */
    private fun clear(context: Context, us: Long, fps: Float): EditedMediaItem {
        val f = File(context.cacheDir, "clear.png")
        if (!f.exists()) f.outputStream().use { Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        val item = MediaItem.Builder().setUri(Uri.fromFile(f)).setImageDurationMs(max(1, us / 1000)).build()
        return EditedMediaItem.Builder(item).setFrameRate(fps.roundToInt().coerceIn(1, 60)).build()
    }

    /** The video track's frame rate, 30 when the file doesn't say; at most 60. */
    private fun frameRate(context: Context, uri: Uri): Float {
        val ex = android.media.MediaExtractor()
        return try {
            ex.setDataSource(context, uri, null)
            val f = (0 until ex.trackCount).map { ex.getTrackFormat(it) }
                .first { it.getString(android.media.MediaFormat.KEY_MIME).orEmpty().startsWith("video/") }
            val key = android.media.MediaFormat.KEY_FRAME_RATE
            val r = if (!f.containsKey(key)) 30f
                else runCatching { f.getInteger(key).toFloat() }.getOrElse { f.getFloat(key) }
            r.coerceIn(1f, 60f)
        } catch (e: Exception) {
            30f
        } finally {
            ex.release()
        }
    }

    private fun mediaItem(c: JSONObject): MediaItem {
        val b = MediaItem.Builder().setUri(uri(c.getString("uri")))
        return if (c.optString("kind") == "image") b.setImageDurationMs(c.getLong("out") - c.getLong("in")).build()
        else b.setClippingConfiguration(
            MediaItem.ClippingConfiguration.Builder().setStartPositionMs(c.getLong("in")).setEndPositionMs(c.getLong("out")).build()
        ).build()
    }

    private fun clipItem(c: JSONObject, d: Dim, out: Size, fill: String, fps: Float, lateUs: Long, bars: (Float) -> Effect?): EditedMediaItem {
        val image = c.optString("kind") == "image"
        val video = mutableListOf<Effect>()
        if (fps > 0 && !image) video += FrameDropEffect.createDefaultFrameDropEffect(fps)
        val rotate = c.optInt("rotate")
        val flip = c.optBoolean("flip")
        // Clockwise in the spec, as CSS turns the preview; Media3 turns counterclockwise.
        if (rotate != 0 || flip) {
            video += ScaleAndRotateTransformation.Builder().setScale(if (flip) -1f else 1f, 1f).setRotationDegrees(-rotate.toFloat()).build()
        }
        c.optJSONArray("matrix")?.let { a ->
            val m = FloatArray(16) { a.getDouble(it).toFloat() }
            video += RgbMatrix { _, _ -> m }
        }
        // Blur over the clip, as the preview's CSS blur: a share of the frame's longer side.
        val blur = c.optDouble("blur", 0.0).toFloat()
        if (blur > 0) video += GaussianBlur(max(1f, blur * max(d.w, d.h) / 40f))
        val a = d.w.toFloat() / d.h
        val t = out.width.toFloat() / out.height
        when {
            abs(a - t) < 0.01f -> video += Presentation.createForWidthAndHeight(out.width, out.height, Presentation.LAYOUT_SCALE_TO_FIT)
            fill == "black" -> {
                video += Presentation.createForWidthAndHeight(out.width, out.height, Presentation.LAYOUT_SCALE_TO_FIT)
                bars(a)?.let { video += it }
            }
            fill == "crop" -> {
                // The window the size of the output's shape, slid along the longer side by `pan`.
                val pan = c.optDouble("pan", .5).toFloat()
                video += if (a > t) {
                    val f = t / a
                    val l = -1 + 2 * pan * (1 - f)
                    Crop(l, l + 2 * f, -1f, 1f)
                } else {
                    val f = a / t
                    val top = 1 - 2 * pan * (1 - f)
                    Crop(-1f, 1f, top - 2 * f, top)
                }
                video += Presentation.createForWidthAndHeight(out.width, out.height, Presentation.LAYOUT_SCALE_TO_FIT)
            }
            else -> {
                // Blurred fill: the effect grows the frame to the output's shape (its size over the
                // sharp scale), stretches a blurred copy over it and lays the sharp one on top.
                val sx = if (a > t) 1f else a / t
                val sy = if (a > t) t / a else 1f
                video += GaussianBlurWithFrameOverlaid(max(d.w, d.h) / 60f, sx, sy)
                video += Presentation.createForWidthAndHeight(out.width, out.height, Presentation.LAYOUT_SCALE_TO_FIT)
            }
        }
        val b = EditedMediaItem.Builder(mediaItem(c))
        if (image) return b.setFrameRate(30).setEffects(Effects(emptyList(), video)).build()
        val speed = c.optDouble("speed", 1.0).toFloat()
        if (speed != 1f) b.setSpeed(object : SpeedProvider {
            override fun getSpeed(timeUs: Long) = speed
            override fun getNextSpeedChangeTimeUs(timeUs: Long) = C.TIME_UNSET
        })
        val durUs = ((c.getLong("out") - c.getLong("in")) * 1000 / speed).toLong()
        // Speed is applied before the item's effects: the early part is shorter by as much.
        return b.setEffects(Effects(skip((lateUs / speed).toLong()) + gain(c, durUs), video)).build()
    }

    /** The output frame in `color` with a hole the shape `a` fills when fitted: its bars, to lay over it. */
    private fun barsBitmap(out: Size, a: Float, color: Int): Bitmap {
        val b = Bitmap.createBitmap(out.width, out.height, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        c.drawColor(color)
        val wide = a > out.width.toFloat() / out.height
        val w = if (wide) out.width.toFloat() else out.height * a
        val h = if (wide) out.width / a else out.height.toFloat()
        // A pixel into the picture: no dark seam where Presentation rounds its edge.
        val clear = Paint().apply { xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR) }
        c.drawRect((out.width - w) / 2 + 1, (out.height - h) / 2 + 1, (out.width + w) / 2 - 1, (out.height + h) / 2 - 1, clear)
        return b
    }

    private fun skip(us: Long): List<AudioProcessor> = if (us > 0) listOf(Skip(us)) else emptyList()

    private val priming = HashMap<String, Long>()

    /**
     * The codec priming an audio track hides (an MP4 edit list, an MP3 header), in µs, as
     * Media3 reads it. Media3 trims it only from an item that starts at the file's start: one
     * clipped later starts that much early (161 ms in a messenger's video), out of step with
     * its picture. Media3 (BoxParser) takes an MP4 edit as priming only within four frames.
     */
    private fun primingUs(context: Context, uri: Uri): Long = priming.getOrPut(uri.toString()) {
        val ex = MediaExtractor()
        val us = try {
            ex.setDataSource(context, uri, null)
            val i = (0 until ex.trackCount).firstOrNull { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true }
            val f = i?.let { ex.getTrackFormat(it) }
            if (f == null || !f.containsKey("encoder-delay")) 0L
            else {
                val us = f.getInteger("encoder-delay") * 1_000_000L / f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                ex.selectTrack(i)
                val t0 = ex.sampleTime
                ex.advance()
                val frameUs = ex.sampleTime - t0
                if (frameUs > 0 && us >= 4 * frameUs) 0L else us
            }
        } catch (e: Exception) {
            0L
        } finally {
            ex.release()
        }
        android.util.Log.i("FiksaRender", "priming $uri: $us us")
        us
    }

    /** Drops an item's first `us` of sound and ends it with as much silence: the same length, in step. */
    class Skip(private val us: Long) : BaseAudioProcessor() {
        private var skip = 0
        private var pad = 0

        override fun onConfigure(f: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
            if (f.encoding != C.ENCODING_PCM_16BIT && f.encoding != C.ENCODING_PCM_FLOAT) throw AudioProcessor.UnhandledAudioFormatException(f)
            return f
        }

        override fun onFlush() {
            skip = (us * inputAudioFormat.sampleRate / 1_000_000).toInt() * inputAudioFormat.bytesPerFrame
            pad = skip
        }

        override fun queueInput(input: ByteBuffer) {
            if (skip > 0) {
                val n = min(skip, input.remaining())
                input.position(input.position() + n)
                skip -= n
            }
            if (input.hasRemaining()) replaceOutputBuffer(input.remaining()).put(input).flip()
        }

        override fun onQueueEndOfStream() {
            if (pad <= 0) return
            val b = replaceOutputBuffer(pad)
            repeat(pad) { b.put(0) }
            b.flip()
            pad = 0
        }
    }

    /** Volume and fades as one gain processor, or none when the sound is left as it is. */
    private fun gain(c: JSONObject, durUs: Long): List<AudioProcessor> {
        val volume = c.optDouble("volume", 1.0).toFloat().coerceIn(0f, 1f)
        val inUs = c.optLong("fadeIn") * 1000
        val outUs = c.optLong("fadeOut") * 1000
        if (volume == 1f && inUs <= 0 && outUs <= 0) return emptyList()
        return listOf(GainProcessor(Envelope(volume, inUs, outUs, durUs)))
    }

    /** Gain over an item's own output samples (after its speed change): volume, a ramp in and a ramp out. */
    class Envelope(private val volume: Float, private val inUs: Long, private val outUs: Long, private val durUs: Long) : GainProcessor.GainProvider {
        override fun getGainFactorAtSamplePosition(samplePosition: Long, sampleRate: Int): Float {
            val us = samplePosition * 1_000_000 / sampleRate
            var g = volume
            if (inUs > 0 && us < inUs) g *= us.toFloat() / inUs
            if (outUs > 0 && us >= durUs - outUs) g *= max(0f, (durUs - us).toFloat() / outUs)
            return g.coerceIn(0f, 1f)
        }

        override fun isUnityUntil(samplePosition: Long, sampleRate: Int): Long {
            if (getGainFactorAtSamplePosition(samplePosition, sampleRate) != 1f) return C.TIME_UNSET
            if (outUs <= 0) return C.TIME_END_OF_SOURCE
            // Past the position itself, or GainProcessor would loop over an empty range.
            return max(samplePosition + 1, (durUs - outUs) * sampleRate / 1_000_000)
        }
    }

    // ── Over the whole picture ────────────────────────────────────────────────

    class Dip(val at: Long, val half: Long, val white: Boolean)

    /** Transitions: the picture dips to black (or flashes white) around a cut. */
    class Dips(private val dips: List<Dip>) : RgbMatrix {
        override fun getMatrix(presentationTimeUs: Long, useHdr: Boolean): FloatArray {
            var k = 0f
            var white = false
            for (d in dips) {
                val off = abs(presentationTimeUs - d.at)
                if (off < d.half) { k = 1 - off.toFloat() / d.half; white = d.white }
            }
            val s = 1 - k
            val o = if (white) k else 0f
            return floatArrayOf(s, 0f, 0f, 0f, 0f, s, 0f, 0f, 0f, 0f, s, 0f, o, o, o, 1f)
        }
    }

    class Zoom(val start: Long, val end: Long, val from: Float, val to: Float)

    /** The camera push-in (or pull-out) over a clip: the whole frame scaled about its centre. */
    class Zooms(private val zooms: List<Zoom>) : MatrixTransformation {
        override fun getMatrix(presentationTimeUs: Long): Matrix {
            val m = Matrix()
            zooms.firstOrNull { presentationTimeUs >= it.start && presentationTimeUs < it.end }?.let {
                val p = (presentationTimeUs - it.start).toFloat() / (it.end - it.start)
                val s = it.from + (it.to - it.from) * p
                m.setScale(s, s)
            }
            return m
        }
    }

    /**
     * A ready bitmap shown between `start` and `end`, centred on (x, y) — 0–1 from the
     * top left, as the preview places it. Animations play over the first and last 0.3 s.
     */
    /** Where a layer is: its centre (0..1 of the frame), scale, clockwise turn and opacity. */
    data class Pose(val x: Float, val y: Float, val scale: Float, val rot: Float, val alpha: Float)

    /**
     * A layer shown from start to end (µs on the output), still or moving between keyframes
     * (µs from its start; straight lines, held past the ends), faded, slid or popped in and out.
     */
    class Timed(
        private val bmp: Bitmap, private val base: Pose, private val start: Long, private val end: Long,
        private val anim: String, private val keys: List<Pair<Long, Pose>> = emptyList(),
    ) : BitmapOverlay() {
        private val hidden = StaticOverlaySettings.Builder().setAlphaScale(0f).build()
        private val still = if (anim == "none" && keys.isEmpty()) settings(base, 1f, 0f, 1f) else null

        override fun getBitmap(presentationTimeUs: Long) = bmp

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            if (presentationTimeUs < start || presentationTimeUs >= end) return hidden
            still?.let { return it }
            val p = pose(presentationTimeUs - start)
            val k = min(1f, min(presentationTimeUs - start, end - presentationTimeUs).toFloat() / 300_000f)
            return when (anim) {
                "fade" -> settings(p, k, 0f, 1f)
                "slide" -> settings(p, k, (1 - k) * 0.12f, 1f)
                "pop" -> settings(p, min(1f, k * 2), 0f, 0.6f + 0.4f * k)
                else -> settings(p, 1f, 0f, 1f)
            }
        }

        // Clockwise in the spec, as CSS turns the preview; Media3 turns counterclockwise.
        private fun settings(p: Pose, fade: Float, drop: Float, grow: Float) = StaticOverlaySettings.Builder()
            .setBackgroundFrameAnchor(2 * p.x - 1, 1 - 2 * p.y - drop)
            .setAlphaScale(p.alpha * fade).setRotationDegrees(-p.rot)
            .setScale(p.scale * grow, p.scale * grow).build()

        private fun pose(t: Long): Pose {
            if (keys.isEmpty()) return base
            val j = keys.indexOfFirst { it.first > t }
            if (j == 0) return keys[0].second
            if (j < 0) return keys.last().second
            val (ta, a) = keys[j - 1]
            val (tb, b) = keys[j]
            val f = (t - ta).toFloat() / max(1L, tb - ta)
            fun mix(u: Float, v: Float) = u + (v - u) * f
            return Pose(mix(a.x, b.x), mix(a.y, b.y), mix(a.scale, b.scale), mix(a.rot, b.rot), mix(a.alpha, b.alpha))
        }
    }

    /**
     * A text layer drawn the way the preview draws it (mobile.css .ed-text): bold, centred,
     * `size` of the frame's height, wrapped at 90 % of its width; a dark box or a black
     * outline when the style asks for one.
     */
    private fun layerBitmap(context: Context, t: JSONObject, out: Size): Bitmap = when (t.optString("kind", "text")) {
        "image" -> image(context, uri(t.getString("uri")), (out.width * t.optDouble("size", .3)).roundToInt())
        "shape" -> shapeBitmap(t, out)
        // A sticker is one emoji drawn as text, with no outline or box.
        "sticker" -> textBitmap(JSONObject(t.toString()).put("style", "plain"), out)
        else -> textBitmap(t, out)
    }

    /** Outlined ellipse, rectangle or arrow, `size` of the frame's width (mobile.css .ed-shape, Preview.jsx). */
    private fun shapeBitmap(t: JSONObject, out: Size): Bitmap {
        val shape = t.optString("shape", "ellipse")
        val aspect = when (shape) { "rect" -> 1.6f; "arrow" -> 2.6f; else -> 1.4f }
        val w = max(8, (out.width * t.optDouble("size", .35)).roundToInt())
        val h = max(4, (w / aspect).roundToInt())
        val sw = max(3f, w * 0.04f)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = runCatching { Color.parseColor(t.optString("color", "#ff4d4d")) }.getOrDefault(Color.RED)
            style = Paint.Style.STROKE; strokeWidth = sw; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        }
        val r = RectF(sw / 2, sw / 2, w - sw / 2, h - sw / 2)
        when (shape) {
            "rect" -> canvas.drawRoundRect(r, sw, sw, paint)
            "arrow" -> {
                val y = h / 2f
                canvas.drawLine(r.left, y, r.right, y, paint)
                canvas.drawLine(r.right, y, r.right - h * 0.42f, r.top + sw / 2, paint)
                canvas.drawLine(r.right, y, r.right - h * 0.42f, r.bottom - sw / 2, paint)
            }
            else -> canvas.drawOval(r, paint)
        }
        return bmp
    }

    private fun textBitmap(t: JSONObject, out: Size): Bitmap {
        val text = t.optString("text").ifEmpty { " " }
        val px = (t.optDouble("size", .06) * out.height).toFloat()
        val color = runCatching { Color.parseColor(t.optString("color", "#ffffff")) }.getOrDefault(Color.WHITE)
        val style = t.optString("style", "plain")
        val face = Typeface.create(t.optString("font", "sans-serif"), Typeface.BOLD)
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = px; this.color = color; typeface = face
            if (style == "shadow") setShadowLayer(px * 0.18f, 0f, px * 0.06f, Color.argb(204, 0, 0, 0))
        }
        val align = when (t.optString("align", "center")) {
            "left" -> Layout.Alignment.ALIGN_NORMAL
            "right" -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_CENTER
        }
        fun layout(width: Int, p: TextPaint) =
            StaticLayout.Builder.obtain(text, 0, text.length, p, width).setAlignment(align).build()
        val wide = layout((out.width * 0.9f).toInt(), paint)
        val w = (0 until wide.lineCount).maxOf { wide.getLineWidth(it) }.toInt() + 1
        val fill = layout(w, paint)
        val pad = (px * 0.35f).roundToInt()
        val bmp = Bitmap.createBitmap(w + 2 * pad, fill.height + 2 * pad, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        if (style == "box") {
            val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = Color.argb(166, 0, 0, 0) }
            canvas.drawRoundRect(RectF(0f, 0f, bmp.width.toFloat(), bmp.height.toFloat()), px * 0.25f, px * 0.25f, bg)
        }
        canvas.translate(pad.toFloat(), pad.toFloat())
        if (style == "outline") {
            val stroke = TextPaint(paint).apply { this.style = Paint.Style.STROKE; strokeWidth = px * 0.16f; strokeJoin = Paint.Join.ROUND; this.color = Color.BLACK }
            layout(w, stroke).draw(canvas)
        }
        fill.draw(canvas)
        return bmp
    }

    /** An image from the gallery or a file, `width` px wide. */
    private fun image(context: Context, uri: Uri, width: Int): Bitmap {
        val src = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, info, _ ->
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val w = max(1, width)
            d.setTargetSize(w, max(1, info.size.height * w / info.size.width))
        }
        return src
    }

    /** Width and height of an image file as shown, without decoding it: a camera photo turned by its EXIF, as Media3 turns it. */
    fun imageDim(context: Context, uri: Uri): Dim {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, o) }
        val d = Dim(max(1, o.outWidth), max(1, o.outHeight))
        val turned = runCatching {
            context.contentResolver.openInputStream(uri)?.use {
                // 5–8: transposed, 90°, transverse, 270° — width and height swap.
                android.media.ExifInterface(it).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, 1) in 5..8
            }
        }.getOrNull() == true
        return if (turned) Dim(d.h, d.w) else d
    }
}
