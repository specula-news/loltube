package app.loltube.tv.yt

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
)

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
		each(resp, 0) { n ->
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
		return VideoDetails(like, likeCount, subscribed, channelId, channel, avatar, subscribers, bell, commentsToken, commentsCount, date)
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
