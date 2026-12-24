package app.loltube.tv

import android.content.Context
import android.content.SharedPreferences

/**
 * Where you were in each video, kept on this TV: a video goes on from there when you open it again, at once and also when
 * YouTube never heard how far you came. (The cards only know what YouTube said when the page was loaded.)
 */
object Places {
	/** [ms] of [lengthMs], at [at] (clock time). */
	class Place(val ms: Long, val lengthMs: Long, val at: Long) {
		/** Seen to the end, or nearly: it starts over. */
		val finished: Boolean get() = lengthMs > 0 && (ms >= lengthMs * 97 / 100 || lengthMs - ms < 10_000)
	}

	private const val MOST = 500
	private var sp: SharedPreferences? = null

	/** When a page's cards last came from YouTube: what they say about a video is newer than places from before that. */
	@Volatile var cardsAt = 0L

	fun init(context: Context) {
		if (sp == null) sp = context.applicationContext.getSharedPreferences("places", Context.MODE_PRIVATE)
	}

	fun of(id: String): Place? {
		val p = sp?.getString(id, null)?.split(",") ?: return null
		return Place(p.getOrNull(0)?.toLongOrNull() ?: return null, p.getOrNull(1)?.toLongOrNull() ?: return null, p.getOrNull(2)?.toLongOrNull() ?: return null)
	}

	fun keep(id: String, ms: Long, lengthMs: Long, now: Long = System.currentTimeMillis()) {
		val s = sp ?: return
		if (id.isEmpty() || lengthMs <= 0 || ms < 0) return
		val all = s.all
		val e = s.edit().putString(id, "${if (ms < 5_000) 0 else ms},$lengthMs,$now")
		if (all.size >= MOST && id !in all) {
			all.keys.sortedBy { of(it)?.at ?: 0L }.take(MOST / 5).forEach { e.remove(it) }
		}
		e.apply()
	}

	/** Where video [id] starts, [percent] being what YouTube's card says was seen (0 = nothing). */
	fun start(id: String, percent: Int, lengthMs: Long): Long {
		val youtube = if (percent in 3..94) lengthMs * percent / 100 else 0L
		val mine = of(id) ?: return youtube
		if (mine.finished) return 0L
		// The card is newer: you may have gone on with it on another TV or your phone.
		return if (cardsAt > mine.at) maxOf(mine.ms, youtube) else mine.ms
	}

	/** How much of video [id] was seen, 0..100, for the line on its card. */
	fun percent(id: String, youtube: Int): Int {
		val mine = of(id) ?: return youtube
		val p = if (mine.finished) 100 else (mine.ms * 100 / mine.lengthMs.coerceAtLeast(1)).toInt().coerceIn(0, 100)
		return if (cardsAt > mine.at) maxOf(p, youtube) else p
	}
}
