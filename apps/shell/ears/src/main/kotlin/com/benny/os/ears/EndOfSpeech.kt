package com.benny.os.ears

/**
 * Decides when someone has finished talking to him.
 *
 * [background] is how loud it was before they started (music, a fan). They count as speaking when they
 * are clearly above it, and as finished after [SILENCE_MS] back near it. If the background is as loud as
 * they are this never fires, and [Dictation] running out of words or [LONGEST_MS] ends it instead.
 *
 * [voice] is how loud they were when they said his name, if they did.
 */
class EndOfSpeech(private val background: Float, private val loudness: Loudness, voice: Float? = null) {
    enum class Reason { FINISHED, NOTHING_SAID, TOO_LONG }

    private var elapsedMs = 0
    private var quietMs = 0
    private var voicedMs = 0
    private var loudest = voice ?: (background + 17f)

    val started: Boolean get() = voicedMs >= STARTED_MS

    /**
     * Call once per chunk, after it has been added to the [Loudness]. While [ignore] is set the sound is
     * his own (a chirp to say he heard), so it counts neither as speech nor as silence.
     */
    fun next(ignore: Boolean = false): Reason? {
        elapsedMs += CHUNK_MS
        if (ignore) return if (elapsedMs >= LONGEST_MS) Reason.TOO_LONG else null
        val now = loudness.now
        // Fades slowly, so one door slam does not make everything after it look like silence.
        loudest = maxOf(now, loudest - 0.1f)

        // Someone who was already talking makes the background look loud: never ask for more than
        // 12 dB below their own voice.
        val speaking = now > maxOf(loudness.floor + 8f, minOf(background + 5f, loudest - 12f), -58f)
        if (speaking) {
            voicedMs += CHUNK_MS
            quietMs = 0
        } else {
            quietMs += CHUNK_MS
            if (!started && quietMs >= SHORT_NOISE_MS) voicedMs = 0
        }

        return when {
            started && quietMs >= SILENCE_MS -> Reason.FINISHED
            !started && elapsedMs >= PATIENCE_MS -> Reason.NOTHING_SAID
            elapsedMs >= LONGEST_MS -> Reason.TOO_LONG
            else -> null
        }
    }

    companion object {
        const val STARTED_MS = 160
        const val SHORT_NOISE_MS = 240
        const val SILENCE_MS = 800
        const val PATIENCE_MS = 6_000
        const val LONGEST_MS = 15_000
    }
}
