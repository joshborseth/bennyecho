package com.benny.os.ears

import java.io.File
import java.util.Random
import javax.sound.sampled.AudioSystem
import kotlin.math.PI
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sin

/** Generated sound for the tests. Nothing here was ever recorded in a room. */
object Sound {
    fun samples(seconds: Double) = (seconds * SAMPLE_RATE).toInt()

    fun silence(seconds: Double) = FloatArray(samples(seconds))

    /** White noise at [decibels] below full scale. */
    fun noise(seconds: Double, decibels: Double, seed: Long = 1): FloatArray {
        val random = Random(seed)
        val scale = 10.0.pow(decibels / 20)
        return FloatArray(samples(seconds)) { (random.nextGaussian() * scale).toFloat() }
    }

    /** Something shaped like talking: a buzzing voice in four syllables a second. */
    fun babble(seconds: Double, decibels: Double): FloatArray {
        val scale = 10.0.pow(decibels / 20) * 2
        return FloatArray(samples(seconds)) {
            val t = it.toDouble() / SAMPLE_RATE
            val voice = (1..8).sumOf { h -> sin(2 * PI * 140 * h * t) / h }
            val syllable = maxOf(0.0, sin(2 * PI * 2 * t)).let { s -> maxOf(s, maxOf(0.0, -sin(2 * PI * 2 * t))) }
            (voice * syllable * scale).toFloat()
        }
    }

    /** Chords with a beat, never silent. */
    fun music(seconds: Double, decibels: Double): FloatArray {
        val scale = 10.0.pow(decibels / 20)
        val chords = listOf(listOf(220.0, 277.2, 329.6), listOf(196.0, 246.9, 293.7), listOf(174.6, 220.0, 261.6))
        return FloatArray(samples(seconds)) {
            val t = it.toDouble() / SAMPLE_RATE
            val chord = chords[(t / 2).toInt() % chords.size]
            val beat = 0.6 + 0.4 * (1 - (t * 2) % 1.0)
            (chord.sumOf { f -> sin(2 * PI * f * t) + 0.4 * sin(4 * PI * f * t) } * 0.7 * beat * scale).toFloat()
        }
    }

    fun join(vararg parts: FloatArray) = parts.fold(FloatArray(0)) { all, part -> all + part }

    fun mix(a: FloatArray, b: FloatArray) = FloatArray(maxOf(a.size, b.size)) {
        a.getOrElse(it) { 0f } + b.getOrElse(it) { 0f }
    }

    fun gain(sound: FloatArray, decibels: Double): FloatArray {
        val scale = 10.0.pow(decibels / 20).toFloat()
        return FloatArray(sound.size) { sound[it] * scale }
    }

    /** Makes a sound's loudest stretches sit at [decibels]. */
    fun atLevel(sound: FloatArray, decibels: Double): FloatArray {
        val frames = (0..sound.size - CHUNK_SAMPLES step CHUNK_SAMPLES).map { from ->
            var sum = 0.0
            for (i in from until from + CHUNK_SAMPLES) sum += sound[i] * sound[i]
            10 * log10(sum / CHUNK_SAMPLES + 1e-18)
        }
        return gain(sound, decibels - frames.sorted()[frames.size * 9 / 10])
    }

    /** Whole chunks only, made as they are asked for. */
    fun chunks(sound: FloatArray): Sequence<ShortArray> = (0..sound.size - CHUNK_SAMPLES step CHUNK_SAMPLES).asSequence()
        .map { from -> ShortArray(CHUNK_SAMPLES) { (sound[from + it].coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort() } }

    fun read(file: File): FloatArray = AudioSystem.getAudioInputStream(file).use { stream ->
        require(stream.format.sampleRate.toInt() == SAMPLE_RATE && stream.format.channels == 1) { "$file is not 16 kHz mono" }
        val bytes = stream.readBytes()
        FloatArray(bytes.size / 2) { ((bytes[2 * it + 1].toInt() shl 8) or (bytes[2 * it].toInt() and 0xff)) / 32768f }
    }
}
