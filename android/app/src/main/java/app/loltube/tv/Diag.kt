package app.loltube.tv

import android.content.Context
import android.os.Build
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Streams
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * What Loltube saw lately (pages that came out empty, players that failed), for "Send a report" and for the
 * reports it sends by itself to your Li'Server when something goes wrong (once per kind of problem).
 */
object Diag {
	private val lines = ArrayList<String>()
	private val pages = LinkedHashMap<String, JSONObject>()
	private val sentKinds = HashSet<String>()

	@Synchronized
	fun log(text: String) {
		val t = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
		lines.add("$t $text")
		while (lines.size > 60) lines.removeAt(0)
	}

	/** What a page got from YouTube (rows, cards, shapes), the newest per page. */
	@Synchronized
	fun page(name: String, info: JSONObject) {
		pages.remove(name)
		pages[name] = info.put("at", SimpleDateFormat("HH:mm:ss", Locale.US).format(Date()))
		while (pages.size > 12) pages.remove(pages.keys.first())
	}

	@Synchronized
	fun report(context: Context, why: String, extra: String): JSONObject {
		val o = JSONObject()
		o.put("app", "loltube")
		o.put("version", BuildConfig.VERSION_NAME)
		o.put("platform", "Android TV (native)")
		o.put("why", why)
		o.put("device", "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
		o.put("video", VideoCaps.get(context))
		o.put("signedIn", Auth.signedIn)
		o.put("hasAccountName", Auth.name.isNotEmpty())
		o.put("locale", InnerTube.hl() + "-" + InnerTube.gl())
		o.put("streams", Streams.lastProblems)
		o.put("webView", app.loltube.tv.yt.Ejs.webViewVersion())
		val p = JSONObject()
		for ((k, v) in pages) p.put(k, v)
		o.put("pages", p)
		o.put("log", JSONArray(lines.toList()))
		if (extra.isNotEmpty()) o.put("extra", extra.take(20000))
		return o
	}

	/** Sends a report by itself, once per [kind] while the app runs, when a Li'Server is known. */
	fun problem(context: Context, kind: String, details: String) {
		log("problem $kind: $details")
		synchronized(this) {
			if (!sentKinds.add(kind)) return
		}
		Thread {
			try {
				if (UpdateServer.base == null) UpdateServer.refresh(context, Prefs(context).updateServer)
				if (UpdateServer.base != null) Net.postReport(report(context, "auto: $kind", details).toString())
			} catch (e: Exception) {
				// a report is nice to have
			}
		}.start()
	}
}
