package com.benny.os

import kotlin.test.Test
import kotlin.test.assertEquals

class SettingsTest {
    @Test
    fun `understands the ways people write an address`() {
        val expected = mapOf(
            "" to "",
            "  " to "",
            "homebox" to "ws://homebox:5210",
            " 10.0.0.5 " to "ws://10.0.0.5:5210",
            "10.0.0.5:5300" to "ws://10.0.0.5:5300",
            "http://homebox" to "ws://homebox:5210",
            "ws://homebox:5210/link" to "ws://homebox:5210",
            "ws://homebox:5210/" to "ws://homebox:5210",
            "https://homebox.example.net" to "wss://homebox.example.net",
            "wss://homebox.example.net/benny/link" to "wss://homebox.example.net/benny",
            "[fd00::5]" to "ws://[fd00::5]:5210",
            "[fd00::5]:5300" to "ws://[fd00::5]:5300",
        )
        assertEquals(expected, expected.mapValues { hubUrl(it.key) })
    }
}
