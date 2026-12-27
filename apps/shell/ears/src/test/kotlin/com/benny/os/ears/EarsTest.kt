package com.benny.os.ears

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class EarsTest {
    /** Hears the name when told to, as if it ended [endedAgoMs] before. */
    private class Told(private val endedAgoMs: Int = 200) : WakeWord {
        var say = false
        var strict: Boolean? = null
        var resets = 0

        override fun hear(pcm: ShortArray, position: Long, strict: Boolean): Long? {
            this.strict = strict
            return if (say) (position + pcm.size - msToSamples(endedAgoMs)).also { say = false } else null
        }

        override fun reset() { resets++ }
        override fun close() = Unit
    }

    private class Script(private val upTo: Int) : Dictation {
        private var chunks = 0
        override var soFar: String? = null
        override fun hear(pcm: ShortArray) { if (++chunks <= upTo) soFar = "word $chunks" }
        override fun finish() = soFar.orEmpty().also { soFar = null; chunks = 0 }
        override fun close() = Unit
    }

    private val name = Told()
    private val heard = Heard()
    private fun ears(dictation: Dictation = NoDictation) = Ears(name, dictation, heard, Runnable::run)
    private val room = Sound.noise(2.0, -60.0)

    private fun pcm(sound: FloatArray) = Sound.chunks(sound).flatMap { it.asSequence() }.toList()

    @Test
    fun `nothing gets out until he is woken`() {
        heard.play(ears(), Sound.mix(Sound.babble(30.0, -20.0), Sound.noise(30.0, -60.0)))
        assertTrue(heard.events.isEmpty() && heard.audio.isEmpty() && heard.words.isEmpty())
    }

    @Test
    fun `sound starts right where his name ended`() {
        val sound = Sound.join(room, Sound.babble(2.0, -24.0), Sound.silence(2.0))
        val wakeAtMs = 3_000
        heard.play(ears(), sound) { if (it == wakeAtMs) name.say = true }
        val said = pcm(sound)
        val from = msToSamples(heard.at("wake") - 200)
        assertEquals(1, heard.wakes)
        assertTrue(heard.at("wake") - wakeAtMs <= CHUNK_MS)
        assertContentEquals(said.subList(from, from + heard.audio.size), heard.audio)
        assertEquals(listOf("wake", "on", "off"), heard.events.map { it.what })
    }

    @Test
    fun `a tap includes the half second before it`() {
        val ears = ears()
        val sound = Sound.join(room, Sound.babble(2.0, -24.0), Sound.silence(2.0))
        heard.play(ears, sound) { if (it == 2_400) ears.startListening() }
        val from = msToSamples(2_400 - Ears.PRE_ROLL_MS)
        assertContentEquals(pcm(sound).subList(from, from + heard.audio.size), heard.audio)
        assertEquals(0, heard.wakes)
    }

    @Test
    fun `muting forgets everything`() {
        val ears = ears()
        heard.play(ears, Sound.babble(3.0, -20.0))
        ears.forget()
        heard.play(ears, Sound.silence(0.2)) { ears.startListening() }
        assertTrue(heard.audio.isNotEmpty() && heard.audio.all { it.toInt() == 0 }, "sound from before the mute got out")
    }

    @Test
    fun `muting in the middle of a sentence ends it and drops the words`() {
        val ears = ears(Script(100))
        heard.play(ears, Sound.join(room, Sound.babble(1.0, -20.0))) { if (it == 2_200) ears.startListening() }
        ears.forget()
        assertEquals(listOf("on", "off"), heard.events.map { it.what })
        assertTrue(heard.words.isEmpty())
    }

    @Test
    fun `can be stopped, and hears his name again afterwards`() {
        val ears = ears(Script(100))
        heard.play(ears, Sound.join(room, Sound.babble(4.0, -24.0))) {
            if (it == 2_200) ears.startListening()
            if (it == 3_000) ears.stopListening()
            if (it == 4_000) name.say = true
        }
        assertEquals(listOf("on", "off", "wake", "on"), heard.events.map { it.what })
        assertEquals(1, heard.words.size)
    }

    @Test
    fun `asks for hey Benny while he is talking`() {
        val ears = ears()
        heard.play(ears, Sound.join(room, Sound.babble(1.0, -20.0)))
        assertEquals(false, name.strict)
        ears.speaking = true
        heard.play(ears, Sound.babble(1.0, -20.0))
        assertEquals(true, name.strict)
        ears.speaking = false
        heard.play(ears, Sound.babble(1.0, -20.0))
        assertEquals(false, name.strict)
    }

    @Test
    fun `a tap right after he spoke leaves his own voice out`() {
        val ears = ears()
        heard.play(ears, room)
        ears.speaking = true
        heard.play(ears, Sound.babble(2.0, -14.0))
        ears.speaking = false
        val after = Sound.join(Sound.noise(0.4, -60.0), Sound.babble(1.0, -26.0), Sound.noise(2.0, -60.0))
        heard.play(ears, after) { if (heard.nowMs == 4_040) ears.startListening() }
        // Tapped 40 ms after he stopped, so that is where it starts, not half a second earlier.
        assertContentEquals(pcm(after).subList(CHUNK_SAMPLES, CHUNK_SAMPLES + heard.audio.size), heard.audio)
        // And its loudness does not stop him from noticing someone quieter.
        assertTrue(heard.at("off") - heard.at("on") in 1_900..2_500, "${heard.events}")
    }

    @Test
    fun `stops when the words run out, even if the room stays loud`() {
        val ears = ears(Script(30))
        heard.play(ears, Sound.babble(12.0, -20.0)) { if (it == 1_000) ears.startListening() }
        assertTrue(heard.at("off") - heard.at("on") in 2_200..3_200, "${heard.events}")
        assertEquals(listOf("word 30"), heard.words)
    }

    @Test
    fun `slow dictation does not cut anyone off`() {
        // Every piece of sound is written down three seconds late.
        val waiting = ArrayDeque<Pair<Int, Runnable>>()
        val ears = Ears(name, Script(100), heard, { waiting += heard.nowMs + 3_000 to it })
        heard.play(ears, Sound.join(room, Sound.babble(6.0, -24.0), Sound.noise(2.0, -60.0))) { now ->
            while (waiting.isNotEmpty() && waiting.first().first <= now) waiting.removeFirst().second.run()
            if (now == 2_000) ears.startListening()
        }
        assertTrue(heard.at("off") in 8_700..9_100, "${heard.events}")
    }

    @Test
    fun `does not bother the recogniser in a quiet room`() {
        heard.play(ears(), Sound.noise(20.0, -66.0))
        assertEquals(null, name.strict)
    }

    @Test
    fun `gives the recogniser one unbroken sound`() {
        val pieces = mutableListOf<Pair<Long, Int>>()
        val record = object : WakeWord {
            override fun hear(pcm: ShortArray, position: Long, strict: Boolean) = null.also { pieces += position to pcm.size }
            override fun reset() = Unit
            override fun close() = Unit
        }
        heard.play(Ears(record, NoDictation, heard, Runnable::run), Sound.join(room, Sound.babble(2.0, -24.0)))
        assertTrue(pieces.size > 10)
        pieces.zipWithNext { (at, size), (next, _) -> assertEquals(at + size, next) }
        assertFalse(pieces.first().first > msToSamples(1_100), "started too late to catch the first word")
    }
}
