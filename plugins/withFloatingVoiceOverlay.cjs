const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
  withStringsXml,
} = require('expo/config-plugins');

const PACKAGE_NAME = 'app.muki.assistant';

/**
 * Pure-Android 16 kHz 16-bit mono PCM WAV recorder.
 * Produces WAV files directly compatible with both on-device whisper.rn
 * and Android's on-device SpeechRecognizer file transcription.
 */
const WAV_RECORDER_KT = `package ${PACKAGE_NAME}

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.min
import kotlin.math.sqrt

data class WavRecordingResult(
    val id: String,
    val uri: String,
    val durationMs: Long,
    val sizeBytes: Long,
    val waveformSamples: List<Double>,
    val createdAtMs: Long,
)

data class WavStopOutcome(
    val result: WavRecordingResult?,
    val discardReason: String?,
)

class MukiWavRecorder(private val context: Context) {

    companion object {
        private const val SAMPLE_RATE = 16000
        private const val CHANNELS = 1
        private const val BITS_PER_SAMPLE = 16
        private const val MAX_WAVEFORM_SAMPLES = 64
        // Accidental-tap & silence guard thresholds
        private const val MIN_VALID_DURATION_MS = 1300L
        private const val MIN_SPEECH_RMS = 0.014
        private const val PEAK_SPEECH_RMS_BYPASS = 0.022
        private const val MIN_INTERIOR_SPEECH_FRAMES = 2
        private const val LEADING_TAP_FRAMES_TO_SKIP = 2
        private const val TRAILING_TAP_FRAMES_TO_SKIP = 1
    }

    @Volatile
    private var isRecordingFlag = false

    private var audioRecord: AudioRecord? = null
    private var recordingThread: Thread? = null
    private var outputFile: File? = null
    private var captureId: String = ""
    private var startTimeMs: Long = 0L
    private var totalPcmBytes: Long = 0L
    private val waveformLock = Any()
    private val rawLevels = ArrayList<Double>(256)
    private val rawRmsFrames = ArrayList<Double>(256)

    val isRecording: Boolean
        get() = isRecordingFlag

    fun getElapsedMs(): Long {
        return if (isRecordingFlag && startTimeMs > 0L) {
            (System.currentTimeMillis() - startTimeMs).coerceAtLeast(0L)
        } else {
            0L
        }
    }

    @SuppressLint("MissingPermission")
    fun start(onLevel: ((Float) -> Unit)? = null): Boolean {
        if (isRecordingFlag) return true

        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) return false

        val bufferSize = maxOf(minBuf * 2, 4096)
        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufferSize
            )
        } catch (_: Throwable) {
            return false
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            return false
        }

        val audioDir = File(context.filesDir, "muki_audio")
        if (!audioDir.exists()) {
            audioDir.mkdirs()
        }

        val ts = System.currentTimeMillis()
        val id = "ovl_$ts"
        val file = File(audioDir, "overlay_$ts.wav")

        try {
            FileOutputStream(file).use { fos ->
                fos.write(ByteArray(44))
            }
        } catch (_: Throwable) {
            recorder.release()
            return false
        }

        synchronized(waveformLock) {
            rawLevels.clear()
            rawRmsFrames.clear()
        }
        captureId = id
        outputFile = file
        startTimeMs = ts
        totalPcmBytes = 0L
        audioRecord = recorder
        isRecordingFlag = true

        try {
            recorder.startRecording()
        } catch (_: Throwable) {
            isRecordingFlag = false
            recorder.release()
            audioRecord = null
            file.delete()
            return false
        }

        recordingThread = Thread({
            val shortBuf = ShortArray(bufferSize / 2)
            val byteBuf = ByteArray(shortBuf.size * 2)
            var lastLevelReportMs = 0L

            try {
                FileOutputStream(file, true).use { fos ->
                    while (isRecordingFlag) {
                        val read = recorder.read(shortBuf, 0, shortBuf.size)
                        if (read > 0) {
                            var sumSq = 0.0
                            for (i in 0 until read) {
                                val s = shortBuf[i].toInt()
                                sumSq += (s * s).toDouble()
                                byteBuf[i * 2] = (s and 0xFF).toByte()
                                byteBuf[i * 2 + 1] = ((s shr 8) and 0xFF).toByte()
                            }
                            fos.write(byteBuf, 0, read * 2)
                            totalPcmBytes += (read * 2).toLong()

                            val now = System.currentTimeMillis()
                            if (now - lastLevelReportMs >= 100L) {
                                lastLevelReportMs = now
                                val rms = sqrt(sumSq / read.toDouble()) / 32768.0
                                // Map speech RMS (~0.008..0.25) smoothly into 0.14..0.96
                                val norm = (0.14 + min(1.0, rms * 4.5) * 0.82).toFloat()
                                synchronized(waveformLock) {
                                    rawLevels.add(norm.toDouble())
                                    rawRmsFrames.add(rms)
                                }
                                onLevel?.invoke(norm)
                            }
                        } else if (read < 0) {
                            break
                        }
                    }
                    fos.flush()
                }
            } catch (_: Throwable) {
                // Stop gracefully; header will still be patched for captured bytes
            }
        }, "MukiWavRecorderThread").apply {
            priority = Thread.NORM_PRIORITY + 1
            start()
        }

        return true
    }

    fun stop(discard: Boolean = false): WavRecordingResult? =
        stopWithOutcome(discard).result

    fun stopWithOutcome(discard: Boolean = false): WavStopOutcome {
        if (!isRecordingFlag && audioRecord == null) return WavStopOutcome(null, null)
        isRecordingFlag = false

        val recorder = audioRecord
        audioRecord = null
        try {
            recorder?.stop()
        } catch (_: Throwable) {
            // ignore
        }

        try {
            recordingThread?.join(1500L)
        } catch (_: InterruptedException) {
            // ignore
        }
        recordingThread = null

        try {
            recorder?.release()
        } catch (_: Throwable) {
            // ignore
        }

        val file = outputFile
        outputFile = null
        if (file == null || !file.exists()) return WavStopOutcome(null, null)

        val pcmBytes = totalPcmBytes
        val bytesPerSec = (SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8)).toLong()
        val rawDurationMs = if (bytesPerSec > 0L) (pcmBytes * 1000L) / bytesPerSec else 0L

        if (discard) {
            file.delete()
            return WavStopOutcome(null, "Cancelled")
        }

        // Guard 1: Discard accidental quick tap-start -> immediate stop (< 1.3s)
        if (rawDurationMs < MIN_VALID_DURATION_MS) {
            file.delete()
            return WavStopOutcome(null, "Too short")
        }

        // Guard 2: Tap-thump-filtered acoustic energy check (ignore initial 200ms & final 100ms
        // where finger taps on screen glass create artificial RMS spikes)
        val rmsSnapshot = synchronized(waveformLock) { ArrayList(rawRmsFrames) }
        if (rmsSnapshot.isNotEmpty()) {
            val startIdx = min(LEADING_TAP_FRAMES_TO_SKIP, rmsSnapshot.size)
            val endIdx = maxOf(startIdx, rmsSnapshot.size - TRAILING_TAP_FRAMES_TO_SKIP)
            val interior = rmsSnapshot.subList(startIdx, endIdx)
            if (interior.isNotEmpty()) {
                var speechFrames = 0
                var peakInteriorRms = 0.0
                for (rms in interior) {
                    if (rms >= MIN_SPEECH_RMS) speechFrames++
                    if (rms > peakInteriorRms) peakInteriorRms = rms
                }
                if (speechFrames < MIN_INTERIOR_SPEECH_FRAMES && peakInteriorRms < PEAK_SPEECH_RMS_BYPASS) {
                    file.delete()
                    return WavStopOutcome(null, "No speech")
                }
            }
        }

        try {
            writeWavHeader(file, pcmBytes)
        } catch (_: Throwable) {
            file.delete()
            return WavStopOutcome(null, "Error")
        }

        val durationMs = rawDurationMs.coerceAtLeast(1000L)
        val levelsSnapshot = synchronized(waveformLock) { downsampleLevels(rawLevels) }

        return WavStopOutcome(
            result = WavRecordingResult(
                id = captureId,
                uri = Uri.fromFile(file).toString(),
                durationMs = durationMs,
                sizeBytes = file.length(),
                waveformSamples = levelsSnapshot,
                createdAtMs = startTimeMs,
            ),
            discardReason = null,
        )
    }

    private fun downsampleLevels(source: List<Double>): List<Double> {
        if (source.isEmpty()) {
            return listOf(0.24, 0.42, 0.58, 0.48, 0.32, 0.46, 0.62, 0.36)
        }
        if (source.size <= MAX_WAVEFORM_SAMPLES) {
            return source.map { Math.round(it * 100.0) / 100.0 }
        }
        val out = ArrayList<Double>(MAX_WAVEFORM_SAMPLES)
        val step = source.size.toDouble() / MAX_WAVEFORM_SAMPLES.toDouble()
        for (i in 0 until MAX_WAVEFORM_SAMPLES) {
            val idx = (i * step).toInt().coerceIn(0, source.lastIndex)
            out.add(Math.round(source[idx] * 100.0) / 100.0)
        }
        return out
    }

    private fun writeWavHeader(file: File, pcmByteCount: Long) {
        val byteRate = SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8)
        val blockAlign = (CHANNELS * (BITS_PER_SAMPLE / 8)).toShort()
        val chunkSize = (36L + pcmByteCount).toInt()
        val subchunk2Size = pcmByteCount.toInt()

        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray(Charsets.US_ASCII))
            putInt(chunkSize)
            put("WAVE".toByteArray(Charsets.US_ASCII))
            put("fmt ".toByteArray(Charsets.US_ASCII))
            putInt(16) // PCM subchunk1 size
            putShort(1) // PCM format
            putShort(CHANNELS.toShort())
            putInt(SAMPLE_RATE)
            putInt(byteRate)
            putShort(blockAlign)
            putShort(BITS_PER_SAMPLE.toShort())
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(subchunk2Size)
        }.array()

        RandomAccessFile(file, "rw").use { raf ->
            raf.seek(0L)
            raf.write(header)
        }
    }
}
`;

/**
 * Durable on-disk queue for overlay captures so recordings survive app termination
 * and are never duplicated when handed off to React Native JS.
 */
const OVERLAY_STORE_KT = `package ${PACKAGE_NAME}

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

object MukiOverlayCaptureStore {
    private const val QUEUE_FILENAME = "pending_overlay_captures.json"
    private const val PREFS_NAME = "muki_floating_overlay_prefs"
    private const val KEY_SIDE_RIGHT = "badge_side_right"
    private const val KEY_Y_FRACTION = "badge_y_fraction"

    private val lock = Any()

    private fun getQueueFile(context: Context): File {
        val dir = File(context.filesDir, "muki_audio")
        if (!dir.exists()) dir.mkdirs()
        return File(dir, QUEUE_FILENAME)
    }

    fun enqueue(context: Context, result: WavRecordingResult) {
        synchronized(lock) {
            val arr = readArrayLocked(context)
            val obj = JSONObject().apply {
                put("id", result.id)
                put("uri", result.uri)
                put("mimeType", "audio/wav")
                put("durationMs", result.durationMs)
                put("sizeBytes", result.sizeBytes)
                put("createdAtMs", result.createdAtMs)
                val wf = JSONArray()
                for (sample in result.waveformSamples) {
                    wf.put(sample)
                }
                put("waveformSamples", wf)
            }
            arr.put(obj)
            writeArrayLocked(context, arr)
        }
    }

    fun listPending(context: Context): JSONArray {
        synchronized(lock) {
            return readArrayLocked(context)
        }
    }

    fun acknowledge(context: Context, id: String): Boolean {
        synchronized(lock) {
            val arr = readArrayLocked(context)
            val kept = JSONArray()
            var removed = false
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                if (item.optString("id") == id) {
                    removed = true
                } else {
                    kept.put(item)
                }
            }
            if (removed) {
                writeArrayLocked(context, kept)
            }
            return removed
        }
    }

    fun savePosition(context: Context, isRightEdge: Boolean, yFraction: Float) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_SIDE_RIGHT, isRightEdge)
            .putFloat(KEY_Y_FRACTION, yFraction.coerceIn(0.08f, 0.85f))
            .apply()
    }

    fun loadPosition(context: Context): Pair<Boolean, Float> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val right = prefs.getBoolean(KEY_SIDE_RIGHT, true)
        val yFrac = prefs.getFloat(KEY_Y_FRACTION, 0.42f)
        return Pair(right, yFrac)
    }

    private fun readArrayLocked(context: Context): JSONArray {
        val file = getQueueFile(context)
        if (!file.exists()) return JSONArray()
        return try {
            val text = file.readText(Charsets.UTF_8).trim()
            if (text.isEmpty()) JSONArray() else JSONArray(text)
        } catch (_: Throwable) {
            JSONArray()
        }
    }

    private fun writeArrayLocked(context: Context, arr: JSONArray) {
        val file = getQueueFile(context)
        try {
            val tmp = File(file.parentFile, "$QUEUE_FILENAME.tmp")
            tmp.writeText(arr.toString(), Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.writeText(arr.toString(), Charsets.UTF_8)
                tmp.delete()
            }
        } catch (_: Throwable) {
            // ignore
        }
    }
}
`;

/**
 * Custom 60fps native Android Canvas view rendering Muki's animated mascot character
 * directly inside the floating overlay badge:
 * - IDLE: Calm smiling Muki on warm cream paper (#FCF9F0) with occasional gentle eye blinks (~0% idle CPU).
 * - LISTENING: Muki leans in curiously, opens wide attentive eyes with catchlights,
 *   pulses its terracotta orb & upper-right sparks live with voice amplitude.
 * - SAVED: Joyful bounce with happy arched eyes and glowing sage ring.
 * - DISCARDED: Gentle head-shake with squinted eyes for accidental taps.
 */
const MASCOT_BADGE_VIEW_KT = `package ${PACKAGE_NAME}

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

class MukiMascotBadgeView(context: Context) : View(context) {

    enum class State {
        IDLE,
        LISTENING,
        SAVED,
        DISCARDED
    }

    companion object {
        private const val COLOR_PAPER = 0xFFFCF9F0.toInt()
        private const val COLOR_TEAL = 0xFF244C58.toInt()
        private const val COLOR_TERRA = 0xFFA0471D.toInt()
        private const val COLOR_TERRA_BRIGHT = 0xFFC85D2A.toInt()
        private const val COLOR_RING_IDLE = 0x3D244C58.toInt()
        private const val COLOR_RING_LISTEN = 0xFFC8643B.toInt()
        private const val COLOR_RING_SAVED = 0xFF2F6F55.toInt()
        private const val COLOR_RING_DISCARD = 0xFF6B737A.toInt()
    }

    private var currentState: State = State.IDLE
    private var voiceLevel: Float = 0f
    private var smoothedVoiceLevel: Float = 0f
    private var listenPhase: Float = 0f
    private var blinkProgress: Float = 0f // 0 = open, 1 = closed blink
    private var reactionProgress: Float = 0f

    private var listenAnimator: ValueAnimator? = null
    private var blinkAnimator: ValueAnimator? = null
    private var reactionAnimator: ValueAnimator? = null
    private val uiHandler = Handler(Looper.getMainLooper())

    private val idleBlinkRunnable = object : Runnable {
        override fun run() {
            if (!isAttachedToWindow) return
            triggerBlink()
            val nextDelay = if (currentState == State.LISTENING) 3200L else 4800L
            uiHandler.postDelayed(this, nextDelay)
        }
    }

    private val paperPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_PAPER
        style = Paint.Style.FILL
    }
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_RING_IDLE
        style = Paint.Style.STROKE
    }
    private val tealFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_TEAL
        style = Paint.Style.FILL
    }
    private val faceFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_PAPER
        style = Paint.Style.FILL
    }
    private val faceContourPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_PAPER
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val eyeStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_TEAL
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val terraFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_TERRA
        style = Paint.Style.FILL
    }
    private val sparkPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = COLOR_TERRA
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val orbGlowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0x33C8643B.toInt()
        style = Paint.Style.FILL
    }

    private val hoodPath = Path()
    private val tempRect = RectF()

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        scheduleIdleBlink()
    }

    override fun onDetachedFromWindow() {
        stopAnimations()
        super.onDetachedFromWindow()
    }

    fun setState(state: State) {
        if (currentState == state) return
        currentState = state
        reactionAnimator?.cancel()
        reactionProgress = 0f

        when (state) {
            State.IDLE -> {
                stopListenAnimator()
                voiceLevel = 0f
                smoothedVoiceLevel = 0f
                scheduleIdleBlink()
            }
            State.LISTENING -> {
                startListenAnimator()
                scheduleIdleBlink()
            }
            State.SAVED -> {
                stopListenAnimator()
                voiceLevel = 0f
                smoothedVoiceLevel = 0f
                startOneShotReaction(440L)
            }
            State.DISCARDED -> {
                stopListenAnimator()
                voiceLevel = 0f
                smoothedVoiceLevel = 0f
                startOneShotReaction(360L)
            }
        }
        invalidate()
    }

    fun setVoiceLevel(level: Float) {
        voiceLevel = level.coerceIn(0f, 1f)
        if (currentState == State.LISTENING) {
            invalidate()
        }
    }

    fun stopAnimations() {
        uiHandler.removeCallbacks(idleBlinkRunnable)
        stopListenAnimator()
        blinkAnimator?.cancel()
        blinkAnimator = null
        reactionAnimator?.cancel()
        reactionAnimator = null
    }

    private fun scheduleIdleBlink() {
        uiHandler.removeCallbacks(idleBlinkRunnable)
        uiHandler.postDelayed(idleBlinkRunnable, 2800L)
    }

    private fun triggerBlink() {
        blinkAnimator?.cancel()
        blinkAnimator = ValueAnimator.ofFloat(0f, 1f, 0f).apply {
            duration = 190L
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                blinkProgress = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun startListenAnimator() {
        if (listenAnimator?.isRunning == true) return
        listenAnimator = ValueAnimator.ofFloat(0f, (2.0 * PI).toFloat()).apply {
            duration = 1550L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                listenPhase = it.animatedValue as Float
                // Smooth voice amplitude envelope for fluid breathing & spark pulse
                smoothedVoiceLevel += (voiceLevel - smoothedVoiceLevel) * 0.28f
                invalidate()
            }
            start()
        }
    }

    private fun stopListenAnimator() {
        listenAnimator?.cancel()
        listenAnimator = null
        listenPhase = 0f
    }

    private fun startOneShotReaction(durationMs: Long) {
        reactionAnimator?.cancel()
        reactionAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = durationMs
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                reactionProgress = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val cx = w / 2f
        val cy = h / 2f
        val radius = min(w, h) / 2f

        // 1. Warm cream circular badge surface
        val strokeW = when (currentState) {
            State.LISTENING -> radius * 0.095f
            State.SAVED -> radius * 0.095f
            State.DISCARDED -> radius * 0.08f
            State.IDLE -> radius * 0.06f
        }
        ringPaint.strokeWidth = strokeW
        ringPaint.color = when (currentState) {
            State.LISTENING -> COLOR_RING_LISTEN
            State.SAVED -> COLOR_RING_SAVED
            State.DISCARDED -> COLOR_RING_DISCARD
            State.IDLE -> COLOR_RING_IDLE
        }

        canvas.drawCircle(cx, cy, radius - strokeW / 2f, paperPaint)
        canvas.drawCircle(cx, cy, radius - strokeW / 2f, ringPaint)

        // Compute expressive per-state motion
        val u = radius * 0.80f
        var bodyTiltDeg = 0f
        var bodyDx = 0f
        var bodyDy = 0f
        var bodyScale = 1f

        when (currentState) {
            State.LISTENING -> {
                // Curious gentle listening tilt & soft living breath
                bodyTiltDeg = (sin(listenPhase.toDouble()) * 6.5).toFloat()
                bodyDy = (cos(listenPhase.toDouble() * 2.0) * u * 0.035).toFloat()
                bodyScale = 1.02f + smoothedVoiceLevel * 0.04f
            }
            State.SAVED -> {
                // Cheerful upward bounce
                val bounce = sin(reactionProgress * PI).toFloat()
                bodyDy = -u * 0.12f * bounce
                bodyScale = 1f + 0.08f * bounce
            }
            State.DISCARDED -> {
                // Gentle "nope / oops" horizontal head-shake
                val shake = sin(reactionProgress * PI * 3.0).toFloat() * (1f - reactionProgress)
                bodyDx = u * 0.14f * shake
                bodyTiltDeg = 5f * shake
            }
            State.IDLE -> {
                // Calm resting posture
            }
        }

        // Shift mascot slightly down-left so the upper-right sparks stay centered visually
        val anchorX = cx - u * 0.06f + bodyDx
        val anchorY = cy + u * 0.10f + bodyDy

        canvas.save()
        canvas.translate(anchorX, anchorY)
        canvas.scale(bodyScale, bodyScale)
        canvas.rotate(bodyTiltDeg)

        // 2. Deep slate-teal hooded body silhouette (organic rounded dome + cradling left arm)
        hoodPath.reset()
        hoodPath.moveTo(-0.56f * u, 0.28f * u)
        hoodPath.cubicTo(-0.78f * u, 0.06f * u, -0.74f * u, -0.58f * u, -0.10f * u, -0.68f * u)
        hoodPath.cubicTo(0.36f * u, -0.74f * u, 0.62f * u, -0.26f * u, 0.64f * u, 0.12f * u)
        hoodPath.cubicTo(0.66f * u, 0.42f * u, 0.30f * u, 0.56f * u, -0.14f * u, 0.56f * u)
        hoodPath.cubicTo(-0.46f * u, 0.56f * u, -0.66f * u, 0.44f * u, -0.56f * u, 0.28f * u)
        hoodPath.close()
        canvas.drawPath(hoodPath, tealFillPaint)

        // 3. Warm cream inner face oval (slightly tilted like the Muki logo)
        canvas.save()
        canvas.rotate(-10f)
        tempRect.set(-0.46f * u, -0.45f * u, 0.44f * u, 0.32f * u)
        canvas.drawOval(tempRect, faceFillPaint)
        canvas.restore()

        // 4. Expressive eyes!
        drawEyes(canvas, u)

        // 5. Warm terracotta orb held by Muki (pulses & brightens while listening!)
        val orbScale = if (currentState == State.LISTENING) {
            1f + smoothedVoiceLevel * 0.16f + (sin(listenPhase.toDouble() * 2.0).toFloat() * 0.025f)
        } else if (currentState == State.SAVED) {
            1f + sin(reactionProgress * PI).toFloat() * 0.10f
        } else {
            1f
        }
        canvas.save()
        canvas.translate(0.14f * u, 0.28f * u)
        canvas.rotate(-10f)
        canvas.scale(orbScale, orbScale)
        if (currentState == State.LISTENING && smoothedVoiceLevel > 0.05f) {
            tempRect.set(-0.44f * u, -0.35f * u, 0.44f * u, 0.35f * u)
            orbGlowPaint.alpha = (45 + (smoothedVoiceLevel * 95f).toInt()).coerceIn(35, 145)
            canvas.drawOval(tempRect, orbGlowPaint)
        }
        terraFillPaint.color = if (currentState == State.LISTENING && smoothedVoiceLevel > 0.22f) {
            COLOR_TERRA_BRIGHT
        } else {
            COLOR_TERRA
        }
        tempRect.set(-0.37f * u, -0.29f * u, 0.37f * u, 0.29f * u)
        canvas.drawOval(tempRect, terraFillPaint)
        canvas.restore()

        // 6. Left cradling arm & right little paw with crisp cream separation stroke
        faceContourPaint.strokeWidth = 0.055f * u
        // Left paw
        canvas.save()
        canvas.translate(-0.28f * u, 0.34f * u)
        canvas.rotate(14f)
        tempRect.set(-0.34f * u, -0.20f * u, 0.26f * u, 0.20f * u)
        canvas.drawOval(tempRect, faceContourPaint)
        canvas.drawOval(tempRect, tealFillPaint)
        canvas.restore()

        // Right paw
        canvas.save()
        canvas.translate(0.56f * u, 0.25f * u)
        canvas.rotate(-22f)
        tempRect.set(-0.17f * u, -0.17f * u, 0.17f * u, 0.19f * u)
        canvas.drawOval(tempRect, faceContourPaint)
        canvas.drawOval(tempRect, tealFillPaint)
        canvas.restore()

        // 7. Two terracotta sparks above-right (dance & react live when listening!)
        drawSparks(canvas, u)

        canvas.restore()
    }

    private fun drawEyes(canvas: Canvas, u: Float) {
        val leftX = -0.17f * u
        val leftY = -0.10f * u
        val rightX = 0.16f * u
        val rightY = -0.17f * u

        when (currentState) {
            State.LISTENING -> {
                // Wide attentive listening eyes with specular catchlights (squish smoothly on blink)
                val openFactor = (1f - blinkProgress * 0.85f).coerceIn(0.15f, 1f)
                val eyeRx = 0.075f * u
                val eyeRy = 0.095f * u * openFactor
                // Subtle curious gaze shift following head tilt
                val lookX = (sin(listenPhase.toDouble()) * 0.018 * u).toFloat()
                val lookY = -0.012f * u

                tempRect.set(leftX - eyeRx, leftY - eyeRy, leftX + eyeRx, leftY + eyeRy)
                canvas.drawOval(tempRect, tealFillPaint)
                tempRect.set(rightX - eyeRx, rightY - eyeRy, rightX + eyeRx, rightY + eyeRy)
                canvas.drawOval(tempRect, tealFillPaint)

                if (openFactor > 0.45f) {
                    val dotR = 0.028f * u
                    canvas.drawCircle(leftX + lookX + 0.022f * u, leftY + lookY - 0.022f * u, dotR, faceFillPaint)
                    canvas.drawCircle(rightX + lookX + 0.022f * u, rightY + lookY - 0.022f * u, dotR, faceFillPaint)
                }
            }
            State.DISCARDED -> {
                // Gentle horizontal squinted lines ("oops / too short")
                eyeStrokePaint.strokeWidth = 0.068f * u
                canvas.drawLine(leftX - 0.08f * u, leftY, leftX + 0.08f * u, leftY - 0.02f * u, eyeStrokePaint)
                canvas.drawLine(rightX - 0.08f * u, rightY + 0.02f * u, rightX + 0.08f * u, rightY, eyeStrokePaint)
            }
            State.IDLE, State.SAVED -> {
                // Adorable smiling upward arcs (^ ^) matching the Muki logo
                val arcScaleY = if (currentState == State.SAVED) {
                    1.15f
                } else {
                    (1f - blinkProgress * 0.72f).coerceIn(0.22f, 1f)
                }
                eyeStrokePaint.strokeWidth = 0.072f * u
                val r = 0.095f * u

                canvas.save()
                canvas.translate(leftX, leftY)
                canvas.rotate(-12f)
                tempRect.set(-r, -r * arcScaleY, r, r * arcScaleY)
                canvas.drawArc(tempRect, 195f, 150f, false, eyeStrokePaint)
                canvas.restore()

                canvas.save()
                canvas.translate(rightX, rightY)
                canvas.rotate(-12f)
                tempRect.set(-r, -r * arcScaleY, r, r * arcScaleY)
                canvas.drawArc(tempRect, 195f, 150f, false, eyeStrokePaint)
                canvas.restore()
            }
        }
    }

    private fun drawSparks(canvas: Canvas, u: Float) {
        val sparkBoost = when (currentState) {
            State.LISTENING -> 0.06f + smoothedVoiceLevel * 0.22f +
                (sin(listenPhase.toDouble() * 3.0).toFloat() * 0.04f)
            State.SAVED -> sin(reactionProgress * PI).toFloat() * 0.16f
            else -> 0f
        }
        sparkPaint.strokeWidth = (0.095f + sparkBoost * 0.06f) * u
        sparkPaint.color = if (currentState == State.DISCARDED) {
            COLOR_RING_DISCARD
        } else if (currentState == State.LISTENING && smoothedVoiceLevel > 0.2f) {
            COLOR_TERRA_BRIGHT
        } else {
            COLOR_TERRA
        }

        // Upper spark (steeper angle)
        val s1StartX = (0.50f + sparkBoost * 0.18f) * u
        val s1StartY = (-0.64f - sparkBoost * 0.24f) * u
        val s1EndX = (0.56f + sparkBoost * 0.26f) * u
        val s1EndY = (-0.84f - sparkBoost * 0.42f) * u
        canvas.drawLine(s1StartX, s1StartY, s1EndX, s1EndY, sparkPaint)

        // Lower-right spark (flatter angle)
        val s2StartX = (0.66f + sparkBoost * 0.22f) * u
        val s2StartY = (-0.49f - sparkBoost * 0.14f) * u
        val s2EndX = (0.85f + sparkBoost * 0.40f) * u
        val s2EndY = (-0.59f - sparkBoost * 0.22f) * u
        canvas.drawLine(s2StartX, s2StartY, s2EndX, s2EndY, sparkPaint)
    }
}
`;

/**
 * Always-on Android Floating Voice Badge Foreground Service.
 * - Idle state uses FOREGROUND_SERVICE_TYPE_SPECIAL_USE (zero green mic indicator).
 * - Recording state promotes to SPECIAL_USE | MICROPHONE, pulses with live voice amplitude,
 *   shows a tiny elapsed timer, and writes a 16 kHz mono WAV directly to Muki's audio vault.
 * - Dragging reveals a bottom-center dismiss target (X); releasing over it cleanly stops & hides.
 * - Releasing elsewhere snaps smoothly to the nearest left/right screen edge.
 */
const OVERLAY_SERVICE_KT = `package ${PACKAGE_NAME}

import android.Manifest
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.service.quicksettings.TileService
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlin.math.hypot
import kotlin.math.roundToInt

class MukiFloatingOverlayService : Service() {

    companion object {
        const val ACTION_START = "app.muki.assistant.OVERLAY_START"
        const val ACTION_STOP = "app.muki.assistant.OVERLAY_STOP"
        const val ACTION_TOGGLE_RECORDING = "app.muki.assistant.OVERLAY_TOGGLE_RECORDING"

        private const val CHANNEL_ID = "muki_floating_voice_badge"
        private const val NOTIFICATION_ID = 4208

        private const val COLOR_IDLE_BG = 0xFF234C5A.toInt()
        private const val COLOR_IDLE_BORDER = 0x55FFFFFF.toInt()
        private const val COLOR_RECORDING_BG = 0xFFC8643B.toInt()
        private const val COLOR_RECORDING_HALO = 0x55C8643B.toInt()
        private const val COLOR_SAVED_BG = 0xFF2F6F55.toInt()
        private const val COLOR_DISCARDED_BG = 0xFF5A6268.toInt()
        private const val COLOR_DISMISS_BG = 0xCC191816.toInt()
        private const val COLOR_DISMISS_HOT = 0xEEB83A2D.toInt()
        private const val POST_STOP_COOLDOWN_MS = 450L

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isRecordingActive: Boolean = false
            private set

        fun start(context: Context) {
            val intent = Intent(context, MukiFloatingOverlayService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, MukiFloatingOverlayService::class.java).apply {
                action = ACTION_STOP
            }
            context.stopService(intent)
        }
    }

    private lateinit var windowManager: WindowManager
    private lateinit var recorder: MukiWavRecorder
    private val mainHandler = Handler(Looper.getMainLooper())

    private var badgeContainer: LinearLayout? = null
    private var badgeParams: WindowManager.LayoutParams? = null
    private var haloView: View? = null
    private var orbButton: FrameLayout? = null
    private var mascotView: MukiMascotBadgeView? = null
    private var timerPill: TextView? = null

    private var dismissContainer: FrameLayout? = null
    private var dismissCircle: FrameLayout? = null
    private var dismissBg: GradientDrawable? = null
    private var dismissParams: WindowManager.LayoutParams? = null
    private var isOverDismiss = false

    private var savedFlashActive = false
    private var discardedFlashLabel: String? = null
    private var lastStopTimestampMs = 0L
    private var edgeSnapAnimator: ValueAnimator? = null

    private val timerTicker = object : Runnable {
        override fun run() {
            if (!isRecordingActive) return
            val elapsed = recorder.getElapsedMs()
            timerPill?.text = formatTimer(elapsed)
            mainHandler.postDelayed(this, 250L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        recorder = MukiWavRecorder(applicationContext)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopOverlayCleanly()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_RECORDING -> {
                if (!isRunning) {
                    if (!ensureStarted()) return START_NOT_STICKY
                }
                toggleRecording()
                return START_STICKY
            }
            else -> {
                if (!ensureStarted()) return START_NOT_STICKY
                return START_STICKY
            }
        }
    }

    private fun ensureStarted(): Boolean {
        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "Enable 'Display over other apps' for Muki first.", Toast.LENGTH_SHORT).show()
            stopSelf()
            return false
        }

        enterForeground(recording = false)

        if (badgeContainer == null) {
            createDismissView()
            createBadgeView()
        }

        if (!isRunning) {
            isRunning = true
            isRecordingActive = false
            notifyStateChanged()
        }
        return true
    }

    private fun enterForeground(recording: Boolean, savedHint: Boolean = false): Boolean {
        val notif = buildNotification(recording, savedHint)
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val fgsType = if (recording) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                }
                startForeground(NOTIFICATION_ID, notif, fgsType)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && recording) {
                startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIFICATION_ID, notif)
            }
            true
        } catch (_: SecurityException) {
            false
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Muki Floating Voice Badge",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps Muki's quick voice capture badge available over other apps."
                setShowBadge(false)
                enableVibration(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(recording: Boolean, savedHint: Boolean): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val openPending = PendingIntent.getActivity(
            this,
            2001,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val hideIntent = Intent(this, MukiFloatingOverlayService::class.java).apply {
            action = ACTION_STOP
        }
        val hidePending = PendingIntent.getService(
            this,
            2002,
            hideIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = when {
            recording -> "Muki is recording…"
            savedHint -> "Voice thought saved to Muki"
            else -> "Muki voice badge ready"
        }
        val body = when {
            recording -> "Tap the floating badge again to stop & save"
            savedHint -> "Queued for offline transcription · Tap to open Muki"
            else -> "Tap the floating badge anytime to capture a thought"
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_muki_qs_mic)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPending)
            .addAction(0, "Hide badge", hidePending)
            .build()
    }

    private fun createBadgeView() {
        val dm = resources.displayMetrics
        val (savedRight, savedYFrac) = MukiOverlayCaptureStore.loadPosition(this)

        val orbSizePx = dp(58)
        val haloSizePx = dp(74)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            clipChildren = false
            clipToPadding = false
            alpha = 0.94f
        }

        val orbFrame = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(haloSizePx, haloSizePx)
            clipChildren = false
            clipToPadding = false
        }

        val halo = View(this).apply {
            layoutParams = FrameLayout.LayoutParams(haloSizePx, haloSizePx, Gravity.CENTER)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(COLOR_RECORDING_HALO)
            }
            visibility = View.INVISIBLE
            scaleX = 0.85f
            scaleY = 0.85f
        }

        val orb = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(orbSizePx, orbSizePx, Gravity.CENTER)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0xFFFCF9F0.toInt())
            }
            elevation = dp(8).toFloat()
            clipChildren = false
            clipToPadding = false
        }

        val mascot = MukiMascotBadgeView(this).apply {
            layoutParams = FrameLayout.LayoutParams(orbSizePx, orbSizePx, Gravity.CENTER)
        }
        orb.addView(mascot)

        orbFrame.addView(halo)
        orbFrame.addView(orb)
        root.addView(orbFrame)

        val pill = TextView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(2)
            }
            setPadding(dp(8), dp(2), dp(8), dp(2))
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(99).toFloat()
                setColor(0xDD191816.toInt())
            }
            text = "00:00"
            visibility = View.GONE
        }
        root.addView(pill)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val margin = dp(10)
        val initialX = if (savedRight) (dm.widthPixels - haloSizePx - margin) else margin
        val initialY = (dm.heightPixels * savedYFrac).roundToInt()

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = initialX.coerceIn(0, (dm.widthPixels - haloSizePx).coerceAtLeast(0))
            y = initialY.coerceIn(dp(48), (dm.heightPixels - dp(140)).coerceAtLeast(dp(48)))
        }

        attachTouchHandler(root, params)

        badgeContainer = root
        badgeParams = params
        haloView = halo
        orbButton = orb
        mascotView = mascot
        timerPill = pill

        windowManager.addView(root, params)
    }

    private fun createDismissView() {
        val circleSize = dp(58)
        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val container = FrameLayout(this).apply {
            visibility = View.GONE
            alpha = 0f
        }

        val bg = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(COLOR_DISMISS_BG)
            setStroke(dp(1.5f), 0x66FFFFFF)
        }

        val circle = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(circleSize, circleSize, Gravity.CENTER)
            background = bg
            elevation = dp(6).toFloat()
        }

        val xIcon = ImageView(this).apply {
            val s = dp(24)
            layoutParams = FrameLayout.LayoutParams(s, s, Gravity.CENTER)
            setImageResource(R.drawable.ic_muki_overlay_close)
            setColorFilter(Color.WHITE)
        }
        circle.addView(xIcon)
        container.addView(circle)

        val params = WindowManager.LayoutParams(
            dp(80),
            dp(80),
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(42)
        }

        dismissContainer = container
        dismissCircle = circle
        dismissBg = bg
        dismissParams = params

        windowManager.addView(container, params)
    }

    private fun attachTouchHandler(view: View, params: WindowManager.LayoutParams) {
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
        var dragging = false

        view.setOnTouchListener { v, event ->
            val dm = resources.displayMetrics
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    edgeSnapAnimator?.cancel()
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = params.x
                    startY = params.y
                    dragging = false
                    v.alpha = 1f
                    orbButton?.animate()?.scaleX(0.93f)?.scaleY(0.93f)?.setDuration(80)?.start()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && hypot(dx.toDouble(), dy.toDouble()) > touchSlop) {
                        dragging = true
                        showDismissZone(true)
                    }
                    if (dragging) {
                        val maxX = (dm.widthPixels - v.width).coerceAtLeast(0)
                        val maxY = (dm.heightPixels - v.height).coerceAtLeast(0)
                        params.x = (startX + dx.roundToInt()).coerceIn(0, maxX)
                        params.y = (startY + dy.roundToInt()).coerceIn(dp(24), maxY)
                        try {
                            windowManager.updateViewLayout(v, params)
                        } catch (_: Throwable) {
                            // ignore
                        }
                        updateDismissHover(event.rawX, event.rawY, dm.widthPixels, dm.heightPixels)
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    orbButton?.animate()?.scaleX(1f)?.scaleY(1f)?.setDuration(100)?.start()
                    if (dragging) {
                        val shouldDismiss = isOverDismiss
                        showDismissZone(false)
                        if (shouldDismiss) {
                            vibrateLight(35L)
                            stopOverlayCleanly()
                        } else {
                            snapToEdge(v, params, dm.widthPixels, dm.heightPixels)
                            if (!isRecordingActive) {
                                v.alpha = 0.9f
                            }
                        }
                    } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                        toggleRecording()
                    }
                    dragging = false
                    true
                }
                else -> false
            }
        }
    }

    private fun showDismissZone(show: Boolean) {
        val dc = dismissContainer ?: return
        isOverDismiss = false
        dismissBg?.setColor(COLOR_DISMISS_BG)
        dismissCircle?.scaleX = 1f
        dismissCircle?.scaleY = 1f
        if (show) {
            dc.visibility = View.VISIBLE
            dc.animate().alpha(1f).setDuration(140).start()
        } else {
            dc.animate().alpha(0f).setDuration(120).withEndAction {
                dc.visibility = View.GONE
            }.start()
        }
    }

    private fun updateDismissHover(rawX: Float, rawY: Float, screenW: Int, screenH: Int) {
        val targetCenterX = screenW / 2f
        val targetCenterY = screenH - dp(82).toFloat()
        val dist = hypot((rawX - targetCenterX).toDouble(), (rawY - targetCenterY).toDouble())
        val hot = dist < dp(78).toDouble()
        if (hot != isOverDismiss) {
            isOverDismiss = hot
            dismissBg?.setColor(if (hot) COLOR_DISMISS_HOT else COLOR_DISMISS_BG)
            val scale = if (hot) 1.16f else 1f
            dismissCircle?.animate()?.scaleX(scale)?.scaleY(scale)?.setDuration(100)?.start()
            if (hot) vibrateLight(18L)
        }
    }

    private fun snapToEdge(view: View, params: WindowManager.LayoutParams, screenW: Int, screenH: Int) {
        val margin = dp(10)
        val viewW = if (view.width > 0) view.width else dp(68)
        val centerX = params.x + viewW / 2
        val snapRight = centerX >= screenW / 2
        val targetX = if (snapRight) (screenW - viewW - margin).coerceAtLeast(margin) else margin
        val startX = params.x

        val yFraction = params.y.toFloat() / screenH.coerceAtLeast(1).toFloat()
        MukiOverlayCaptureStore.savePosition(this, snapRight, yFraction)

        edgeSnapAnimator?.cancel()
        edgeSnapAnimator = ValueAnimator.ofInt(startX, targetX).apply {
            duration = 200L
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                params.x = anim.animatedValue as Int
                try {
                    windowManager.updateViewLayout(view, params)
                } catch (_: Throwable) {
                    // ignore
                }
            }
            start()
        }
    }

    private fun toggleRecording() {
        if (isRecordingActive) {
            stopRecordingAndQueue()
        } else {
            // Ignore accidental jittery bounce immediately after stopping a recording
            if (System.currentTimeMillis() - lastStopTimestampMs < POST_STOP_COOLDOWN_MS) {
                return
            }
            startRecording()
        }
    }

    private fun startRecording() {
        val micGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!micGranted) {
            Toast.makeText(this, "Allow Muki microphone permission to record", Toast.LENGTH_SHORT).show()
            openMukiSetup()
            return
        }

        val promoted = enterForeground(recording = true)
        if (!promoted) {
            Toast.makeText(this, "Open Muki once to re-enable microphone recording", Toast.LENGTH_SHORT).show()
            openMukiSetup()
            return
        }

        val started = recorder.start { level ->
            mainHandler.post {
                if (!isRecordingActive) return@post
                val normalized = ((level - 0.14f) / 0.82f).coerceIn(0f, 1f)
                mascotView?.setVoiceLevel(normalized)
                val scale = 0.92f + (level * 0.30f)
                haloView?.scaleX = scale
                haloView?.scaleY = scale
            }
        }

        if (!started) {
            enterForeground(recording = false)
            Toast.makeText(this, "Microphone is busy or unavailable", Toast.LENGTH_SHORT).show()
            return
        }

        savedFlashActive = false
        discardedFlashLabel = null
        isRecordingActive = true
        vibrateLight(28L)
        renderBadgeVisuals()
        mainHandler.removeCallbacks(timerTicker)
        mainHandler.post(timerTicker)
        notifyStateChanged()
    }

    private fun stopRecordingAndQueue() {
        mainHandler.removeCallbacks(timerTicker)
        val outcome = recorder.stopWithOutcome(discard = false)
        isRecordingActive = false
        lastStopTimestampMs = System.currentTimeMillis()

        val result = outcome.result
        if (result != null) {
            vibrateLight(20L)
            MukiOverlayCaptureStore.enqueue(applicationContext, result)
            MukiFloatingOverlayBridge.emitRecordingReady(result)
            enterForeground(recording = false, savedHint = true)
            showSavedConfirmation()
        } else {
            vibrateLight(12L)
            enterForeground(recording = false, savedHint = false)
            showDiscardedFeedback(outcome.discardReason ?: "Discarded")
        }

        notifyStateChanged()
    }

    private fun showSavedConfirmation() {
        savedFlashActive = true
        discardedFlashLabel = null
        renderBadgeVisuals()
        mainHandler.postDelayed({
            savedFlashActive = false
            if (!isRecordingActive) {
                renderBadgeVisuals()
            }
        }, 1200L)
    }

    private fun showDiscardedFeedback(label: String) {
        savedFlashActive = false
        discardedFlashLabel = label
        renderBadgeVisuals()
        mainHandler.postDelayed({
            if (discardedFlashLabel == label) {
                discardedFlashLabel = null
                if (!isRecordingActive) {
                    renderBadgeVisuals()
                }
            }
        }, 950L)
    }

    private fun renderBadgeVisuals() {
        val mascot = mascotView ?: return
        val halo = haloView ?: return
        val pill = timerPill ?: return
        val container = badgeContainer ?: return

        when {
            isRecordingActive -> {
                mascot.setState(MukiMascotBadgeView.State.LISTENING)
                halo.visibility = View.VISIBLE
                pill.visibility = View.VISIBLE
                pill.text = formatTimer(recorder.getElapsedMs())
                container.alpha = 1f
            }
            savedFlashActive -> {
                mascot.setState(MukiMascotBadgeView.State.SAVED)
                halo.visibility = View.INVISIBLE
                pill.visibility = View.VISIBLE
                pill.text = "Saved ✓"
                container.alpha = 1f
            }
            discardedFlashLabel != null -> {
                mascot.setState(MukiMascotBadgeView.State.DISCARDED)
                halo.visibility = View.INVISIBLE
                pill.visibility = View.VISIBLE
                pill.text = discardedFlashLabel
                container.alpha = 0.96f
            }
            else -> {
                mascot.setState(MukiMascotBadgeView.State.IDLE)
                halo.visibility = View.INVISIBLE
                pill.visibility = View.GONE
                container.alpha = 0.94f
            }
        }
    }

    private fun openMukiSetup() {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("muki://overlay-setup")).apply {
                setPackage(packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(intent)
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun stopOverlayCleanly() {
        mainHandler.removeCallbacksAndMessages(null)
        if (isRecordingActive) {
            recorder.stop(discard = true)
            isRecordingActive = false
        }
        removeViews()
        isRunning = false
        notifyStateChanged()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun removeViews() {
        edgeSnapAnimator?.cancel()
        mascotView?.stopAnimations()
        mascotView = null
        badgeContainer?.let {
            try {
                windowManager.removeView(it)
            } catch (_: Throwable) {
                // ignore
            }
        }
        badgeContainer = null
        dismissContainer?.let {
            try {
                windowManager.removeView(it)
            } catch (_: Throwable) {
                // ignore
            }
        }
        dismissContainer = null
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        if (isRecordingActive) {
            recorder.stop(discard = true)
            isRecordingActive = false
        }
        removeViews()
        if (isRunning) {
            isRunning = false
            notifyStateChanged()
        }
        super.onDestroy()
    }

    private fun notifyStateChanged() {
        MukiFloatingOverlayBridge.emitStateChanged(isRunning, isRecordingActive)
        try {
            TileService.requestListeningState(
                this,
                ComponentName(this, MukiFloatingBadgeTileService::class.java)
            )
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun vibrateLight(ms: Long) {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(ms)
            }
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun formatTimer(ms: Long): String {
        val totalSec = (ms / 1000L).toInt().coerceAtLeast(0)
        val mins = totalSec / 60
        val secs = totalSec % 60
        return String.format("%02d:%02d", mins, secs)
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).roundToInt()

    private fun dp(value: Float): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).roundToInt()
}
`;

/**
 * Android Quick Settings Tile that toggles the Muki Floating Voice Badge on/off directly
 * without opening the app (unless overlay or mic permission still needs granting).
 */
const BADGE_TILE_SERVICE_KT = `package ${PACKAGE_NAME}

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.core.content.ContextCompat

class MukiFloatingBadgeTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    private fun refreshTile() {
        qsTile?.let { tile ->
            val running = MukiFloatingOverlayService.isRunning
            tile.state = if (running) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            tile.label = getString(R.string.qs_tile_muki_badge)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                tile.subtitle = if (running) {
                    getString(R.string.qs_tile_muki_badge_on)
                } else {
                    getString(R.string.qs_tile_muki_badge_off)
                }
            }
            tile.updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        if (MukiFloatingOverlayService.isRunning) {
            MukiFloatingOverlayService.stop(this)
            refreshTile()
            return
        }

        val hasOverlay = Settings.canDrawOverlays(this)
        val hasMic = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (hasOverlay && hasMic) {
            MukiFloatingOverlayService.start(this)
            refreshTile()
            return
        }

        val openSetup = Runnable {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("muki://overlay-setup")).apply {
                setPackage(packageName)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val pendingIntent = PendingIntent.getActivity(
                    this,
                    1002,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                startActivityAndCollapse(pendingIntent)
            } else {
                @Suppress("DEPRECATION")
                startActivityAndCollapse(intent)
            }
        }
        unlockAndRun(openSetup)
    }
}
`;

/**
 * React Native NativeModule + Event Bridge connecting MukiFloatingOverlayService to JS.
 */
const OVERLAY_MODULE_KT = `package ${PACKAGE_NAME}

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import java.lang.ref.WeakReference

object MukiFloatingOverlayBridge {
    private var reactContextRef: WeakReference<ReactApplicationContext>? = null

    fun attach(context: ReactApplicationContext) {
        reactContextRef = WeakReference(context)
    }

    fun emitRecordingReady(result: WavRecordingResult) {
        val ctx = reactContextRef?.get() ?: return
        if (!ctx.hasActiveReactInstance()) return
        try {
            val map = Arguments.createMap().apply {
                putString("id", result.id)
                putString("uri", result.uri)
                putString("mimeType", "audio/wav")
                putDouble("durationMs", result.durationMs.toDouble())
                putDouble("sizeBytes", result.sizeBytes.toDouble())
                putDouble("createdAtMs", result.createdAtMs.toDouble())
                val wf = Arguments.createArray()
                for (s in result.waveformSamples) {
                    wf.pushDouble(s)
                }
                putArray("waveformSamples", wf)
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("MukiOverlayRecordingReady", map)
        } catch (_: Throwable) {
            // App may be backgrounded without active JS bridge; durable queue preserves capture
        }
    }

    fun emitStateChanged(running: Boolean, recording: Boolean) {
        val ctx = reactContextRef?.get() ?: return
        if (!ctx.hasActiveReactInstance()) return
        try {
            val map: WritableMap = Arguments.createMap().apply {
                putBoolean("running", running)
                putBoolean("recording", recording)
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("MukiOverlayStateChanged", map)
        } catch (_: Throwable) {
            // ignore
        }
    }
}

class MukiFloatingOverlayModule(
    private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    init {
        MukiFloatingOverlayBridge.attach(reactContext)
    }

    override fun getName(): String = "MukiFloatingOverlay"

    @ReactMethod
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun isSupported(promise: Promise) {
        promise.resolve(true)
    }

    @ReactMethod
    fun hasOverlayPermission(promise: Promise) {
        promise.resolve(Settings.canDrawOverlays(reactContext))
    }

    @ReactMethod
    fun requestOverlayPermission(promise: Promise) {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:\${reactContext.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (err: Throwable) {
            promise.reject("OVERLAY_PERM_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun hasMicrophonePermission(promise: Promise) {
        val granted = ContextCompat.checkSelfPermission(
            reactContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        promise.resolve(granted)
    }

    @ReactMethod
    fun isOverlayRunning(promise: Promise) {
        promise.resolve(MukiFloatingOverlayService.isRunning)
    }

    @ReactMethod
    fun isRecording(promise: Promise) {
        promise.resolve(MukiFloatingOverlayService.isRecordingActive)
    }

    @ReactMethod
    fun startOverlay(promise: Promise) {
        if (!Settings.canDrawOverlays(reactContext)) {
            promise.resolve(false)
            return
        }
        try {
            MukiFloatingOverlayService.start(reactContext)
            promise.resolve(true)
        } catch (err: Throwable) {
            promise.reject("OVERLAY_START_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun stopOverlay(promise: Promise) {
        try {
            MukiFloatingOverlayService.stop(reactContext)
            promise.resolve(true)
        } catch (err: Throwable) {
            promise.reject("OVERLAY_STOP_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun getPendingCaptures(promise: Promise) {
        try {
            val jsonArr = MukiOverlayCaptureStore.listPending(reactContext)
            val result = Arguments.createArray()
            for (i in 0 until jsonArr.length()) {
                val obj = jsonArr.optJSONObject(i) ?: continue
                val map = Arguments.createMap().apply {
                    putString("id", obj.optString("id"))
                    putString("uri", obj.optString("uri"))
                    putString("mimeType", obj.optString("mimeType", "audio/wav"))
                    putDouble("durationMs", obj.optLong("durationMs", 1000L).toDouble())
                    putDouble("sizeBytes", obj.optLong("sizeBytes", 12000L).toDouble())
                    putDouble("createdAtMs", obj.optLong("createdAtMs", 0L).toDouble())
                    val wf = Arguments.createArray()
                    val wfJson = obj.optJSONArray("waveformSamples")
                    if (wfJson != null) {
                        for (j in 0 until wfJson.length()) {
                            wf.pushDouble(wfJson.optDouble(j, 0.35))
                        }
                    }
                    putArray("waveformSamples", wf)
                }
                result.pushMap(map)
            }
            promise.resolve(result)
        } catch (err: Throwable) {
            promise.reject("OVERLAY_QUEUE_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun acknowledgePendingCapture(id: String, promise: Promise) {
        try {
            val removed = MukiOverlayCaptureStore.acknowledge(reactContext, id)
            promise.resolve(removed)
        } catch (err: Throwable) {
            promise.reject("OVERLAY_ACK_ERROR", err.message, err)
        }
    }
}

class MukiFloatingOverlayPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(MukiFloatingOverlayModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
`;

const IC_OVERLAY_STOP_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M7,7h10c0.55,0 1,0.45 1,1v8c0,0.55 -0.45,1 -1,1H7c-0.55,0 -1,-0.45 -1,-1V8C6,7.45 6.45,7 7,7z" />
</vector>
`;

const IC_OVERLAY_CHECK_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M9,16.17L4.83,12l-1.42,1.41L9,19 21,7l-1.41,-1.41z" />
</vector>
`;

const IC_OVERLAY_CLOSE_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,6.41L17.59,5 12,10.59 6.41,5 5,6.41 10.59,12 5,17.59 6.41,19 12,13.41 17.59,19 19,17.59 13.41,12z" />
</vector>
`;

const STRINGS = {
  qs_tile_muki_badge: 'Muki Badge',
  qs_tile_muki_badge_on: 'Visible',
  qs_tile_muki_badge_off: 'Hidden',
};

const REQUIRED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.RECORD_AUDIO',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.VIBRATE',
];

function ensurePermission(manifest, name) {
  if (!manifest['uses-permission']) manifest['uses-permission'] = [];
  const exists = manifest['uses-permission'].some((p) => p.$?.['android:name'] === name);
  if (!exists) {
    manifest['uses-permission'].push({ $: { 'android:name': name } });
  }
}

function withFloatingVoiceOverlay(config) {
  config = withStringsXml(config, (mod) => {
    const resources = mod.modResults.resources;
    if (!resources.string) resources.string = [];
    for (const [name, value] of Object.entries(STRINGS)) {
      const existing = resources.string.find((s) => s.$?.name === name);
      if (existing) {
        existing._ = value;
      } else {
        resources.string.push({ $: { name }, _: value });
      }
    }
    return mod;
  });

  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    for (const perm of REQUIRED_PERMISSIONS) {
      ensurePermission(manifest, perm);
    }

    const app = manifest.application?.[0];
    if (!app) return mod;
    if (!app.service) app.service = [];

    // 1. Register always-on Floating Voice Overlay Foreground Service
    const existingOverlaySvc = app.service.find(
      (s) => s.$?.['android:name'] === '.MukiFloatingOverlayService'
    );
    const overlayServiceDecl = {
      $: {
        'android:name': '.MukiFloatingOverlayService',
        'android:exported': 'false',
        'android:foregroundServiceType': 'specialUse|microphone',
      },
      property: [
        {
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'User-enabled floating voice capture badge for quick offline audio notes.',
          },
        },
      ],
    };
    if (!existingOverlaySvc) {
      app.service.push(overlayServiceDecl);
    } else {
      Object.assign(existingOverlaySvc, overlayServiceDecl);
    }

    // 2. Register Quick Settings Tile to toggle the Floating Badge on/off
    const hasBadgeTile = app.service.some(
      (s) => s.$?.['android:name'] === '.MukiFloatingBadgeTileService'
    );
    if (!hasBadgeTile) {
      app.service.push({
        $: {
          'android:name': '.MukiFloatingBadgeTileService',
          'android:exported': 'true',
          'android:icon': '@drawable/ic_muki_qs_mic',
          'android:label': '@string/qs_tile_muki_badge',
          'android:permission': 'android.permission.BIND_QUICK_SETTINGS_TILE',
        },
        'intent-filter': [
          {
            action: [
              {
                $: {
                  'android:name': 'android.service.quicksettings.action.QS_TILE',
                },
              },
            ],
          },
        ],
      });
    }

    return mod;
  });

  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('MukiFloatingOverlayPackage()')) {
      const marker = 'PackageList(this).packages.apply {';
      if (contents.includes(marker)) {
        contents = contents.replace(
          marker,
          `${marker}\n          add(MukiFloatingOverlayPackage())`
        );
      }
    }
    mod.modResults.contents = contents;
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.platformProjectRoot;
      const javaDir = path.join(projectRoot, 'app', 'src', 'main', 'java', ...PACKAGE_NAME.split('.'));
      const drawableDir = path.join(projectRoot, 'app', 'src', 'main', 'res', 'drawable');

      fs.mkdirSync(javaDir, { recursive: true });
      fs.mkdirSync(drawableDir, { recursive: true });

      fs.writeFileSync(path.join(javaDir, 'MukiWavRecorder.kt'), WAV_RECORDER_KT, 'utf8');
      fs.writeFileSync(path.join(javaDir, 'MukiOverlayCaptureStore.kt'), OVERLAY_STORE_KT, 'utf8');
      fs.writeFileSync(path.join(javaDir, 'MukiMascotBadgeView.kt'), MASCOT_BADGE_VIEW_KT, 'utf8');
      fs.writeFileSync(path.join(javaDir, 'MukiFloatingOverlayService.kt'), OVERLAY_SERVICE_KT, 'utf8');
      fs.writeFileSync(path.join(javaDir, 'MukiFloatingBadgeTileService.kt'), BADGE_TILE_SERVICE_KT, 'utf8');
      fs.writeFileSync(path.join(javaDir, 'MukiFloatingOverlayModule.kt'), OVERLAY_MODULE_KT, 'utf8');

      fs.writeFileSync(path.join(drawableDir, 'ic_muki_overlay_stop.xml'), IC_OVERLAY_STOP_XML, 'utf8');
      fs.writeFileSync(path.join(drawableDir, 'ic_muki_overlay_check.xml'), IC_OVERLAY_CHECK_XML, 'utf8');
      fs.writeFileSync(path.join(drawableDir, 'ic_muki_overlay_close.xml'), IC_OVERLAY_CLOSE_XML, 'utf8');

      return mod;
    },
  ]);

  return config;
}

module.exports = withFloatingVoiceOverlay;
