package app.loltube.tv

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.InputType
import android.view.KeyEvent
import android.util.Base64
import android.webkit.JavascriptInterface
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * The page's door to the app (window.LoltubeAndroid). The page calls
 *   LoltubeAndroid.call(id, method, argsJson)
 * and gets its answer through window.__loltubeBridge.resolve(id, ok, resultJson).
 */
class Bridge(private val activity: MainActivity) {
	private val pool = Executors.newFixedThreadPool(4)

	@JavascriptInterface
	fun call(id: Int, method: String, args: String) {
		val a = try {
			JSONObject(args)
		} catch (e: Exception) {
			JSONObject()
		}
		pool.execute {
			try {
				val result = handle(method, a)
				resolve(id, true, result)
			} catch (e: Exception) {
				resolve(id, false, JSONObject().put("message", e.message ?: e.javaClass.simpleName))
			}
		}
	}

	/** The page's sign-in and settings, kept by the app as well (only Loltube's own keys). */
	@JavascriptInterface
	fun kept(key: String?): String? =
		if (key != null && key.startsWith("loltube-")) activity.prefs.kept(key) else null

	@JavascriptInterface
	fun keep(key: String?, value: String?) {
		if (key != null && key.startsWith("loltube-") && key.length <= 64 && (value == null || value.length <= 2_000_000)) {
			activity.prefs.keep(key, value)
		}
	}

	private fun resolve(id: Int, ok: Boolean, result: Any?) {
		val json = when (result) {
			null -> "null"
			is JSONObject, is JSONArray -> result.toString()
			is String -> JSONObject.quote(result)
			else -> result.toString()
		}
		activity.runJs("window.__loltubeBridge&&window.__loltubeBridge.resolve($id,$ok,${JSONObject.quote(json)})")
	}

	/** Sends an event (download progress and the like) to the page. */
	fun event(name: String, data: JSONObject) {
		activity.runJs("window.__loltubeBridge&&window.__loltubeBridge.event(${JSONObject.quote(name)},${JSONObject.quote(data.toString())})")
	}

	private fun handle(method: String, a: JSONObject): Any? {
		return when (method) {
			"ready" -> {
				activity.runOnUiThread { activity.onScriptReady() }
				null
			}
			"http" -> {
				val (status, body) = Net.get(a.getString("url"))
				JSONObject().put("status", status).put("body", body)
			}
			"font" -> {
				val name = a.getString("name").replace(Regex("[^a-z0-9_]"), "")
				val bytes = activity.assets.open("fonts/$name.ttf").use { it.readBytes() }
				JSONObject().put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
			}
			"key" -> {
				// A remote key for the page: YouTube's hidden screens answer to it like to the remote.
				val code = when (a.optString("key")) {
					"ok" -> KeyEvent.KEYCODE_DPAD_CENTER
					"up" -> KeyEvent.KEYCODE_DPAD_UP
					"down" -> KeyEvent.KEYCODE_DPAD_DOWN
					"left" -> KeyEvent.KEYCODE_DPAD_LEFT
					"right" -> KeyEvent.KEYCODE_DPAD_RIGHT
					else -> 0
				}
				if (code != 0) activity.runOnUiThread { activity.sendKeyToPage(code) }
				null
			}
			"keepScreenOn" -> {
				activity.runOnUiThread { activity.keepScreenOn(a.optBoolean("on")) }
				null
			}
			"exit" -> {
				activity.runOnUiThread { activity.finish() }
				null
			}
			"restart" -> {
				activity.runOnUiThread { activity.restart() }
				null
			}
			"setPref" -> {
				val key = a.getString("key")
				activity.prefs.set(key, a.opt("value"))
				if (key == Prefs.KEY_ORIENTATION) activity.runOnUiThread { activity.applyOrientation() }
				null
			}
			// Settings › Update server: where updates come from (shown in the page, changed only in the app's dialog)
			"updateServer" -> UpdateServer.status(activity, activity.prefs.updateServer)
			"editUpdateServer" -> {
				activity.runOnUiThread { editUpdateServer() }
				null
			}
			// Settings › Send a report: what this TV sees, to Li'Server (its Claude folder)
			"sendReport" -> {
				refreshServer()
				val report = a.optJSONObject("report") ?: JSONObject()
				val body = JSONObject().put("app", "loltube").put("version", BuildConfig.VERSION_NAME).put("report", report)
				JSONObject(Net.postReport(body.toString()))
			}
			"checkUpdate" -> checkUpdate()
			"installUpdate" -> {
				installUpdate()
				null
			}
			"lolishStatus" -> lolishStatus()
			"lolishInstall" -> {
				lolishInstall(a.getString("url"), a.optLong("size", -1L))
				null
			}
			"lolishOpen" -> {
				openApp(a.getString("pkg"))
				null
			}
			// Lolish's Manager for any of the apps (Loltab and the next ones): GitHub releases + installed version.
			"appStatus" -> appStatus(a)
			"appInstall" -> {
				val id = a.optString("id").replace(Regex("[^a-z0-9_-]"), "").ifEmpty { "app" }
				downloadAndInstall(id, a.getString("url"), a.optLong("size", -1L), ownPackage = false)
				null
			}
			"appOpen" -> {
				openApp(a.getString("pkg"))
				null
			}
			"openInstallPermission" -> {
				activity.runOnUiThread { openInstallPermission() }
				null
			}
			"cancelDownload" -> {
				Installer.cancel(a.optString("id"))
				null
			}
			else -> throw IllegalArgumentException("Unknown method $method")
		}
	}

	// ── Where updates come from: Li'Server first, GitHub as its backup ──────────────
	/** Looks up the Li'Server again (yours, or the one Lolflix uses) before release info is asked. */
	private fun refreshServer() {
		UpdateServer.refresh(activity, activity.prefs.updateServer)
	}

	/** The address is typed in the app's own dialog, not in the page, so nothing in YouTube's page can change it. */
	private fun editUpdateServer() {
		val input = EditText(activity).apply {
			setText(activity.prefs.updateServer)
			hint = "https://your-server:5000"
			inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
			setSingleLine()
		}
		val pad = (20 * activity.resources.displayMetrics.density).toInt()
		val box = FrameLayout(activity).apply {
			setPadding(pad, pad / 2, pad, 0)
			addView(input)
		}
		AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
			.setTitle("Update server")
			.setMessage("Your Li'Server's address. Leave it empty to use the one Lolflix uses. GitHub is used when Li'Server can't be reached.")
			.setView(box)
			.setPositiveButton("Save") { _, _ ->
				val typed = input.text.toString().trim()
				if (typed.isNotEmpty() && UpdateServer.httpsBase(typed) == null) {
					Toast.makeText(activity, "Use an https address, like https://example.com:5000", Toast.LENGTH_LONG).show()
				} else {
					activity.prefs.updateServer = typed
					sendServerStatus()
				}
			}
			.setNeutralButton("Use Lolflix's") { _, _ ->
				activity.prefs.updateServer = ""
				sendServerStatus()
			}
			.setNegativeButton("Cancel", null)
			.show()
	}

	private fun sendServerStatus() {
		pool.execute {
			try {
				event("updateServer", UpdateServer.status(activity, activity.prefs.updateServer))
			} catch (e: Exception) {
				// the page asks again when Settings opens
			}
		}
	}

	// ── Loltube updates ──────────────────────────────────────────────────────────
	private fun loltubeApk(r: Release): Asset? = r.assets.firstOrNull { it.name.endsWith(".apk") && it.name.startsWith("loltube") }

	private fun checkUpdate(): JSONObject {
		val current = BuildConfig.VERSION_NAME
		refreshServer()
		val r = Net.latestRelease(UPDATE_REPO)
		val apk = r?.let { loltubeApk(it) }
		val out = JSONObject().put("current", current)
		if (r == null || apk == null) return out.put("newer", false)
		return out
			.put("latest", r.version)
			.put("newer", Net.isNewer(r.tag, current))
			.put("notes", r.notes)
			.put("size", apk.size)
			.put("from", r.from)
	}

	private fun installUpdate() {
		refreshServer()
		val r = Net.latestRelease(UPDATE_REPO) ?: throw IllegalStateException("No release found")
		val apk = loltubeApk(r) ?: throw IllegalStateException("The release has no APK")
		downloadAndInstall("loltube", apk.url, apk.size, ownPackage = true)
	}

	// ── Lolish's Project (Jellyfin) ──────────────────────────────────────────────
	private fun lolishStatus(): JSONObject {
		val installed = JSONArray()
		for ((pkg, flavor) in LOLISH_PACKAGES) {
			try {
				val info = activity.packageManager.getPackageInfo(pkg, 0)
				val app = info.applicationInfo
				val label = if (app != null) activity.packageManager.getApplicationLabel(app).toString() else ""
				// is.xyz.mpv is also the real mpv player; only count it when it is Lolish's Project.
				if (pkg == "is.xyz.mpv" && !label.contains("Lolish", ignoreCase = true)) continue
				installed.put(JSONObject().put("pkg", pkg).put("flavor", flavor).put("versionName", info.versionName ?: "?"))
			} catch (e: PackageManager.NameNotFoundException) {
				// not installed
			}
		}
		val out = JSONObject().put("installed", installed)
		try {
			refreshServer()
			val r = Net.latestRelease(LOLISH_REPO)
			if (r != null) {
				val assets = JSONArray()
				for (flavor in listOf("jellyfin", "standalone")) {
					val a = r.assets.firstOrNull { it.name.endsWith("-$flavor-release.apk") } ?: continue
					assets.put(JSONObject().put("flavor", flavor).put("name", a.name).put("url", a.url).put("size", a.size))
				}
				out.put("latest", JSONObject().put("version", r.version).put("notes", r.notes).put("assets", assets))
			}
		} catch (e: Exception) {
			out.put("error", e.message ?: "network error")
		}
		return out
	}

	/** {repo, packages[], apk (regex for the asset name)} → installed versions and the newest release. */
	private fun appStatus(a: JSONObject): JSONObject {
		val installed = JSONArray()
		val pkgs = a.optJSONArray("packages") ?: JSONArray()
		for (i in 0 until pkgs.length()) {
			val pkg = pkgs.optString(i)
			try {
				val info = activity.packageManager.getPackageInfo(pkg, 0)
				installed.put(JSONObject().put("pkg", pkg).put("versionName", info.versionName ?: "?"))
			} catch (e: PackageManager.NameNotFoundException) {
				// not installed
			}
		}
		val out = JSONObject().put("installed", installed)
		val repo = a.optString("repo")
		if (!Regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$").matches(repo)) return out.put("error", "bad repository name")
		val pattern = try {
			Regex(a.optString("apk").ifEmpty { "\\.apk$" }, RegexOption.IGNORE_CASE)
		} catch (e: Exception) {
			Regex("\\.apk$")
		}
		try {
			refreshServer()
			val r = Net.latestRelease(repo)
			if (r != null) {
				val assets = JSONArray()
				for (x in r.assets) {
					if (x.name.endsWith(".apk") && pattern.containsMatchIn(x.name)) {
						assets.put(JSONObject().put("name", x.name).put("url", x.url).put("size", x.size))
					}
				}
				out.put("latest", JSONObject().put("version", r.version).put("notes", r.notes).put("assets", assets).put("from", r.from))
			}
		} catch (e: Exception) {
			out.put("error", e.message ?: "network error")
		}
		return out
	}

	private fun lolishInstall(url: String, size: Long) {
		downloadAndInstall("lolish", url, size, ownPackage = false)
	}

	private fun downloadAndInstall(id: String, url: String, size: Long, ownPackage: Boolean) {
		if (!Installer.canInstall(activity)) throw IllegalStateException("permission")
		try {
			if (UpdateServer.base == null) refreshServer() // the file may be on Li'Server
			val file = Installer.download(activity, id, url, size) { percent, done, total ->
				event("download", JSONObject().put("id", id).put("state", "downloading").put("percent", percent).put("done", done).put("total", total))
			}
			event("download", JSONObject().put("id", id).put("state", "installing"))
			Installer.install(activity, file, ownPackage)
			event("download", JSONObject().put("id", id).put("state", "done"))
		} catch (e: Exception) {
			val state = if (e.message == "cancelled") "cancelled" else "error"
			event("download", JSONObject().put("id", id).put("state", state).put("message", e.message ?: "error"))
		}
	}

	private fun openApp(pkg: String) {
		val pm = activity.packageManager
		val intent = (if (Build.VERSION.SDK_INT >= 21) pm.getLeanbackLaunchIntentForPackage(pkg) else null)
			?: pm.getLaunchIntentForPackage(pkg)
			?: throw IllegalStateException("The app can't be opened")
		intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
		activity.runOnUiThread { activity.startActivity(intent) }
	}

	private fun openInstallPermission() {
		try {
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
				activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
			} else {
				activity.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
			}
		} catch (e: ActivityNotFoundException) {
			try {
				activity.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
			} catch (e2: ActivityNotFoundException) {
				// Nothing to open on this device.
			}
		}
	}

	companion object {
		const val UPDATE_REPO = "specula-news/loltube"
		const val LOLISH_REPO = "specula-news/Lolishs_Project"
		val LOLISH_PACKAGES = listOf("is.xyz.mpv" to "jellyfin", "app.lumen.player" to "standalone")
	}
}
