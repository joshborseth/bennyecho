package com.benny.os.ears

import com.benny.os.ears.EndOfSpeech.Reason
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class EndOfSpeechTest {
    /** Plays [before] to learn the room, then listens to [sound]. Returns why and when it ended. */
    private fun listen(before: FloatArray, sound: FloatArray, voice: Float? = null, chirpMs: Int = 0): Pair<Reason?, Int> {
        val meter = LevelMeter()
        val loudness = Loudness()
        Sound.chunks(before).forEach { loudness.add(meter.decibels(it)) }
        val end = EndOfSpeech(loudness.typical(0, 50), loudness, voice)
        var ms = 0
        for (chunk in Sound.chunks(sound)) {
            ms += CHUNK_MS
            loudness.add(meter.decibels(chunk))
            end.next(ignore = ms <= chirpMs)?.let { return it to ms }
        }
        return null to ms
    }

    private fun assertEnds(result: Pair<Reason?, Int>, reason: Reason, ms: IntRange) {
        assertEquals(reason, result.first, "ended at ${result.second} ms")
        assertTrue(result.second in ms, "ended at ${result.second} ms, not within $ms")
    }

    @Test
    fun `ends soon after a sentence in a quiet room`() {
        val sound = Sound.mix(Sound.join(Sound.silence(0.4), Sound.babble(2.0, -28.0), Sound.silence(4.0)), Sound.noise(6.4, -65.0))
        assertEnds(listen(Sound.noise(3.0, -65.0), sound), Reason.FINISHED, 3_100..3_400)
    }

    @Test
    fun `ends soon after a sentence next to a fan`() {
        val sound = Sound.mix(Sound.join(Sound.babble(2.0, -24.0), Sound.silence(4.0)), Sound.noise(6.0, -42.0))
        assertEnds(listen(Sound.noise(3.0, -42.0), sound), Reason.FINISHED, 2_700..3_100)
    }

    @Test
    fun `waits through a pause for breath`() {
        val sentence = Sound.join(Sound.babble(1.0, -28.0), Sound.silence(0.6), Sound.babble(1.0, -28.0), Sound.silence(3.0))
        assertEnds(listen(Sound.noise(3.0, -65.0), Sound.mix(sentence, Sound.noise(5.6, -65.0))), Reason.FINISHED, 3_300..3_600)
    }

    @Test
    fun `gives up when nothing is said`() {
        assertEnds(listen(Sound.noise(3.0, -60.0), Sound.noise(9.0, -60.0, seed = 2)), Reason.NOTHING_SAID, 6_000..6_000)
    }

    @Test
    fun `a knock is not a sentence`() {
        val knock = Sound.join(Sound.silence(1.0), Sound.noise(0.08, -20.0), Sound.silence(8.0))
        assertEnds(listen(Sound.noise(3.0, -60.0), Sound.mix(knock, Sound.noise(9.0, -60.0))), Reason.NOTHING_SAID, 6_000..6_000)
    }

    @Test
    fun `ends while music plays`() {
        val sound = Sound.mix(Sound.join(Sound.babble(2.0, -20.0), Sound.silence(5.0)), Sound.music(7.0, -38.0))
        assertEnds(listen(Sound.music(4.0, -38.0), sound, voice = -20f), Reason.FINISHED, 2_700..3_400)
    }

    @Test
    fun `never runs for more than fifteen seconds`() {
        assertEnds(listen(Sound.noise(3.0, -65.0), Sound.babble(20.0, -24.0)), Reason.TOO_LONG, 15_000..15_000)
    }

    @Test
    fun `his own chirp is not a sentence`() {
        val chirp = Sound.join(Sound.babble(0.5, -20.0), Sound.silence(8.0))
        assertEnds(listen(Sound.noise(3.0, -60.0), Sound.mix(chirp, Sound.noise(8.5, -60.0)), chirpMs = 560), Reason.NOTHING_SAID, 6_000..6_000)
    }

    @Test
    fun `someone already talking does not cut them off`() {
        // The seconds before the name were the same person at the same loudness.
        val sound = Sound.mix(Sound.join(Sound.babble(3.0, -26.0), Sound.silence(3.0)), Sound.noise(6.0, -62.0))
        assertEnds(listen(Sound.mix(Sound.babble(3.0, -26.0), Sound.noise(3.0, -62.0)), sound, voice = -26f), Reason.FINISHED, 3_700..4_200)
    }
}
