package com.benny.os.ears

/**
 * The last few seconds of sound, in memory only. Samples are addressed by their position since the
 * microphone was opened, so different parts of the pipeline can talk about the same moment.
 */
class AudioRing(private val capacity: Int) {
    private val samples = ShortArray(capacity)

    /** Position just after the newest sample. */
    var end = 0L
        private set

    val start: Long get() = maxOf(cleared, end - capacity)

    private var cleared = 0L

    fun write(pcm: ShortArray) {
        for (sample in pcm) samples[(end++ % capacity).toInt()] = sample
    }

    /** Copies from [from] (or the oldest sample still held) up to [until]. */
    fun read(from: Long, until: Long = end): ShortArray {
        val first = from.coerceIn(start, end)
        val last = until.coerceIn(first, end)
        return ShortArray((last - first).toInt()) { samples[((first + it) % capacity).toInt()] }
    }

    fun clear() {
        samples.fill(0)
        cleared = end
    }
}
