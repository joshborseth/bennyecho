package com.benny.os.ears

import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer

interface WakeWord : AutoCloseable {
    /**
     * Listens to a little more sound, whose first sample is at [position]. Returns the position where his
     * name ended once sure of it, otherwise null. [strict] asks for "hey Benny" rather than just "Benny".
     */
    fun hear(pcm: ShortArray, position: Long, strict: Boolean): Long?

    /** Forgets what came before. Call when there is a gap in the sound. */
    fun reset()
}

/**
 * Finds his name with Vosk, choosing only between his name, words that sound like it, and "something else".
 * Naming the look-alikes is what keeps Jenny, Penny and the others from waking him: each has to lose to
 * "Benny" on its own merits, instead of "Benny" being the closest thing on offer.
 *
 * [scout] follows along and says when it might have been his name. Its running guess is often wrong half
 * way through a word ("ben-eath", "ben-ding"), so [judge] then listens to that moment again as a whole.
 */
class VoskWakeWord(private val model: Model) : WakeWord {
    private val scout = Listening(partial = true)
    private val judge = Listening(partial = false)
    private val recent = AudioRing(CLIP_SAMPLES)

    /** Adds to a position in [recent] to get a position in the microphone's sound. */
    private var offset = 0L
    private var continuing = false
    private var sightings = 0

    override fun hear(pcm: ShortArray, position: Long, strict: Boolean): Long? {
        if (!continuing) {
            offset = position - recent.end
            continuing = true
        }
        recent.write(pcm)
        val seen = scout.hear(pcm).split(' ').contains(NAME)
        sightings = if (seen) sightings + 1 else 0
        if (sightings !in LOOK_AGAIN) return null

        val clipStart = recent.start
        val nameEnded = judge.nameIn(recent.read(clipStart), strict) ?: return null
        return offset + clipStart + nameEnded
    }

    override fun reset() {
        if (!continuing) return
        continuing = false
        sightings = 0
        recent.clear()
        scout.reset()
    }

    override fun close() {
        scout.close()
        judge.close()
    }

    private inner class Listening(partial: Boolean) : AutoCloseable {
        private val recognizer = Recognizer(model, SAMPLE_RATE.toFloat(), GRAMMAR).apply { setWords(!partial) }

        /** Word times count from the first sample this recogniser ever heard. */
        private var heard = 0L

        fun hear(pcm: ShortArray): String =
            if (recognizer.acceptWaveForm(pcm, pcm.size)) JSONObject(recognizer.result).optString("text")
            else JSONObject(recognizer.partialResult).optString("partial")

        /** Samples into [clip] at which his name ended, if it is there, clear, and over. */
        fun nameIn(clip: ShortArray, strict: Boolean): Long? {
            val before = heard
            heard += clip.size
            recognizer.reset()
            recognizer.acceptWaveForm(clip, clip.size)
            val words = JSONObject(recognizer.finalResult).optJSONArray("result") ?: return null
            for (i in words.length() - 1 downTo 0) {
                val word = words.getJSONObject(i)
                if (word.getString("word") != NAME) continue
                val hey = i > 0 && words.getJSONObject(i - 1).getString("word") in GREETINGS
                val ended = (word.getDouble("end") * SAMPLE_RATE).toLong() - before
                val sure = word.getDouble("conf") >= if (hey) SURE_WITH_HEY else SURE
                return ended.takeIf { sure && (hey || !strict) && clip.size - ended >= OVER_SAMPLES }
            }
            return null
        }

        fun reset() = recognizer.reset()

        override fun close() = recognizer.close()
    }

    private companion object {
        const val NAME = "benny"
        val GREETINGS = setOf("hey", "hi", "okay")

        /**
         * "Bernie" is left out on purpose. It is how the model hears many people say Benny, and with no
         * Bernie to choose, they come out right.
         */
        val LOOKALIKES = (
            "jenny kenny penny lenny denny danny annie any many money funny bunny betty " +
                "benji bending benefit bennett beneath bed been ben pen men then henry twenty plenty"
            ).split(' ')

        val GRAMMAR = (GREETINGS + NAME + LOOKALIKES + "[unk]").joinToString(",", "[", "]") { "\"$it\"" }

        // Chosen with CorpusTest; the README has the numbers.

        /** How many times in a row the scout must have his name before the judge is asked, and asked again. */
        val LOOK_AGAIN = setOf(3, 5, 7)
        const val SURE = 0.5
        const val SURE_WITH_HEY = 0.4
        val CLIP_SAMPLES = msToSamples(1_500)

        /** This much must follow the name, or it may be the start of a longer word. */
        val OVER_SAMPLES = msToSamples(200)
    }
}
