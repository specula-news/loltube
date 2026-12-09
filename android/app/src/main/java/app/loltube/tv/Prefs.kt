package app.loltube.tv

import android.content.Context
import android.content.SharedPreferences

/**
 * The few settings the app itself needs before YouTube loads (everything else lives in
 * Loltube's own settings inside the page). Loltube's Settings page edits these through the bridge.
 */
class Prefs(context: Context, private val isTv: Boolean) {
	private val sp: SharedPreferences = context.getSharedPreferences("loltube", Context.MODE_PRIVATE)

	/** Copies of the page's sign-in and settings (see platform.js keptGet / keptSet): written to disk at once. */
	private val keptStore: SharedPreferences = context.getSharedPreferences("loltube_kept", Context.MODE_PRIVATE)

	fun kept(key: String): String? = keptStore.getString(key, null)

	fun keep(key: String, value: String?) {
		val e = keptStore.edit()
		if (value == null) e.remove(key) else e.putString(key, value)
		e.commit() // not apply(): a TV may kill the app right after signing in
	}

	/** "4k" (YouTube offers 4K), "hd" (lays YouTube out as 1080p) or "device" (the screen as it is). */
	var viewport: String
		get() = sp.getString(KEY_VIEWPORT, null) ?: if (isTv) "4k" else "device"
		set(v) = sp.edit().putString(KEY_VIEWPORT, v).apply()

	/** Which TV YouTube thinks it talks to: "default", "tizen" or "webos". */
	var userAgent: String
		get() = sp.getString(KEY_UA, null) ?: "default"
		set(v) = sp.edit().putString(KEY_UA, v).apply()

	/** "auto", "landscape" or "portrait". */
	var orientation: String
		get() = sp.getString(KEY_ORIENTATION, null) ?: "auto"
		set(v) = sp.edit().putString(KEY_ORIENTATION, v).apply()

	var autoUpdate: Boolean
		get() = sp.getBoolean(KEY_AUTO_UPDATE, true)
		set(v) = sp.edit().putBoolean(KEY_AUTO_UPDATE, v).apply()

	/**
	 * Your Li'Server's address for updates ("" = the one Lolflix uses, see [UpdateServer]). Only the app's own
	 * dialog changes it (Bridge.editUpdateServer), never the page: it is not one of the keys [set] takes.
	 */
	var updateServer: String
		get() = sp.getString(KEY_UPDATE_SERVER, null) ?: ""
		set(v) = sp.edit().putString(KEY_UPDATE_SERVER, v.trim()).apply()

	/** Sets one value coming from the page; false when the key is unknown. */
	fun set(key: String, value: Any?): Boolean {
		when (key) {
			KEY_VIEWPORT -> viewport = value?.toString() ?: "4k"
			KEY_UA -> userAgent = value?.toString() ?: "default"
			KEY_ORIENTATION -> orientation = value?.toString() ?: "auto"
			KEY_AUTO_UPDATE -> autoUpdate = value == true || value?.toString() == "true"
			else -> return false
		}
		return true
	}

	/** For this session only (the device test tries several): a key below or a whole user agent. */
	var override: String? = null

	fun userAgentString(): String {
		val key = override ?: userAgent
		if (key.startsWith("Mozilla/")) return key
		return when (key) {
			// Samsung's TV browser (Chromium inside), where TizenTube runs.
			"tizen" -> "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36"
			"tizen-old" -> "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/6.0 TV Safari/538.1"
			"webos" -> "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager"
			"ps4" -> "Mozilla/5.0 (PS4; Leanback Shell) Gecko/20100101 Firefox/65.0 LeanbackShell/01.00.01.75 Sony PS4/ (PS4, , no, CH)"
			// A living-room "Cobalt" device: YouTube's TV interface, with 4K offered.
			else -> "Mozilla/5.0 Cobalt/25 (Sony, PS4, Wired)"
		}
	}

	companion object {
		const val KEY_VIEWPORT = "viewport"
		const val KEY_UA = "userAgent"
		const val KEY_ORIENTATION = "orientation"
		const val KEY_AUTO_UPDATE = "autoUpdate"
		const val KEY_UPDATE_SERVER = "updateServer"
	}
}
