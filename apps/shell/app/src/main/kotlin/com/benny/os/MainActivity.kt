package com.benny.os

import android.Manifest
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.KeyEvent
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import org.json.JSONObject

/** Benny, filling the screen. Connects the page to the microphone, the volume keys and the settings. */
class MainActivity : Activity(), EarsService.Client {
    private val main = Handler(Looper.getMainLooper())
    private val settings by lazy { Settings(this) }
    private val audio by lazy { getSystemService(AudioManager::class.java) }
    private var face: Face? = null
    private var ears: EarsService? = null
    private var shown = false
    private var pageAlive = false
    private var pageBrightness = 1f

    /** The hub and token the page was loaded with. */
    private var loadedWith: Pair<String, String>? = null
    private var toldVolume = -1f
    private val volumeKeysDown = mutableSetOf<Int>()

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            ears = (binder as EarsService.Connection).service.also {
                it.client = this@MainActivity
            }
            updateEars()
        }

        override fun onServiceDisconnected(name: ComponentName) {
            ears = null
        }
    }

    private val volumeChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (volume() != toldVolume) tellVolume()
        }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.setDecorFitsSystemWindows(false)

        val root = FrameLayout(this)
        setContentView(root)
        if (Face.isSupported()) {
            toldVolume = volume()
            face = Face(root, ::pageConfig, ::onPageCall, ::onPageAlive)
        } else {
            root.addView(TextView(this).apply {
                text = getString(R.string.old_webview)
                textSize = 28f
                setPadding(64, 64, 64, 64)
            })
        }

        bindService(Intent(this, EarsService::class.java), connection, Context.BIND_AUTO_CREATE)
        registerReceiver(volumeChanges, IntentFilter("android.media.VOLUME_CHANGED_ACTION"))
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 0)
        }
    }

    override fun onStart() {
        super.onStart()
        shown = true
        applyBrightness()
        if (loadedWith != null && loadedWith != settings.hub to settings.token) face?.reload()
        face?.setVisible(true)
        updateEars()
    }

    override fun onStop() {
        shown = false
        updateEars()
        face?.setVisible(false)
        volumeKeysDown.clear()
        main.removeCallbacksAndMessages(null)
        super.onStop()
    }

    override fun onDestroy() {
        unregisterReceiver(volumeChanges)
        ears?.client = null
        unbindService(connection)
        face?.close()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) return
        window.insetsController?.apply {
            systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsets.Type.systemBars())
        }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        ears?.update()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // As the home app there is nothing behind him.
        @Suppress("DEPRECATION")
        if (!isHomeApp(this)) super.onBackPressed()
    }

    // The page.

    private fun pageConfig(): JSONObject {
        loadedWith = settings.hub to settings.token
        return JSONObject()
            .put("hubUrl", hubUrl(settings.hub))
            .put("token", settings.token)
            .put("muted", ears?.muted ?: settings.muted)
            .put("volume", volume().toDouble())
    }

    private fun onPageCall(name: String, value: Any?) {
        when (name) {
            "startListening" -> ears?.startListening() ?: onListening(false)
            "stopListening" -> ears?.stopListening()
            "setSpeaking" -> ears?.setSpeaking(value == true)
            "setMuted" -> ears?.setMuted(value == true)
            "setBrightness" -> (value as? Number)?.let {
                pageBrightness = it.toFloat().coerceIn(0f, 1f)
                applyBrightness()
            }
            "openSettings" -> openSettings()
        }
    }

    private fun onPageAlive(alive: Boolean) {
        pageAlive = alive
        pageBrightness = 1f
        applyBrightness()
        ears?.setSpeaking(false)
        ears?.stopListening()
        updateEars()
        if (alive) {
            // After a reload the bridge still has these from when the page was first opened.
            onMuted(ears?.muted ?: settings.muted)
            tellVolume()
        }
    }

    /** Rule 4: the screen always shows when the microphone is on. No Benny, no microphone. */
    private fun updateEars() {
        ears?.visible = shown && pageAlive
    }

    // What the ears hear.

    override fun onWake() = tell("wake")
    override fun onListening(on: Boolean) = tell("listening") { put("on", on) }
    override fun onLevel(level: Float) = tell("level") { put("value", level.toDouble()) }
    override fun onWords(text: String) = tell("words") { put("text", text) }
    override fun onMuted(on: Boolean) = tell("muted") { put("on", on) }

    override fun onAudio(pcm: ShortArray) {
        face?.sendAudio(pcm)
    }

    private inline fun tell(type: String, more: JSONObject.() -> Unit = {}) {
        face?.send(JSONObject().put("type", type).apply(more))
    }

    // Volume, brightness and settings.

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val direction = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> AudioManager.ADJUST_RAISE
            KeyEvent.KEYCODE_VOLUME_DOWN -> AudioManager.ADJUST_LOWER
            else -> return super.dispatchKeyEvent(event)
        }
        if (event.action == KeyEvent.ACTION_UP) {
            volumeKeysDown -= event.keyCode
            main.removeCallbacksAndMessages(null)
            return true
        }
        volumeKeysDown += event.keyCode
        if (volumeKeysDown.size == 2) {
            // The way in when the page cannot offer one: hold both.
            if (event.repeatCount == 0) main.postDelayed(::openSettings, BOTH_KEYS_MS)
        } else {
            repeat(maxOf(1, audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC) / VOLUME_STEPS)) {
                audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, 0)
            }
            tellVolume()
        }
        return true
    }

    private fun volume() = audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)

    private fun tellVolume() {
        toldVolume = volume()
        tell("volume") { put("value", toldVolume.toDouble()) }
    }

    /**
     * The settings screen says how bright he may be, the page how much of that to use (little at night).
     * Only this window's: Android's own setting stays as it was.
     */
    private fun applyBrightness() {
        val level = settings.brightness * pageBrightness
        window.attributes = window.attributes.apply { screenBrightness = level.coerceIn(DIMMEST, 1f) }
    }

    private fun openSettings() = startActivity(Intent(this, SettingsActivity::class.java))

    companion object {
        /** Zero turns the backlight off, and then nobody can find the way back. */
        const val DIMMEST = 0.02f
        private const val VOLUME_STEPS = 15
        private const val BOTH_KEYS_MS = 1_500L
    }
}
