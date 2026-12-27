package com.benny.os

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.os.SystemClock
import android.util.Log
import com.benny.os.ears.CHUNK_SAMPLES
import com.benny.os.ears.SAMPLE_RATE

/** Where the ears get their sound: the microphone, or a file when testing. */
interface SoundSource : AutoCloseable {
    /** Waits until [chunk] is full. False when there is no more. */
    fun read(chunk: ShortArray): Boolean
}

/** The microphone, recording from construction until [close]. Needs the RECORD_AUDIO permission. */
@SuppressLint("MissingPermission")
class Microphone(context: Context) : SoundSource {
    private val record = AudioRecord.Builder()
        .setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
        .setAudioFormat(
            AudioFormat.Builder()
                .setSampleRate(SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .build(),
        )
        // Three seconds of slack for when the processor is busy drawing.
        .setBufferSizeInBytes(3 * SAMPLE_RATE * Short.SIZE_BYTES)
        .build()

    /** Null on an Echo Show 8 with LineageOS 18.1, which has none to offer. */
    private val echoCanceler =
        if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(record.audioSessionId) else null

    /** When Android started handing out silence instead of sound, or 0. */
    @Volatile private var silencedAt = 0L

    private val silencing = object : AudioManager.AudioRecordingCallback() {
        override fun onRecordingConfigChanged(configs: List<AudioRecordingConfiguration>) {
            val silenced = configs.firstOrNull { it.clientAudioSessionId == record.audioSessionId }?.isClientSilenced ?: return
            silencedAt = if (!silenced) 0 else if (silencedAt == 0L) SystemClock.elapsedRealtime() else silencedAt
        }
    }

    init {
        echoCanceler?.enabled = true
        record.registerAudioRecordingCallback(context.mainExecutor, silencing)
        record.startRecording()
        if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            close()
            error("it would not start")
        }
        Log.i(TAG, "microphone open, echo cancellation ${if (echoCanceler?.enabled == true) "on" else "not offered"}")
    }

    override fun read(chunk: ShortArray): Boolean {
        val count = record.read(chunk, 0, CHUNK_SAMPLES)
        check(count == CHUNK_SAMPLES) { "it stopped ($count)" }
        // Another app may have it. Or Android started him as the home app, had not yet noticed that he is
        // on the screen, and will not look again: then only opening it anew helps.
        val since = silencedAt
        check(since == 0L || SystemClock.elapsedRealtime() - since < SILENCED_MS) { "Android is holding it back" }
        return true
    }

    override fun close() {
        record.unregisterAudioRecordingCallback(silencing)
        if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) record.stop()
        echoCanceler?.release()
        record.release()
        Log.i(TAG, "microphone closed")
    }

    private companion object {
        const val TAG = "BennyEars"
        const val SILENCED_MS = 2_000L
    }
}
