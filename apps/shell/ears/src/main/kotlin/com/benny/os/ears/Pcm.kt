package com.benny.os.ears

import kotlin.math.log10
import kotlin.math.sqrt

/** Everything is 16 kHz, mono, signed 16-bit. */
const val SAMPLE_RATE = 16_000

/** 40 ms: what the page and the hub receive at a time. */
const val CHUNK_SAMPLES = 640

const val CHUNK_MS = CHUNK_SAMPLES * 1000 / SAMPLE_RATE

fun msToSamples(ms: Int): Int = ms * (SAMPLE_RATE / 1000)

/** Loudness in dB below full scale, ignoring rumble and any constant offset. */
class LevelMeter {
    private var lastIn = 0f
    private var lastOut = 0f

    fun decibels(pcm: ShortArray): Float {
        var sum = 0.0
        for (sample in pcm) {
            // One-pole high-pass at roughly 100 Hz.
            val out = 0.96f * (lastOut + sample - lastIn)
            lastIn = sample.toFloat()
            lastOut = out
            sum += out * out
        }
        val rms = sqrt(sum / pcm.size) / Short.MAX_VALUE
        return (20 * log10(rms.coerceAtLeast(1e-5))).toFloat()
    }

    fun reset() {
        lastIn = 0f
        lastOut = 0f
    }
}

/** Maps loudness to 0..1 for drawing: a quiet room is 0, someone speaking up close is about 1. */
fun levelForDisplay(decibels: Float): Float = ((decibels + 55f) / 40f).coerceIn(0f, 1f)
