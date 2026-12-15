package app.loltube.tv.yt

/** What a card shows. */
enum class Kind { VIDEO, SHORT, LIVE, CHANNEL, PLAYLIST }

/** One video, channel or playlist, as the cards show it. */
data class Item(
	val kind: Kind,
	/** videoId, channelId (UC…) or playlistId. */
	val id: String,
	val title: String,
	/** Channel name (for videos and playlists), handle or subscribers (for channels). */
	val channel: String = "",
	/** "2.9M views • 4 months ago", "24 videos"… */
	val meta: String = "",
	val thumb: String? = null,
	/** "35:07"; empty for live videos and channels. */
	val duration: String = "",
	/** How much was watched, 0..100. */
	val progress: Int = 0,
	val channelId: String? = null,
	/** Opens this (channels, playlists): browseId and params. */
	val browseId: String? = null,
	val params: String? = null,
	/** For a video in a playlist or mix. */
	val playlistId: String? = null,
	val badges: List<String> = emptyList(),
) {
	val isVideo: Boolean get() = kind == Kind.VIDEO || kind == Kind.SHORT || kind == Kind.LIVE

	/** A sharp 16:9 picture: 1280×720 (hq720) on cards, maxresdefault behind the page. */
	fun picture(big: Boolean = false): String? = when {
		isVideo -> if (big) "https://i.ytimg.com/vi/$id/maxresdefault.jpg" else "https://i.ytimg.com/vi/$id/hq720.jpg"
		else -> thumb
	}

	/** When [picture] is missing (not every video has the 1280×720 ones): the 480×360 picture every video has. */
	fun pictureFallback(): String? = if (isVideo) "https://i.ytimg.com/vi/$id/hqdefault.jpg" else thumb
}

/** A titled row of cards; [continuation] loads more of it. */
class Shelf(var title: String, val items: MutableList<Item> = ArrayList(), var continuation: String? = null) {
	/** "See all": the page behind the row title, when YouTube gives one. */
	var browseId: String? = null
	var params: String? = null
}

/** A tab on a TV page (Subscriptions: "All" and one tab per channel). */
class Tab(
	val title: String,
	val browseId: String,
	val params: String?,
	val thumb: String?,
	val selected: Boolean,
)

/** Channel page header. */
class ChannelHeader(val title: String, val subtitle: String, val avatar: String?, val banner: String?)

/** A page of YouTube: rows, tabs and the token for more rows. */
class Feed(
	val shelves: List<Shelf>,
	val continuation: String?,
	val tabs: List<Tab>,
	val header: ChannelHeader?,
	/** "yes" / "no" when YouTube says whether the answer was for a signed-in viewer. */
	val signedIn: String?,
	/** Shapes for reports: the renderer names in the answer. */
	val shapes: String,
) {
	/** Every card in order, without repeats. */
	fun items(): List<Item> {
		val seen = HashSet<String>()
		val out = ArrayList<Item>()
		for (s in shelves) for (i in s.items) if (seen.add(i.kind.name + i.id)) out.add(i)
		return out
	}

	/** The token for more cards: the page's, or its only row's. */
	fun anyContinuation(): String? = continuation ?: shelves.firstOrNull { it.continuation != null }?.continuation
}
