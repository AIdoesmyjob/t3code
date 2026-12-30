package TEMPLATE_PACKAGE

import android.webkit.CookieManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.uimanager.ViewManager
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class GatewayLinkedRelayPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(GatewayLinkedRelayModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class GatewayLinkedRelayModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "SkofoLinkedRelay"
  private val preferences get() = context.getSharedPreferences("linked_relay_sessions", 0)

  private fun origin(value: String): okhttp3.HttpUrl {
    val url = value.toHttpUrl()
    require(url.isHttps && url.username.isEmpty() && url.password.isEmpty() &&
      url.encodedPath == "/" && url.query == null && url.fragment == null)
    return url
  }

  @ReactMethod
  fun hasSession(value: String, promise: Promise) {
    try {
      val root = origin(value)
      val name = preferences.getString(root.toString(), null)
      val cookies = CookieManager.getInstance().getCookie(root.newBuilder().encodedPath("/linked/").build().toString()).orEmpty()
      promise.resolve(name != null && cookies.split(';').any { it.trim().startsWith(name + "=") })
    } catch (_: Exception) { promise.resolve(false) }
  }

  @ReactMethod
  fun clearSession(value: String, promise: Promise) {
    try {
      val root = origin(value)
      val name = preferences.getString(root.toString(), null)
      if (name == null) { promise.resolve(null); return }
      context.runOnUiQueueThread {
        val manager = CookieManager.getInstance()
        val linked = root.newBuilder().encodedPath("/linked/").build()
        manager.setCookie(linked.toString(), name + "=; Path=/linked/; Max-Age=0; Secure; HttpOnly") { accepted ->
          if (!accepted) { promise.reject("relay_session_failed", "Could not clear the linked-environment sign-in."); return@setCookie }
          manager.flush()
          preferences.edit().remove(root.toString()).apply()
          promise.resolve(null)
        }
      }
    } catch (_: Exception) { promise.reject("relay_session_failed", "Could not clear the linked-environment sign-in.") }
  }

  @ReactMethod
  fun createSession(value: String, credential: String, promise: Promise) {
    Thread {
      try {
        val root = origin(value)
        require(credential.isNotBlank() && credential.length <= 4096)
        val manager = CookieManager.getInstance()
        // This creates a separate relay session. Forward gateway cookies, never an existing T3
        // session: the browser-session endpoint replaces the T3 session supplied in its Cookie header.
        val gatewayCookies = manager.getCookie(root.toString()).orEmpty().split(';')
          .map { it.trim() }.filter { !it.substringBefore('=').startsWith("t3_session_") }
          .joinToString("; ")
        // Neither redirects nor the response jar may send this one-time code or store a root cookie.
        val client = OkHttpClient.Builder().cookieJar(CookieJar.NO_COOKIES)
          .followRedirects(false).followSslRedirects(false)
          .connectTimeout(10, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build()
        val request = Request.Builder().url(root.newBuilder().encodedPath("/api/auth/browser-session").build())
          .header("Origin", root.toString().removeSuffix("/"))
          .header("Cookie", gatewayCookies)
          .post(JSONObject().put("credential", credential).toString().toRequestBody("application/json".toMediaType())).build()
        client.newCall(request).execute().use { response ->
          if (!response.isSuccessful) throw IllegalStateException("session refused")
          val cookies = response.headers.values("Set-Cookie").mapNotNull { Cookie.parse(root, it) }
            .filter { it.name.startsWith("t3_session_") }
          require(cookies.size == 1)
          val cookie = cookies.single()
          require(cookie.hostOnly && cookie.domain == root.host && cookie.secure && cookie.httpOnly && cookie.path == "/")
          // Restrict the browser session to the relay. Direct native/DPoP connections keep their own auth.
          val linked = root.newBuilder().encodedPath("/linked/").build()
          val restricted = Cookie.Builder().name(cookie.name).value(cookie.value)
            .hostOnlyDomain(cookie.domain).path("/linked/").secure().httpOnly().expiresAt(cookie.expiresAt).build()
          context.runOnUiQueueThread {
            manager.setCookie(linked.toString(), restricted.toString() + "; SameSite=Strict") { accepted ->
              if (accepted) {
                manager.flush()
                preferences.edit().putString(root.toString(), cookie.name).apply()
                promise.resolve(true)
              } else promise.reject("relay_session_failed", "Could not save the linked-environment sign-in.")
            }
          }
        }
      } catch (_: Exception) {
        promise.reject("relay_session_failed", "Could not sign in. Check the pairing code and gateway sign-in.")
      }
    }.start()
  }
}
