package com.benny.os

import android.Manifest
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Binder
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.benny.os.ears.CHUNK_SAMPLES
import com.benny.os.ears.Ears
import com.benny.os.ears.VoskDictation
import com.benny.os.ears.VoskWakeWord
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model

/**
 * Owns the microphone. It records only while Benny is on the screen, not muted, and allowed to; at any
 * other time no recording exists at all. What happens to the sound is up to [Ears]. Nothing here writes
 * sound or words to storage or the log.
 *
 * Bound by [MainActivity] and lives as long as it does. Use from the main thread.
 */
class EarsService : Service() {
    interface Client : Ears.Listener {
        fun onMuted(on: Boolean)
    }

    inner class Connection : Binder() {
        val service get() = this@EarsService
    }

    /** Told everything on the main thread. */
    var client: Client? = null

    /** Whether Benny is on the screen, and alive. */
    var visible = false
        set(value) {
            field = value
            update()
        }

    /** By request, or by the button on top of the Echo. */
    val muted get() = settings.muted || audio.isMicrophoneMute

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "BennyWords") }
    private val settings by lazy { Settings(this) }
    private val audio by lazy { getSystemService(AudioManager::class.java) }
    @Volatile private var model: Model? = null
    private var ears: Ears? = null
    private var listening: Listening? = null

    /** May still be putting the microphone away. */
    private var lastListening: Listening? = null
    private var toldMuted = false

    private val muteButton = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = update()
    }

    override fun onBind(intent: Intent) = Connection()

    override fun onCreate() {
        toldMuted = muted
        registerReceiver(muteButton, IntentFilter(AudioManager.ACTION_MICROPHONE_MUTE_CHANGED))
        worker.execute {
            try {
                LibVosk.setLogLevel(LogLevel.WARNINGS)
                val loaded = Model(unpackModel(this).path)
                model = loaded
                val ready = Ears(VoskWakeWord(loaded), VoskDictation(loaded), Relay(), worker)
                main.post {
                    ears = ready
                    update()
                }
            } catch (e: IOException) {
                Log.e(TAG, "the speech model did not load", e)
            }
        }
    }

    override fun onDestroy() {
        unregisterReceiver(muteButton)
        client = null
        visible = false
        // The model is large, so do not wait for the garbage collector to notice.
        lastListening?.join()
        worker.execute {
            // If it was still loading, the last thing it did was hand over the ears.
            main.post {
                ears?.close()
                ears = null
                model?.close()
            }
        }
        worker.shutdown()
    }

    fun setMuted(on: Boolean) {
        settings.muted = on
        update()
    }

    fun startListening() {
        // Say no at once rather than leave the page waiting.
        if (listening == null) client?.onListening(false) else ears?.startListening()
    }

    fun stopListening() {
        ears?.stopListening()
    }

    fun setSpeaking(on: Boolean) {
        ears?.speaking = on
    }

    /** Opens or closes the microphone to match. Call after anything it depends on has changed. */
    fun update() {
        val muted = muted
        if (muted != toldMuted) {
            toldMuted = muted
            client?.onMuted(muted)
        }
        val ears = ears ?: return
        val allowed = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val wanted = visible && allowed && !muted
        if (wanted && listening == null) {
            listening = Listening(ears, lastListening).also { it.start() }
        } else if (!wanted) {
            listening?.let {
                it.open = false
                it.interrupt()
                lastListening = it
            }
            listening = null
        }
    }

    private inner class Listening(private val ears: Ears, private val before: Thread?) : Thread("BennyEars") {
        @Volatile var open = true

        override fun run() {
            var wait = SHORTEST_WAIT_MS
            try {
                before?.join()
                while (open) {
                    val opened = SystemClock.elapsedRealtime()
                    try {
                        openSource(this@EarsService).use { source ->
                            val chunk = ShortArray(CHUNK_SAMPLES)
                            while (open && source.read(chunk)) ears.hear(chunk)
                        }
                    } catch (e: IllegalStateException) {
                        Log.w(TAG, "no microphone: ${e.message}")
                    } catch (e: UnsupportedOperationException) {
                        Log.w(TAG, "no microphone: ${e.message}")
                    }
                    ears.forget()
                    if (!open) break
                    if (SystemClock.elapsedRealtime() - opened > LONGEST_WAIT_MS) wait = SHORTEST_WAIT_MS
                    sleep(wait)
                    wait = minOf(wait * 2, LONGEST_WAIT_MS)
                }
            } catch (_: InterruptedException) {
                // Asked to stop.
            }
        }
    }

    private inner class Relay : Ears.Listener {
        override fun onWake() = tell { onWake() }
        override fun onListening(on: Boolean) = tell { onListening(on) }
        override fun onAudio(pcm: ShortArray) = tell { onAudio(pcm) }
        override fun onLevel(level: Float) = tell { onLevel(level) }
        override fun onWords(text: String) = tell { onWords(text) }

        private fun tell(what: Client.() -> Unit) {
            main.post { client?.what() }
        }
    }

    companion object {
        private const val TAG = "BennyEars"
        private const val SHORTEST_WAIT_MS = 500L
        private const val LONGEST_WAIT_MS = 30_000L

        /** Debug builds swap this for a file, to test without a microphone. */
        internal var openSource: (Context) -> SoundSource = ::Microphone

        /** Vosk reads its model from files, so it is copied out of the app once. */
        internal fun unpackModel(context: Context): File {
            val folder = File(context.filesDir, BuildConfig.SPEECH_MODEL)
            if (folder.exists()) return folder
            val unfinished = File(context.filesDir, "unpacking").apply { deleteRecursively() }
            copy(context, BuildConfig.SPEECH_MODEL, unfinished)
            check(unfinished.renameTo(folder)) { "could not put the speech model in place" }
            return folder
        }

        private fun copy(context: Context, asset: String, to: File) {
            val inside = context.assets.list(asset).orEmpty()
            if (inside.isNotEmpty()) {
                to.mkdirs()
                inside.forEach { copy(context, "$asset/$it", File(to, it)) }
            } else {
                context.assets.open(asset).use { from -> to.outputStream().use(from::copyTo) }
            }
        }
    }
}
