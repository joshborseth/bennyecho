package com.benny.os

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONObject

/**
 * The web page that is Benny, in [container]. Replaces itself when its renderer dies.
 *
 * Messages in both directions go through one WebMessageListener object that only the bundled page can
 * see (assets/bridge.js wraps it as window.BennyDevice). Sharing one channel keeps sound and events in
 * order: "listening" always arrives before the first piece of sound. Use from the main thread.
 */
class Face(
    private val container: ViewGroup,
    /** hubUrl, token, muted and volume, read each time the page loads. */
    private val config: () -> JSONObject,
    /** The page called one of its BennyDevice methods. */
    private val onCall: (name: String, value: Any?) -> Unit,
    /**
     * The page has started, or is gone. Either way nothing it asked for before still counts. It can also
     * start again by itself, without having gone.
     */
    private val onAlive: (Boolean) -> Unit,
) {
    private val context: Context = container.context
    private val main = Handler(Looper.getMainLooper())
    private val binary = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
    private var view: WebView? = null
    private var page: JavaScriptReplyProxy? = null
    private var visible = false
    private var closed = false
    private var crashes = 0
    private var loadedAt = 0L

    fun send(event: JSONObject) {
        page?.postMessage(event.toString())
    }

    fun sendAudio(pcm: ShortArray) {
        val page = page ?: return
        val bytes = ByteBuffer.allocate(pcm.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        bytes.asShortBuffer().put(pcm)
        if (binary) {
            page.postMessage(bytes.array())
        } else {
            val base64 = Base64.encodeToString(bytes.array(), Base64.NO_WRAP)
            page.postMessage(JSONObject().put("type", "audio").put("base64", base64).toString())
        }
    }

    /** Stops drawing while something else is on the screen. */
    fun setVisible(on: Boolean) {
        visible = on
        if (on) {
            open()
            view?.onResume()
        } else {
            view?.onPause()
        }
    }

    /** Starts over, with fresh [config]. */
    fun reload() {
        close(view)
        if (visible) open()
    }

    fun close() {
        closed = true
        main.removeCallbacksAndMessages(null)
        close(view)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open() {
        if (closed || view != null) return
        val view = WebView(context)
        this.view = view
        view.setBackgroundColor(context.getColor(R.color.cream))
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        view.overScrollMode = WebView.OVER_SCROLL_NEVER
        view.isLongClickable = false
        view.setOnLongClickListener { true }
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            // The page is https, for the browser features that need it; the hub is plain ws:// at home.
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            allowFileAccess = false
            allowContentAccess = false
            textZoom = 100
            // The page is laid out 1280 wide, one for each of the Echo's pixels. Android would otherwise give
            // it 961 larger ones.
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
        }
        view.webViewClient = Client()
        view.webChromeClient = Console
        WebViewCompat.addWebMessageListener(view, "BennyNative", ORIGINS) { _, message, _, isMainFrame, reply ->
            if (isMainFrame && view === this.view) receive(message, reply)
        }
        // The file starts with a comment, so the function needs a line of its own.
        val bridge = context.assets.open("bridge.js").bufferedReader().use { it.readText() }
        WebViewCompat.addDocumentStartJavaScript(view, "(\n$bridge\n)(${config()})", ORIGINS)

        container.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        loadedAt = SystemClock.elapsedRealtime()
        view.loadUrl("$ORIGIN/index.html")
    }

    private fun receive(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        val call = JSONObject(message.data ?: return)
        val name = call.getString("name")
        if (name == "hello") {
            page = reply
            onAlive(true)
        } else {
            onCall(name, call.opt("value"))
        }
    }

    private fun close(old: WebView?) {
        if (old == null) return
        view = null
        page = null
        onAlive(false)
        container.removeView(old)
        old.destroy()
    }

    private inner class Client : WebViewClient() {
        private val files = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(context).let { assets ->
                WebViewAssetLoader.PathHandler { path -> assets.handle("face/$path") }
            })
            .build()

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = files.shouldInterceptRequest(request.url)

        // There is nowhere else to go, and no way back.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val stays = request.url.toString().startsWith("$ORIGIN/")
            if (!stays) Log.w(TAG, "the page tried to leave for another site")
            return !stays
        }

        override fun onRenderProcessGone(gone: WebView, detail: RenderProcessGoneDetail): Boolean {
            // A page that dies as soon as it loads should not take the rest of the Echo with it.
            crashes = if (SystemClock.elapsedRealtime() - loadedAt < 60_000) crashes + 1 else 0
            val wait = if (crashes <= 1) 0L else minOf(60_000L, 1_000L shl minOf(crashes - 2, 6))
            Log.w(TAG, "renderer ${if (detail.didCrash()) "crashed" else "was killed"}, starting again in $wait ms")
            if (gone === view) {
                close(gone)
                // Off the screen it was probably killed for its memory, so leave that free until he is back.
                main.postDelayed({ if (visible) open() }, wait)
            } else {
                gone.destroy()
            }
            return true
        }
    }

    private object Console : WebChromeClient() {
        override fun onConsoleMessage(message: ConsoleMessage): Boolean {
            // Problems only: anything else the page prints could be what somebody said.
            if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                Log.w(TAG, "page: ${message.message()} (${Uri.parse(message.sourceId()).lastPathSegment}:${message.lineNumber()})")
            }
            return true
        }
    }

    companion object {
        private const val TAG = "BennyFace"
        private const val ORIGIN = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}"
        private val ORIGINS = setOf(ORIGIN)

        fun isSupported() = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    }
}
