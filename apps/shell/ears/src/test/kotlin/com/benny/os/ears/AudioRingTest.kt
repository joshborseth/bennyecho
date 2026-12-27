package com.benny.os.ears

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals

class AudioRingTest {
    private fun numbers(from: Int, until: Int) = ShortArray(until - from) { (from + it).toShort() }

    @Test
    fun `keeps only the newest sound`() {
        val ring = AudioRing(100)
        ring.write(numbers(0, 70))
        ring.write(numbers(70, 250))
        assertEquals(150L to 250L, ring.start to ring.end)
        assertContentEquals(numbers(150, 250), ring.read(0))
        assertContentEquals(numbers(200, 210), ring.read(200, 210))
        assertContentEquals(ShortArray(0), ring.read(400))
    }

    @Test
    fun `forgets when cleared`() {
        val ring = AudioRing(100)
        ring.write(numbers(0, 80))
        ring.clear()
        assertContentEquals(ShortArray(0), ring.read(0))
        ring.write(numbers(1, 11))
        assertContentEquals(numbers(1, 11), ring.read(0))
    }
}
