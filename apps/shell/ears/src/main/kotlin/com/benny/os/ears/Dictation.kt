package com.benny.os.ears

import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer

/** Writes down what is said to him, on the device. Rougher than the hub's, but it works without one. */
interface Dictation : AutoCloseable {
    fun hear(pcm: ShortArray)

    /** What has been said so far; null until there is something. */
    val soFar: String?

    /** Everything that was said, ready for the next time. */
    fun finish(): String
}

class VoskDictation(model: Model) : Dictation {
    private val recognizer = Recognizer(model, SAMPLE_RATE.toFloat())
    private val done = StringBuilder()

    override var soFar: String? = null
        private set

    override fun hear(pcm: ShortArray) {
        if (recognizer.acceptWaveForm(pcm, pcm.size)) add(JSONObject(recognizer.result).optString("text"))
        soFar = "$done ${JSONObject(recognizer.partialResult).optString("partial")}".trim().ifEmpty { null }
    }

    override fun finish(): String {
        add(JSONObject(recognizer.finalResult).optString("text"))
        recognizer.reset()
        soFar = null
        return done.toString().also { done.clear() }
    }

    override fun close() = recognizer.close()

    private fun add(text: String) {
        // On near-silence the small model likes to answer "the" or "huh".
        if (text.isEmpty() || (done.isEmpty() && text in FILLER)) return
        if (done.isNotEmpty()) done.append(' ')
        done.append(text)
    }

    private companion object {
        val FILLER = setOf("the", "huh", "a", "uh", "um")
    }
}
