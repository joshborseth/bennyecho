package com.benny.os.ears

import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.Test
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model

/**
 * Counts hits and false wakes over folders of 16 kHz WAV files, for tuning. BENNY_CORPUS lists the
 * folders, separated by ":". Prints a line for each and for every surprise; asserts nothing.
 */
class CorpusTest {
    @Test
    fun count() {
        val folders = System.getenv("BENNY_CORPUS").orEmpty().split(":").filter { it.isNotEmpty() }.map(::File)
        assumeTrue(modelFolder != null && folders.isNotEmpty())
        LibVosk.setLogLevel(LogLevel.WARNINGS)
        val model = Model(modelFolder!!.path)
        val conditions = mapOf(
            "quiet room" to { s: FloatArray -> Sound.mix(Sound.atLevel(s, -26.0), Sound.noise(s.size / 16000.0, -62.0)) },
            "far away" to { s: FloatArray -> Sound.mix(Sound.atLevel(s, -38.0), Sound.noise(s.size / 16000.0, -58.0)) },
            "over music" to { s: FloatArray -> Sound.mix(Sound.atLevel(s, -26.0), Sound.music(s.size / 16000.0, -38.0)) },
        ).filterKeys { key -> System.getenv("BENNY_CONDITION")?.let(key::startsWith) ?: true }

        val pool = Executors.newFixedThreadPool(System.getenv("BENNY_THREADS")?.toInt() ?: 6)
        val recognizers = ThreadLocal.withInitial { VoskWakeWord(model) }
        for (folder in folders) for ((name, prepare) in conditions) {
            val files = folder.walk().filter { it.extension == "wav" }.sorted().toList()
            val woken = AtomicInteger()
            val wakes = AtomicInteger()
            val seconds = AtomicInteger()
            val surprises = files.map { file ->
                pool.submit<String?> {
                    val sound = prepare(Sound.join(Sound.silence(1.0), Sound.read(file), Sound.silence(1.5)))
                    val heard = Heard()
                    val ears = Ears(recognizers.get(), NoDictation, heard, Runnable::run)
                    heard.play(ears, sound)
                    ears.forget()
                    seconds.addAndGet(sound.size / SAMPLE_RATE)
                    wakes.addAndGet(heard.wakes)
                    if (heard.wakes > 0) woken.incrementAndGet()
                    file.name.takeIf { (heard.wakes > 0) != file.path.contains("/pos/") }
                }
            }.mapNotNull { it.get() }
            println("${folder.parentFile.name}/${folder.name}, $name: woke for $woken of ${files.size} files, $wakes wakes in ${seconds.get() / 60} min")
            surprises.take(System.getenv("BENNY_SHOW")?.toInt() ?: 60).forEach { println("    $it") }
        }
        pool.shutdown()
    }
}

fun main() = CorpusTest().count()
