package com.benny.os.ears

import java.io.File

/** Runs sound through [Ears] and writes down everything that comes out, with when it happened. */
class Heard : Ears.Listener {
    data class Event(val what: String, val atMs: Int)

    val events = mutableListOf<Event>()
    val audio = mutableListOf<Short>()
    val words = mutableListOf<String>()
    var nowMs = 0
    private var listening = false

    val wakes get() = events.count { it.what == "wake" }

    fun at(what: String) = events.first { it.what == what }.atMs

    override fun onWake() { events += Event("wake", nowMs) }

    override fun onListening(on: Boolean) {
        check(on != listening) { "listening was already $on" }
        listening = on
        events += Event(if (on) "on" else "off", nowMs)
    }

    override fun onAudio(pcm: ShortArray) {
        check(listening) { "sound left the ears while he was not listening" }
        audio += pcm.toList()
    }

    override fun onLevel(level: Float) {
        check(listening && level in 0f..1f)
    }

    override fun onWords(text: String) { words += text }

    fun play(ears: Ears, sound: FloatArray, each: (Int) -> Unit = {}) {
        for (chunk in Sound.chunks(sound)) {
            nowMs += CHUNK_MS
            each(nowMs)
            ears.hear(chunk)
        }
    }
}

object NoDictation : Dictation {
    override fun hear(pcm: ShortArray) = Unit
    override val soFar: String? = null
    override fun finish() = ""
    override fun close() = Unit
}

/** Set by scripts/echo.sh test. */
val modelFolder: File? = System.getenv("BENNY_MODEL")?.let(::File)?.takeIf { it.isDirectory }
