package com.benny.os.ears

/**
 * Follows how loud the room is, one [CHUNK_MS] step at a time, to tell when someone may be speaking.
 * The room's own noise is the quietest moment of the last few seconds: people pause, fans do not.
 */
class Loudness {
    private val history = FloatArray(HISTORY) { SILENCE }
    private var count = 0L

    fun add(decibels: Float) {
        history[(count++ % HISTORY).toInt()] = decibels
    }

    val now: Float get() = back(0)

    /** The room without anyone speaking. */
    val floor: Float
        get() {
            val held = minOf(count, HISTORY.toLong()).toInt()
            if (held == 0) return SILENCE
            return history.copyOf(held).apply { sort() }[held / 20]
        }

    /** True when it is worth asking whether this is his name. Errs on the side of yes. */
    val maybeSpeech: Boolean get() = now > maxOf(floor + 6f, QUIET)

    /** The middle loudness of [chunks] chunks that ended [ago] chunks ago. */
    fun typical(ago: Int, chunks: Int): Float {
        val held = minOf(count, HISTORY.toLong()).toInt()
        val from = ago.coerceIn(0, held)
        val until = (ago + chunks).coerceIn(from, held)
        if (from == until) return floor
        return FloatArray(until - from) { back(from + it) }.apply { sort() }[(until - from) / 2]
    }

    fun reset() {
        count = 0
    }

    private fun back(chunks: Int): Float =
        if (count <= chunks) SILENCE else history[((count - 1 - chunks) % HISTORY).toInt()]

    private companion object {
        const val HISTORY = 5000 / CHUNK_MS
        const val SILENCE = -100f

        /** Below this nobody is talking to him, whatever the room is doing. */
        const val QUIET = -62f
    }
}
