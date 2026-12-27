package com.benny.os

import android.content.Context

/** What the settings screen keeps. The token stays in this app's private storage and is never logged. */
class Settings(context: Context) {
    private val store = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var hub: String
        get() = store.getString("hub", "")!!
        set(value) = store.edit().putString("hub", value.trim()).apply()

    var token: String
        get() = store.getString("token", "")!!
        set(value) = store.edit().putString("token", value.trim()).apply()

    var muted: Boolean
        get() = store.getBoolean("muted", false)
        set(value) = store.edit().putBoolean("muted", value).apply()

    var brightness: Float
        get() = store.getFloat("brightness", 1f)
        set(value) = store.edit().putFloat("brightness", value).apply()
}

/** Turns what people type ("homebox", "10.0.0.5:5300") into where the page connects, or "" for nothing. */
fun hubUrl(typed: String): String {
    val address = typed.trim().trimEnd('/').removeSuffix("/link")
    if (address.isEmpty()) return ""
    val scheme = when (address.substringBefore("://", "").lowercase()) {
        "https", "wss" -> "wss"
        else -> "ws"
    }
    val rest = address.substringAfter("://")
    val host = rest.substringBefore('/')
    val hasPort = host.substringAfterLast(']').contains(':')
    // A secure address goes through something that already listens on the usual port.
    return if (hasPort || scheme == "wss") "$scheme://$rest" else "$scheme://$host:5210${rest.removePrefix(host)}"
}
