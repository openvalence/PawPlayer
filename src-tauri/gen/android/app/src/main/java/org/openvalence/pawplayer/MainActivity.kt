package org.openvalence.pawplayer

import android.Manifest
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // the page is always dark, so the status and gesture bars keep light icons in the phone's light mode too
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
  }

  // Full screen (phoneFull in desktop.js): the status and navigation bars go until a swipe from the edge, and a wide video
  // turns the screen sideways. The page can't do it, since Tauri's WebView ends a page's own full screen as it starts.
  inner class Phone {
    @JavascriptInterface
    fun full(on: Boolean, wide: Boolean) = runOnUiThread {
      WindowCompat.getInsetsController(window, window.decorView).run {
        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) hide(WindowInsetsCompat.Type.systemBars()) else show(WindowInsetsCompat.Type.systemBars())
      }
      requestedOrientation = if (on && wide) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }
  }

  // From Android 17 an app needs this permission for any address on the LAN, and Stash and the devices are there. The page
  // may have tried its kept Stash before the answer, so it loads again once the permission is given.
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(Phone(), "PawPhone")
    if (Build.VERSION.SDK_INT < 37 || checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED) return
    requestPermissions(arrayOf(Manifest.permission.ACCESS_LOCAL_NETWORK)) { if (it == true) webView.reload() }
  }
}
