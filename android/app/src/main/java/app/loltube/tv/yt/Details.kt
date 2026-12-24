package app.loltube.tv.yt

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** A choice of the channel's bell (all, personalized, none). */
class Bell(val label: String, val params: String, val selected: Boolean)

/** What the player shows about a video beyond the picture: likes, the subscription, comments. */
class VideoDetails(
	/** "LIKE", "DISLIKE" or "INDIFFERENT"; null when unknown (signed out). */
	var like: String?,
	val likeCount: String,
	var subscribed: Boolean?,
	val channelId: String?,
	val channel: String,
	val avatar: String?,
	val subscribers: String,
	val bell: List<Bell>,
	val commentsToken: String?,
	val commentsCount: String,
	val date: String,
	val title: String,
	/** "57,112 views" */
	val views: String,
	val description: String,
)

/** A channel's numbers as YouTube writes them: "390K subscribers", "273,534,969 views", "3,800 videos". */
class ChannelFacts(val subscribers: String, val views: String, val videos: String, val at: Long) {
	fun line(): String = listOf(subscribers, views, videos).filter { it.isNotBlank() }.joinToString("  ·  ")
}

class Comment(val author: String, val text: String, val time: String, val likes: String, val replies: Int)

class CommentPage(val comments: List<Comment>, val next: String?, val viaWeb: Boolean)

/** Likes, subscribing, the bell, Watch later and comments: through YouTube's API, signed in. Background thread. */
object Details {
	private const val WEB_VERSION = "2.20251201.01.00"

	/** Calls [fn] for every object below [node]; [fn] returns false to skip what is inside. */
	private fun each(node: Any?, depth: Int, fn: (JSONObject) -> Boolean) {
		if (node == null || depth > 45) return
		if (node is JSONArray) {
			for (i in 0 until node.length()) each(node.opt(i), depth + 1, fn)
			return
		}
		if (node !is JSONObject) return
		if (!fn(node)) return
		val keys = node.keys()
		while (keys.hasNext()) {
			val k = keys.next()
			if (k == "trackingParams" || k == "responseContext" || k == "frameworkUpdates") continue
			val v = node.opt(k)
			if (v is JSONObject || v is JSONArray) each(v, depth + 1, fn)
		}
	}

	private fun tokenOf(n: JSONObject): String? {
		n.optJSONObject("continuationEndpoint")?.optJSONObject("continuationCommand")?.optString("token")?.takeIf { it.isNotEmpty() }?.let { return it }
		n.optJSONObject("continuationCommand")?.optString("token")?.takeIf { it.isNotEmpty() }?.let { return it }
		n.optJSONObject("nextContinuationData")?.optString("continuation")?.takeIf { it.isNotEmpty() }?.let { return it }
		n.optJSONObject("reloadContinuationData")?.optString("continuation")?.takeIf { it.isNotEmpty() }?.let { return it }
		return null
	}

	/** From YouTube's "next" answer for a video. */
	fun parse(resp: JSONObject): VideoDetails {
		var like: String? = null
		var likeCount = ""
		var subscribed: Boolean? = null
		var channelId: String? = null
		var channel = ""
		var avatar: String? = null
		var subscribers = ""
		val bell = ArrayList<Bell>()
		var commentsToken: String? = null
		var commentsCount = ""
		var date = ""
		var title = ""
		var views = ""
		var description = ""
		each(resp, 0) { n ->
			n.optJSONObject("videoMetadataRenderer")?.let { m ->
				if (title.isEmpty()) title = Parse.text(m.opt("title"))
				if (views.isEmpty()) views = Parse.text(m.optJSONObject("viewCount")?.optJSONObject("videoViewCountRenderer")?.opt("viewCount"))
			}
			n.optJSONObject("expandableVideoDescriptionBodyRenderer")?.let { b ->
				if (description.isEmpty()) description = Parse.text(b.opt("descriptionBodyText"))
			}
			// Only the video's own like button (or its like entity) says whether you liked it; other parts of the
			// answer (up next, playlists) carry a likeStatus too and must not light up the Like button.
			n.optJSONObject("likeStatusEntity")?.let { e ->
				if (like == null && e.has("likeStatus")) like = e.optString("likeStatus").ifEmpty { null }
			}
			n.optJSONObject("likeButtonRenderer")?.let { l ->
				if (likeCount.isEmpty()) {
					likeCount = if (l.has("likeCount") && l.opt("likeCount") is Number) String.format("%,d", l.optLong("likeCount"))
					else Parse.text(l.opt("likeCountWithLikeText")).ifEmpty { Parse.text(l.opt("likeCountText")) }
				}
				if (like == null && l.has("likeStatus")) like = l.optString("likeStatus").ifEmpty { null }
			}
			n.optJSONObject("subscribeButtonRenderer")?.let { s ->
				if (subscribed == null && s.has("subscribed")) subscribed = s.optBoolean("subscribed")
				if (channelId == null) channelId = s.optString("channelId").ifEmpty { null }
				if (subscribers.isEmpty()) subscribers = Parse.text(s.opt("subscriberCountText"))
			}
			n.optJSONObject("videoOwnerRenderer")?.let { o ->
				val id = o.optJSONObject("navigationEndpoint")?.optJSONObject("browseEndpoint")?.optString("browseId")
				if (channelId == null && !id.isNullOrEmpty()) channelId = id
				if (channel.isEmpty()) channel = Parse.text(o.opt("title"))
				if (avatar == null) avatar = Parse.bestThumb(o.optJSONObject("thumbnail"))
				if (subscribers.isEmpty()) subscribers = Parse.text(o.opt("subscriberCountText"))
			}
			val ep = n.optJSONObject("serviceEndpoint")?.optJSONObject("modifyChannelNotificationPreferenceEndpoint")
				?: n.optJSONObject("command")?.optJSONObject("modifyChannelNotificationPreferenceEndpoint")
			val params = ep?.optString("params").orEmpty()
			if (params.isNotEmpty() && bell.none { it.params == params }) {
				val label = Parse.text(n.opt("text")).ifEmpty { Parse.text(n.opt("title")) }.ifEmpty { Parse.text(n.opt("label")) }
				if (label.isNotEmpty()) bell.add(Bell(label, params, n.optBoolean("isSelected")))
			}
			n.optJSONObject("videoDescriptionHeaderRenderer")?.let { d ->
				if (date.isEmpty()) date = Parse.text(d.opt("publishDate"))
				if (title.isEmpty()) title = Parse.text(d.opt("title"))
				if (views.isEmpty()) views = Parse.text(d.opt("views"))
			}
			n.optJSONObject("videoPrimaryInfoRenderer")?.let { p ->
				if (date.isEmpty()) date = Parse.text(p.opt("dateText")).ifEmpty { Parse.text(p.opt("relativeDateText")) }
			}
			if (commentsToken == null) {
				val mark = listOf("panelIdentifier", "sectionIdentifier", "targetId", "identifier").map { n.optString(it) }.firstOrNull { it.contains("comment", true) }
				if (mark != null) {
					each(n, 0) { m ->
						if (commentsToken == null) commentsToken = tokenOf(m)
						commentsToken == null
					}
				}
			}
			n.optJSONObject("commentsEntryPointHeaderRenderer")?.let { c ->
				if (commentsCount.isEmpty()) commentsCount = Parse.text(c.opt("commentCount"))
			}
			true
		}
		return VideoDetails(like, likeCount, subscribed, channelId, channel, avatar, subscribers, bell, commentsToken, commentsCount, date, title, views, description)
	}

	/** [how]: "like", "dislike" or "removelike". */
	fun rate(videoId: String, how: String) {
		InnerTube.post("like/$how", JSONObject().put("target", JSONObject().put("videoId", videoId)))
	}

	fun subscribe(channelId: String, on: Boolean) {
		InnerTube.post(if (on) "subscription/subscribe" else "subscription/unsubscribe", JSONObject().put("channelIds", JSONArray().put(channelId)))
	}

	fun setBell(params: String) {
		InnerTube.post("notification/modify_channel_preference", JSONObject().put("params", params))
	}

	fun watchLater(videoId: String, add: Boolean) {
		val action = if (add) JSONObject().put("addedVideoId", videoId).put("action", "ACTION_ADD_VIDEO")
		else JSONObject().put("removedVideoId", videoId).put("action", "ACTION_REMOVE_VIDEO_BY_VIDEO_ID")
		InnerTube.post("browse/edit_playlist", JSONObject().put("playlistId", "WL").put("actions", JSONArray().put(action)))
	}

	/** Whether you subscribe to [channelId], from a channel page's answer; null when it doesn't say. */
	fun subscribedIn(resp: JSONObject, channelId: String): Boolean? {
		var found: Boolean? = null
		each(resp, 0) { n ->
			val s = n.optJSONObject("subscribeButtonRenderer")
			if (found == null && s != null && s.has("subscribed") && (s.optString("channelId").isEmpty() || s.optString("channelId") == channelId)) {
				found = s.optBoolean("subscribed")
			}
			found == null
		}
		return found
	}

	// ── A channel's numbers ──────────────────────────────────────────────────────
	private val facts = java.util.concurrent.ConcurrentHashMap<String, ChannelFacts>()

	/** Subscribers, views and videos of a channel, from the "About" box on YouTube's channel page; null when it has none. */
	fun channelFacts(channelId: String): ChannelFacts? {
		if (channelId.length != 24) return null
		facts[channelId]?.takeIf { System.nanoTime() - it.at < 3600 * 1_000_000_000L }?.let { return it }
		val client = JSONObject().put("clientName", "WEB").put("clientVersion", WEB_VERSION).put("hl", InnerTube.hl()).put("gl", InnerTube.gl())
		val a = Http.postJson(
			"https://www.youtube.com/youtubei/v1/browse?prettyPrint=false",
			JSONObject().put("context", JSONObject().put("client", client)).put("continuation", aboutToken(channelId)),
			mapOf("X-Youtube-Client-Name" to "1", "X-Youtube-Client-Version" to WEB_VERSION, "Origin" to "https://www.youtube.com"), 8_000,
		)
		if (!a.ok) throw java.io.IOException("YouTube answered HTTP ${a.code}")
		var found: ChannelFacts? = null
		each(a.json(), 0) { n ->
			n.optJSONObject("aboutChannelViewModel")?.let { v ->
				found = ChannelFacts(Parse.text(v.opt("subscriberCountText")), Parse.text(v.opt("viewCountText")), Parse.text(v.opt("videoCountText")), System.nanoTime())
			}
			found == null
		}
		return found?.also { facts[channelId] = it }
	}

	/** What the channel page's "more" link asks for: the channel, and which box (any id will do for that). */
	private fun aboutToken(channelId: String): String {
		fun code(s: String): String = Uri.encode(android.util.Base64.encodeToString(s.toByteArray(Charsets.ISO_8859_1), android.util.Base64.NO_WRAP))
		val box = code("\u00f2\u0006\u002b\u001a\u0029\u009a\u0001\u0026\u000a\u0024" + "00000000-0000-4000-8000-000000000000")
		val body = "\u0012\u0018" + channelId + "\u001a" + box.length.toChar() + box
		return code("\u00e2\u00a9\u0085\u00b2\u0002" + body.length.toChar() + body)
	}

	private val CHANNEL_ID = Regex("UC[A-Za-z0-9_-]{22}")

	/** The channel a tab of the Subscriptions page stands for, when its address says so. */
	fun channelIn(tab: Tab): String? {
		CHANNEL_ID.find(tab.browseId)?.let { return it.value }
		var s = tab.params ?: return null
		for (layer in 0..2) {
			CHANNEL_ID.find(s)?.let { return it.value }
			s = try {
				String(android.util.Base64.decode(Uri.decode(s).replace('-', '+').replace('_', '/'), android.util.Base64.NO_WRAP), Charsets.ISO_8859_1)
			} catch (e: IllegalArgumentException) {
				return null
			}
		}
		return null
	}

	// ── Comments ─────────────────────────────────────────────────────────────────
	private fun parseComments(resp: JSONObject, viaWeb: Boolean): CommentPage {
		val list = ArrayList<Comment>()
		var next: String? = null
		each(resp, 0) { n ->
			val c = n.optJSONObject("commentRenderer")
			val e = n.optJSONObject("commentEntityPayload")
			val more = n.optJSONObject("continuationItemRenderer")
			when {
				c != null -> {
					list.add(Comment(Parse.text(c.opt("authorText")), Parse.text(c.opt("contentText")), Parse.text(c.opt("publishedTimeText")), Parse.text(c.opt("voteCount")), c.optInt("replyCount", 0)))
					false
				}
				e != null -> {
					val p = e.optJSONObject("properties")
					val a = e.optJSONObject("author")
					val t = e.optJSONObject("toolbar")
					list.add(
						Comment(
							a?.optString("displayName").orEmpty(),
							p?.optJSONObject("content")?.optString("content").orEmpty(),
							p?.optString("publishedTime").orEmpty(),
							t?.optString("likeCountNotliked").orEmpty(),
							t?.optString("replyCount")?.toIntOrNull() ?: 0,
						)
					)
					false
				}
				more != null -> {
					tokenOf(more)?.let { next = it }
					false
				}
				else -> true
			}
		}
		return CommentPage(list.filter { it.text.isNotBlank() }, next, viaWeb)
	}

	private fun webNext(body: JSONObject): JSONObject {
		val client = JSONObject().put("clientName", "WEB").put("clientVersion", WEB_VERSION).put("hl", InnerTube.hl()).put("gl", InnerTube.gl())
		body.put("context", JSONObject().put("client", client))
		val a = Http.postJson(
			"https://www.youtube.com/youtubei/v1/next?prettyPrint=false", body,
			mapOf("X-Youtube-Client-Name" to "1", "X-Youtube-Client-Version" to WEB_VERSION, "Origin" to "https://www.youtube.com"),
		)
		if (!a.ok) throw java.io.IOException("YouTube answered HTTP ${a.code}")
		return a.json()
	}

	/** The first comments: through the TV answer's token, or YouTube's web answer when that has none. */
	fun firstComments(videoId: String, tvToken: String?): CommentPage {
		if (tvToken != null) {
			try {
				val page = parseComments(InnerTube.post("next", JSONObject().put("continuation", tvToken)), false)
				if (page.comments.isNotEmpty()) return page
			} catch (e: Exception) {
				// the web answer below
			}
		}
		val first = webNext(JSONObject().put("videoId", videoId))
		val token = parse(first).commentsToken ?: return CommentPage(emptyList(), null, true)
		return parseComments(webNext(JSONObject().put("continuation", token)), true)
	}

	fun moreComments(token: String, viaWeb: Boolean): CommentPage =
		if (viaWeb) parseComments(webNext(JSONObject().put("continuation", token)), true)
		else parseComments(InnerTube.post("next", JSONObject().put("continuation", token)), false)
}
