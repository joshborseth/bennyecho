package com.benny.os

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.SeekBar
import android.widget.Switch
import android.provider.Settings as AndroidSettings

/** Whether Android opens Benny on boot and on the home gesture. */
fun isHomeApp(context: Context): Boolean {
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    return context.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)
        ?.activityInfo?.packageName == context.packageName
}

class SettingsActivity : Activity() {
    private val settings by lazy { Settings(this) }
    private val hub by lazy { findViewById<EditText>(R.id.hub) }
    private val token by lazy { findViewById<EditText>(R.id.token) }
    private val mute by lazy { findViewById<Switch>(R.id.mute) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.settings)
        hub.setText(settings.hub)
        token.setText(settings.token)
        mute.isChecked = settings.muted

        showBrightness(settings.brightness)
        findViewById<SeekBar>(R.id.brightness).apply {
            progress = (settings.brightness * max).toInt()
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar, value: Int, fromUser: Boolean) {
                    settings.brightness = value.toFloat() / bar.max
                    showBrightness(settings.brightness)
                }

                override fun onStartTrackingTouch(bar: SeekBar) = Unit
                override fun onStopTrackingTouch(bar: SeekBar) = Unit
            })
        }

        findViewById<Button>(R.id.home).setOnClickListener {
            // Only now does Benny appear in Android's list of home apps; the choice itself is made there.
            packageManager.setComponentEnabledSetting(
                ComponentName(this, "$packageName.Home"),
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP,
            )
            startActivity(Intent(AndroidSettings.ACTION_HOME_SETTINGS))
        }
        findViewById<Button>(R.id.android_settings).setOnClickListener {
            startActivity(Intent(AndroidSettings.ACTION_SETTINGS))
        }
        findViewById<Button>(R.id.done).setOnClickListener { finish() }
    }

    override fun onResume() {
        super.onResume()
        findViewById<Button>(R.id.home).setText(if (isHomeApp(this)) R.string.change_home else R.string.become_home)
    }

    override fun onPause() {
        settings.hub = hub.text.toString()
        settings.token = token.text.toString()
        settings.muted = mute.isChecked
        super.onPause()
    }

    private fun showBrightness(level: Float) {
        window.attributes = window.attributes.apply { screenBrightness = level.coerceIn(MainActivity.DIMMEST, 1f) }
    }
}
