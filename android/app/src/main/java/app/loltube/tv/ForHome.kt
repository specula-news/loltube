package app.loltube.tv

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import org.json.JSONArray
import org.json.JSONObject

/**
 * What you were watching, for the Continue watching row of LolHome (our home screen, when it is on this TV). LolTube keeps the
 * last videos you didn't finish, on this TV only, and tells LolHome when you stop watching and when it asks. When it asks, also
 * which of the channels you follow are live right now.
 */
object ForHome {
	const val ASK = "app.lolish.action.CONTINUE"
	private const val HOME = "app.lolhome.tv"
	private const val MOST = 20
	private val ID = Regex("[\\w-]{11}")

	private fun sp(context: Context) = context.applicationContext.getSharedPreferences("for_home", Context.MODE_PRIVATE)

	/** You are at [pos] of [length] ms in a video (not a live one). */
	@Synchronized
	fun watched(context: Context, id: String, title: String, channel: String, pos: Long, length: Long, now: Long = System.currentTimeMillis()) {
		if (!ID.matches(id) || title.isEmpty() || length <= 0) return
		val text = with(sp(context).getString("items", "[]").orEmpty(), id, title, channel, pos, length, now)
		sp(context).edit().putString("items", text).apply()
	}

	/** The list with this video first; without it when it is seen to the end, or was hardly begun. */
	fun with(list: String, id: String, title: String, channel: String, pos: Long, length: Long, now: Long): String {
		val was = try {
			JSONArray(list)
		} catch (e: Exception) {
			JSONArray()
		}
		val out = JSONArray()
		val done = pos >= length * 95 / 100 || length - pos < 15_000
		if (!done && pos >= 20_000) {
			out.put(JSONObject().put("id", id).put("title", title).put("line", channel).put("pos", pos).put("length", length).put("at", now)
				.put("open", "loltube://play/$id")
				.put("images", JSONArray().put("https://i.ytimg.com/vi/$id/hq720.jpg").put("https://i.ytimg.com/vi/$id/hqdefault.jpg"))
				.put("back", JSONArray().put("https://i.ytimg.com/vi/$id/maxresdefault.jpg")))
		}
		for (i in 0 until was.length()) {
			val o = was.optJSONObject(i) ?: continue
			if (o.optString("id") != id && out.length() < MOST) out.put(o)
		}
		return out.toString()
	}

	private var channels = JSONArray()
	private var channelsAt = 0L

	/** The channels you follow that are live now, looked up at most every five minutes, and only when LolHome asks ([look]). */
	@Synchronized
	private fun live(context: Context, look: Boolean): JSONArray? {
		if (!Prefs(context).liveChannels || !Auth.signedIn) return JSONArray()
		val now = System.currentTimeMillis()
		if (now - channelsAt < 5 * 60_000L) return channels
		if (!look) return null
		return try {
			// (those you said shouldn't pop up here don't show there either)
			val quiet = context.applicationContext.getSharedPreferences("live", Context.MODE_PRIVATE).getStringSet("quiet", null).orEmpty()
			val hidden = app.loltube.tv.yt.Hidden(Prefs(context).hiddenChannels)
			val out = JSONArray()
			Parse.feed(InnerTube.browse("FEsubscriptions")).items().filter { it.kind == Kind.LIVE && it.channel !in quiet && !hidden.has(it) && ID.matches(it.id) }.take(12).forEach {
				out.put(JSONObject().put("id", it.id).put("name", it.channel).put("title", it.title).put("open", "loltube://play/${it.id}")
					.put("images", JSONArray().put("https://i.ytimg.com/vi/${it.id}/hq720_live.jpg").put("https://i.ytimg.com/vi/${it.id}/hq720.jpg")))
			}
			channels = out
			channelsAt = now
			out
		} catch (e: Exception) {
			Diag.log("LolHome, live channels: ${e.message}")
			null
		}
	}

	/** Tells LolHome. Not on the screen's thread. [look]: also looks who is live now. */
	fun tell(context: Context, look: Boolean = false) {
		try {
			val info = context.packageManager.resolveContentProvider("$HOME.next", 0) ?: return
			if (info.packageName != HOME) return
			val items = JSONArray(sp(context).getString("items", "[]"))
			val server = UpdateServer.base ?: UpdateServer.refresh(context, Prefs(context).updateServer)
			val o = JSONObject().put("v", 1).put("items", items)
			live(context, look)?.let { o.put("live", it).put("liveAt", if (it === channels) channelsAt else System.currentTimeMillis()) }
			val home = Uri.parse("content://$HOME.next")
			val said = context.contentResolver.call(home, "put", null, Bundle().apply {
				putString("json", o.toString())
				if (server != null) putString("server", server)
			})
			// Links shared on the phone open on this TV: Li'Server hears whose TV it is.
			if (LiSync.linkTv(said?.getString("tv"))) context.contentResolver.call(home, "linked", null, null)
		} catch (e: Exception) {
			Diag.log("LolHome: ${e.message}")
		}
	}

	/** The video of a "loltube://play/…" link, or null. */
	fun videoOf(uri: Uri?): String? = uri?.takeIf { it.scheme == "loltube" && it.host == "play" }?.lastPathSegment?.takeIf { ID.matches(it) }

	/** The link that opens [live] (a friend). */
	fun linkTo(live: Live): Uri = Uri.Builder().scheme("loltube").authority("live").appendPath(live.dev).appendQueryParameter("name", live.name).build()

	/** The friend of a "loltube://live/…?name=…" link, or null. */
	fun friendOf(uri: Uri?): Live? {
		if (uri == null || uri.scheme != "loltube" || uri.host != "live") return null
		val dev = uri.lastPathSegment?.takeIf { Regex("[\\w-]{6,60}").matches(it) } ?: return null
		val name = uri.getQueryParameter("name").orEmpty().filter { !it.isISOControl() }.trim().take(40)
		return Live("f:$dev", name.ifEmpty { "Somebody" }, "On your streaming page", 0L, dev = dev)
	}
}

/** LolHome asks what there is to go on with. The answer goes to LolHome only, whoever asked. */
class ForHomeReceiver : BroadcastReceiver() {
	override fun onReceive(context: Context, intent: Intent) {
		if (intent.action != ForHome.ASK) return
		val pending = goAsync()
		Thread({
			try {
				ForHome.tell(context.applicationContext, look = true)
			} finally {
				pending.finish()
			}
		}, "for-home").start()
	}
}
