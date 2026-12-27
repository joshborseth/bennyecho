package com.benny.os

import android.app.Activity
import android.app.Instrumentation
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import com.benny.os.ears.CHUNK_MS
import com.benny.os.ears.CHUNK_SAMPLES
import com.benny.os.ears.Dictation
import com.benny.os.ears.Ears
import com.benny.os.ears.SAMPLE_RATE
import com.benny.os.ears.VoskDictation
import com.benny.os.ears.VoskWakeWord
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.vosk.Model

/** Debug builds only: the ears without a microphone. scripts/echo.sh wakes uses both. */

/** 16 kHz mono WAV, with quiet before and after. */
private fun chunks(file: File): List<ShortArray> {
    val pcm = ByteBuffer.wrap(file.readBytes()).order(ByteOrder.LITTLE_ENDIAN).apply { position(44) }.asShortBuffer()
    val sound = ShortArray(pcm.remaining()).also(pcm::get)
    val hush = java.util.Random(1)
    val all = ShortArray(2 * SAMPLE_RATE + sound.size + 3 * SAMPLE_RATE) {
        val said = sound.getOrElse(it - 2 * SAMPLE_RATE) { 0 }
        (said + hush.nextGaussian() * 20).toInt().coerceIn(-32768, 32767).toShort()
    }
    return all.toList().chunked(CHUNK_SAMPLES).filter { it.size == CHUNK_SAMPLES }.map { it.toShortArray() }
}

/**
 * Plays a file into the running app at normal speed in place of the microphone, which stays closed until
 * the app restarts: adb shell am broadcast -n com.benny.os/.PlayFileReceiver -e file /data/local/tmp/x.wav
 */
class PlayFileReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val file = intent.getStringExtra("file")
        next = if (file == null) emptyList() else chunks(File(file))
        EarsService.openSource = { FileSource }
    }

    private object FileSource : SoundSource {
        private var due = 0L

        override fun read(chunk: ShortArray): Boolean {
            due = maxOf(due + CHUNK_MS, SystemClock.elapsedRealtime() - 1_000)
            SystemClock.sleep((due - SystemClock.elapsedRealtime()).coerceAtLeast(0))
            val now = next.firstOrNull()
            if (now == null) chunk.fill(0) else now.copyInto(chunk)
            next = next.drop(1)
            return true
        }

        override fun close() = Unit
    }

    private companion object {
        @Volatile var next: List<ShortArray> = emptyList()
    }
}

/**
 * Counts wakes over a folder of files, as fast as the processor can:
 * adb shell am instrument -w -e folder /data/local/tmp/wakes com.benny.os/.CountWakes
 */
class CountWakes : Instrumentation() {
    private lateinit var folder: File

    override fun onCreate(arguments: Bundle) {
        folder = File(arguments.getString("folder")!!)
        start()
    }

    override fun onStart() {
        val report = StringBuilder("\n")
        val loadStarted = SystemClock.elapsedRealtime()
        val model = Model(EarsService.unpackModel(targetContext).path)
        report.append("model ready in ${SystemClock.elapsedRealtime() - loadStarted} ms\n")
        for (group in folder.listFiles().orEmpty().filter { it.isDirectory }.sorted()) {
            val files = group.listFiles().orEmpty().filter { it.extension == "wav" }.sorted()
            val woke = mutableListOf<String>()
            var heardMs = 0L
            val started = SystemClock.elapsedRealtime()
            for (file in files) {
                var wakes = 0
                val ears = Ears(VoskWakeWord(model), Silent, object : Ears.Listener {
                    override fun onWake() { wakes++ }
                    override fun onListening(on: Boolean) = Unit
                    override fun onAudio(pcm: ShortArray) = Unit
                    override fun onLevel(level: Float) = Unit
                    override fun onWords(text: String) = Unit
                }, Runnable::run)
                for (chunk in chunks(file)) {
                    ears.hear(chunk)
                    heardMs += CHUNK_MS
                }
                if (wakes > 0) woke += file.name
            }
            val tookMs = SystemClock.elapsedRealtime() - started
            report.append("${group.name}: woke for ${woke.size} of ${files.size}, ${heardMs / 1000} s of sound in ${tookMs / 1000.0} s\n")
        }
        val dictation = VoskDictation(model)
        folder.walk().filter { it.name.contains("command") }.take(3).forEach { file ->
            val sound = chunks(file)
            val started = SystemClock.elapsedRealtime()
            sound.forEach(dictation::hear)
            val words = dictation.finish()
            report.append("dictation: \"$words\", ${sound.size * CHUNK_MS} ms of sound in ${SystemClock.elapsedRealtime() - started} ms\n")
        }
        finish(Activity.RESULT_OK, Bundle().apply { putString(REPORT_KEY_STREAMRESULT, report.toString()) })
    }

    private object Silent : Dictation {
        override fun hear(pcm: ShortArray) = Unit
        override val soFar: String? = null
        override fun finish() = ""
        override fun close() = Unit
    }
}
