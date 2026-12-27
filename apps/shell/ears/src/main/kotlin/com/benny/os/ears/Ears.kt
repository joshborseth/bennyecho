package com.benny.os.ears

import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicReference

/**
 * Turns the microphone into "he heard his name", then the sentence that follows, then "they finished".
 *
 * Feed it one chunk at a time from one thread with [hear]. Until he is woken, sound stays in a two-second
 * ring in memory and goes nowhere; only [Listener.onAudio] ever hands any out, and only between
 * [Listener.onListening] true and false.
 */
class Ears(
    private val wakeWord: WakeWord,
    private val dictation: Dictation,
    private val listener: Listener,
    /** Runs [dictation], one task at a time, so it can never hold up the sound itself. */
    private val dictationThread: Executor,
) : AutoCloseable {
    /** Everything but [onWords] arrives on the thread that calls [hear]. */
    interface Listener {
        fun onWake()
        fun onListening(on: Boolean)
        fun onAudio(pcm: ShortArray)
        fun onLevel(level: Float)
        fun onWords(text: String)
    }

    private enum class Request { START, STOP }

    /** True while he is making sound himself. */
    @Volatile var speaking = false

    private val request = AtomicReference<Request?>()

    private val meter = LevelMeter()
    private val ring = AudioRing(msToSamples(RING_MS))
    private val loudness = Loudness()

    private var turn: Turn? = null

    /** Position up to which [wakeWord] has listened, or null while the room is quiet. */
    private var attentive: Long? = null
    private var quietMs = 0
    private var spokeUntil = 0L

    fun startListening() {
        request.set(Request.START)
    }

    fun stopListening() {
        request.set(Request.STOP)
    }

    fun hear(chunk: ShortArray) {
        require(chunk.size == CHUNK_SAMPLES)
        ring.write(chunk)
        val decibels = meter.decibels(chunk)
        val speaking = speaking
        // His own voice says nothing about how loud the room is.
        if (speaking) spokeUntil = ring.end + msToSamples(ECHO_MS) else loudness.add(decibels)

        when (request.getAndSet(null)) {
            Request.START -> if (turn == null) {
                // People start talking as they tap, but leave out the end of his own sentence.
                val from = maxOf(ring.end - msToSamples(PRE_ROLL_MS), minOf(spokeUntil, ring.end))
                startTurn(from, loudness.typical(0, BACKGROUND_CHUNKS), null)
            }
            Request.STOP -> endTurn()
            null -> Unit
        }

        val current = turn
        if (current == null) {
            listenForName(speaking)
        } else {
            listener.onLevel(levelForDisplay(decibels))
            current.send()
            if (current.end.next(ignore = speaking) != null || current.outOfWords) endTurn()
        }
    }

    /** Drops everything he remembers hearing. Call when the microphone closes. */
    fun forget() {
        endTurn(keepWords = false)
        request.set(null)
        ring.clear()
        meter.reset()
        loudness.reset()
        stopAttending()
    }

    /** Frees the recognisers. Nothing may call [hear] any more, and [dictationThread] must be idle. */
    override fun close() {
        wakeWord.close()
        dictation.close()
    }

    private fun listenForName(speaking: Boolean) {
        if (speaking || loudness.maybeSpeech) {
            quietMs = 0
            // Go back for the start of the word, and for some of the room to compare it with.
            if (attentive == null) attentive = maxOf(ring.start, ring.end - msToSamples(LEAD_IN_MS))
        } else {
            quietMs += CHUNK_MS
        }
        var position = attentive ?: return

        val strict = speaking || ring.end < spokeUntil
        while (ring.end - position >= STEP_SAMPLES) {
            val nameEnded = wakeWord.hear(ring.read(position, position + STEP_SAMPLES), position, strict)
            position += STEP_SAMPLES
            attentive = position
            if (nameEnded != null) {
                val ago = ((ring.end - nameEnded) / CHUNK_SAMPLES).toInt().coerceAtLeast(0)
                val voice = loudness.typical(ago, NAME_CHUNKS)
                val background = loudness.typical(ago + NAME_CHUNKS, BACKGROUND_CHUNKS)
                listener.onWake()
                startTurn(nameEnded, background, voice)
                return
            }
        }
        if (quietMs >= LOSE_INTEREST_MS) stopAttending()
    }

    private fun stopAttending() {
        attentive = null
        quietMs = 0
        wakeWord.reset()
    }

    private fun startTurn(from: Long, background: Float, voice: Float?) {
        stopAttending()
        turn = Turn(from, EndOfSpeech(background, loudness, voice))
        listener.onListening(true)
    }

    private fun endTurn(keepWords: Boolean = true) {
        if (turn == null) return
        turn = null
        listener.onListening(false)
        dictationThread.execute {
            val words = dictation.finish()
            if (keepWords && words.isNotEmpty()) listener.onWords(words)
        }
    }

    private inner class Turn(private var sent: Long, val end: EndOfSpeech) {
        /**
         * Someone spoke and has said nothing new for a while, even if the room is still loud. Measured in
         * sound that [dictation] has got to, which on a busy Echo can be behind what has been said.
         */
        @Volatile var outOfWords = false
            private set

        private var words: String? = null
        private var newestWord = 0L

        fun send() {
            while (ring.end - sent >= CHUNK_SAMPLES) {
                val pcm = ring.read(sent, sent + CHUNK_SAMPLES)
                sent += CHUNK_SAMPLES
                val position = sent
                listener.onAudio(pcm)
                dictationThread.execute {
                    dictation.hear(pcm)
                    val soFar = dictation.soFar
                    if (soFar != words) {
                        newestWord = position
                        words = soFar
                    }
                    outOfWords = words != null && position - newestWord > msToSamples(OUT_OF_WORDS_MS)
                }
            }
        }
    }

    companion object {
        const val PRE_ROLL_MS = 500
        private const val RING_MS = 2_000
        private const val LEAD_IN_MS = 1_000
        private const val LOSE_INTEREST_MS = 1_000
        private const val OUT_OF_WORDS_MS = 1_600

        /** How long his own voice hangs in the room after the page says he is done. */
        private const val ECHO_MS = 200
        private const val STEP_SAMPLES = 2 * CHUNK_SAMPLES
        private const val NAME_CHUNKS = 400 / CHUNK_MS
        private const val BACKGROUND_CHUNKS = 2_000 / CHUNK_MS
    }
}
