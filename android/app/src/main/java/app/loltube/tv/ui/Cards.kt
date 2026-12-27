package app.loltube.tv.ui

import android.content.Context
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.RecyclerView
import app.loltube.tv.Places
import app.loltube.tv.Prefs
import app.loltube.tv.yt.DeArrow
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import java.util.concurrent.Executors

/** Builds the video, channel and playlist cards and the rows that hold them. */
class Cards(private val context: Context, private val prefs: Prefs) {
	private companion object {
		/** One for the app: each screen (every video too) made three threads of its own that never ended. */
		private val deArrowPool = Executors.newFixedThreadPool(3)
	}

	val cardWidth: Int
		get() = widthFor(prefs.cardSize)

	/** The width of a card size (0 Small, 1 Medium, 2 Large, 3 Huge). */
	fun widthFor(size: Int): Int = Theme.dp(
		when (size) {
			0 -> 220
			2 -> 340
			3 -> 420
			else -> 280
		}
	)

	/** The card width on a grid page: its own size when one is chosen there, else Settings › Cards. */
	fun widthForPage(page: String): Int = prefs.pageCardSize(page).let { if (it < 0) cardWidth else widthFor(it) }

	val zoom: Float get() = prefs.focusZoom.coerceIn(100, 130) / 100f

	/** Titles below the picture instead of on it (Settings › Cards). */
	val under: Boolean get() = prefs.cardText == "under"

	/** A card's height for its layout: the picture, plus the text when it sits below. */
	fun heightFor(width: Int): Int = if (under) ViewGroup.LayoutParams.WRAP_CONTENT else width * 9 / 16

	private class Holder(
		val frame: FrameLayout,
		val image: ImageView,
		val duration: TextView,
		val badge: TextView,
		val progress: View,
		val progressTrack: View,
		val kind: TextView,
		val title: TextView,
		val channel: TextView,
		val sub: TextView,
		val width: Int,
	) {
		var item: Item? = null
		/** Far off the screen: without its picture ([wake]). */
		var asleep = false
	}

	/**
	 * An empty card [width] wide, like Lolflix's: the picture with the title written on it over a soft dark
	 * fade, an amber ring when selected. Fill it with [bind].
	 */
	fun create(width: Int = cardWidth): View {
		val height = width * 9 / 16
		val card = LinearLayout(context).apply {
			orientation = LinearLayout.VERTICAL
			isFocusable = true
			isClickable = true
			clipChildren = false
			clipToPadding = false
			layoutParams = ViewGroup.MarginLayoutParams(width, heightFor(width))
		}
		val radius = Theme.cardRadius
		val frame = FrameLayout(context).apply {
			background = Theme.rect(Theme.SURFACE2, radius)
			foreground = Theme.cardRing()
			isDuplicateParentStateEnabled = true
			outlineProvider = object : ViewOutlineProvider() {
				override fun getOutline(view: View, outline: Outline) {
					outline.setRoundRect(0, 0, view.width, view.height, Theme.dpf(radius.toFloat()))
				}
			}
			clipToOutline = true
		}
		val image = ImageView(context).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
		frame.addView(image, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val fade = View(context).apply {
			background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xF2000000.toInt(), 0x8C000000.toInt(), 0x00000000))
		}
		val onPicture = !under
		if (onPicture) frame.addView(fade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, (height * 0.78f).toInt(), Gravity.BOTTOM))
		val box = LinearLayout(context).apply {
			orientation = LinearLayout.VERTICAL
			if (onPicture) setPadding(Theme.dp(12), 0, Theme.dp(12), Theme.dp(15)) else setPadding(Theme.dp(2), Theme.dp(9), Theme.dp(2), 0)
		}
		val kind = Theme.text(context, "", 9.5f, Theme.ACCENT, Theme.bold).apply { letterSpacing = 0.12f }
		box.addView(kind)
		val title = Theme.text(context, "", 15f, if (onPicture) 0xFFFFFFFF.toInt() else Theme.TEXT, Theme.bold, lines = 2).apply {
			setLineSpacing(0f, 1.05f)
			setPadding(0, Theme.dp(3), 0, 0)
		}
		box.addView(title)
		val channel = Theme.text(context, "", 12.5f, if (onPicture) 0xF0F5EDDD.toInt() else Theme.TEXT2, Theme.medium).apply { setPadding(0, Theme.dp(4), 0, 0) }
		box.addView(channel)
		val sub = Theme.text(context, "", 12f, if (onPicture) 0xCCFFFFFF.toInt() else Theme.TEXT3).apply { setPadding(0, Theme.dp(2), 0, 0) }
		box.addView(sub)
		if (onPicture) frame.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
		val duration = Theme.text(context, "", 11.5f, Theme.TEXT, Theme.bold).apply {
			background = Theme.rect(Theme.TAG, 7)
			setPadding(Theme.dp(7), Theme.dp(3), Theme.dp(7), Theme.dp(3))
		}
		frame.addView(duration, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
			setMargins(0, Theme.dp(8), Theme.dp(8), 0)
		})
		val badge = Theme.text(context, "", 11f, 0xFFFFFFFF.toInt(), Theme.bold).apply {
			background = Theme.rect(Theme.RED, 7)
			setPadding(Theme.dp(7), Theme.dp(3), Theme.dp(7), Theme.dp(3))
		}
		frame.addView(badge, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
			setMargins(Theme.dp(8), Theme.dp(8), 0, 0)
		})
		val track = View(context).apply { background = Theme.rect(0x40F5EDDD, 2) }
		frame.addView(track, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(4), Gravity.BOTTOM).apply {
			setMargins(Theme.dp(10), 0, Theme.dp(10), Theme.dp(7))
		})
		val progress = View(context).apply { background = Theme.rect(0xFFFFFFFF.toInt(), 2) }
		frame.addView(progress, FrameLayout.LayoutParams(0, Theme.dp(4), Gravity.BOTTOM or Gravity.START).apply {
			setMargins(Theme.dp(10), 0, 0, Theme.dp(7))
		})
		card.addView(frame, LinearLayout.LayoutParams(width, height))
		if (!onPicture) card.addView(box, LinearLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT))
		card.tag = Holder(frame, image, duration, badge, progress, track, kind, title, channel, sub, width)
		Shine.prepare(card, frame)
		Theme.zoomOnFocus(card, zoom)
		return card
	}

	/**
	 * A card far off the screen lets go of its picture ([on] false) and gets it back when you come near: half a megabyte
	 * each, and Home goes on adding rows as you go down.
	 */
	fun wake(card: View, on: Boolean) {
		val h = card.tag as? Holder ?: return
		if (h.asleep == !on) return
		h.asleep = !on
		val item = h.item ?: return
		if (on) loadPicture(card, h, item) else Images.clear(h.image)
	}

	private fun loadPicture(card: View, h: Holder, item: Item) {
		val w = (card.layoutParams?.width?.takeIf { it > 0 } ?: cardWidth).coerceAtLeast(160)
		Images.load(h.image, item.picture(), maxWidth = w) { bmp ->
			if (bmp != null || itemOf(card) !== item) return@load
			val second = item.pictureFallback()
			if (second != null && second != item.picture()) {
				Images.load(h.image, second, maxWidth = w) { b2 ->
					if (b2 == null && item.thumb != null && item.thumb != second && itemOf(card) === item) Images.load(h.image, item.thumb, maxWidth = w)
				}
			} else if (item.thumb != null && item.thumb != item.picture()) {
				Images.load(h.image, item.thumb, maxWidth = w)
			}
		}
	}

	fun itemOf(card: View): Item? = (card.tag as? Holder)?.item

	fun bind(card: View, item: Item) {
		val h = card.tag as? Holder ?: return
		h.item = item
		val round = item.kind == Kind.CHANNEL
		val imageParams = h.image.layoutParams as FrameLayout.LayoutParams
		if (round) {
			val side = h.width * 9 / 16 - Theme.dp(64)
			imageParams.width = side
			imageParams.height = side
			imageParams.gravity = Gravity.CENTER_HORIZONTAL or Gravity.TOP
			imageParams.topMargin = Theme.dp(12)
			h.image.outlineProvider = object : ViewOutlineProvider() {
				override fun getOutline(view: View, outline: Outline) {
					outline.setOval(0, 0, view.width, view.height)
				}
			}
			h.image.clipToOutline = true
		} else {
			imageParams.width = ViewGroup.LayoutParams.MATCH_PARENT
			imageParams.height = ViewGroup.LayoutParams.MATCH_PARENT
			imageParams.gravity = Gravity.NO_GRAVITY
			imageParams.topMargin = 0
			h.image.clipToOutline = false
		}
		h.image.layoutParams = imageParams
		if (!h.asleep) loadPicture(card, h, item)

		h.duration.visibility = View.GONE
		h.badge.visibility = View.GONE
		when (item.kind) {
			Kind.LIVE -> {
				h.badge.text = "LIVE"
				h.badge.visibility = View.VISIBLE
			}
			Kind.SHORT -> {
				h.duration.text = "SHORT"
				h.duration.visibility = View.VISIBLE
			}
			else -> if (item.duration.isNotEmpty() && prefs.cardDuration) {
				h.duration.text = item.duration
				h.duration.visibility = View.VISIBLE
			}
		}
		showProgress(card)

		h.kind.text = when (item.kind) {
			Kind.CHANNEL -> "CHANNEL"
			Kind.PLAYLIST -> "PLAYLIST"
			Kind.LIVE -> "LIVE NOW"
			Kind.SHORT -> "SHORT"
			else -> ""
		}
		h.kind.visibility = if (h.kind.text.isNullOrEmpty()) View.GONE else View.VISIBLE
		h.title.text = item.title
		h.channel.text = item.channel
		h.channel.visibility = if (item.channel.isEmpty() || (!prefs.cardChannel && item.kind != Kind.CHANNEL)) View.GONE else View.VISIBLE
		h.sub.text = if (item.kind == Kind.CHANNEL || !prefs.cardInfo) "" else item.meta
		h.sub.visibility = if (h.sub.text.isNullOrEmpty()) View.GONE else View.VISIBLE
		val center = if (round) Gravity.CENTER_HORIZONTAL else Gravity.START
		h.kind.gravity = center
		h.title.gravity = center
		h.channel.gravity = center
		h.sub.gravity = center
		card.contentDescription = item.title

		if (prefs.deArrow && item.isVideo) {
			val known = DeArrow.cached(item.id)
			if (known != null) {
				h.title.text = known
			} else if (!DeArrow.known(item.id)) {
				deArrowPool.execute {
					val better = DeArrow.title(item.id)
					if (better != null) card.post { if (itemOf(card) === item) h.title.text = better }
				}
			}
		}
	}

	/** The line that says how far you came (again when you come back from the video). */
	fun showProgress(card: View) {
		val h = card.tag as? Holder ?: return
		val item = h.item ?: return
		val seen = if (item.isVideo) Places.percent(item.id, item.progress) else 0
		if (seen > 0) {
			h.progressTrack.visibility = View.VISIBLE
			h.progress.visibility = View.VISIBLE
			val p = h.progress.layoutParams
			p.width = (h.width - Theme.dp(20)) * seen.coerceIn(0, 100) / 100
			h.progress.layoutParams = p
		} else {
			h.progressTrack.visibility = View.GONE
			h.progress.visibility = View.GONE
		}
	}

	/** The picture frame of a card (previews play in it). */
	fun frameOf(card: View): FrameLayout? = (card.tag as? Holder)?.frame

	/** A titled row of cards: (row, the strip to add cards to). */
	fun row(title: String): Pair<LinearLayout, LinearLayout> {
		val row = LinearLayout(context).apply {
			orientation = LinearLayout.VERTICAL
			clipChildren = false
			clipToPadding = false
			setPadding(0, Theme.dp(when (prefs.rowSpacing) { 0 -> 6; 2 -> 32; else -> 18 }), 0, 0)
		}
		if (title.isNotBlank()) row.addView(heading(context, title))
		val scroller = HorizontalScrollView(context).apply {
			isHorizontalScrollBarEnabled = false
			clipChildren = false
			clipToPadding = false
			overScrollMode = View.OVER_SCROLL_NEVER
			isFocusable = false
			descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
		}
		val strip = LinearLayout(context).apply {
			orientation = LinearLayout.HORIZONTAL
			clipChildren = false
			clipToPadding = false
			val v = when (prefs.rowSpacing) { 0 -> 12; 2 -> 22; else -> 18 }
			setPadding(Theme.dp(8), Theme.dp(v), Theme.dp(60), Theme.dp(v))
		}
		scroller.addView(strip)
		row.addView(scroller)
		return row to strip
	}

	/** Adds [item]'s card to a row strip ([at]: its place there, -1 = last; not [awake]: without its picture for now). */
	fun addTo(strip: LinearLayout, item: Item, onClick: (Item) -> Unit, onLong: (Item) -> Unit, at: Int = -1, awake: Boolean = true, onFocus: ((Item, View) -> Unit)? = null): View {
		val card = create()
		(card.tag as? Holder)?.asleep = !awake
		bind(card, item)
		card.setOnClickListener { onClick(item) }
		card.setOnLongClickListener {
			onLong(item)
			true
		}
		Theme.zoomOnFocus(card, zoom) { has -> if (has) onFocus?.invoke(item, card) }
		val lp = LinearLayout.LayoutParams(cardWidth, heightFor(cardWidth))
		lp.rightMargin = Theme.dp(22)
		strip.addView(card, at, lp)
		return card
	}
}

/** A grid of cards that asks for more when you get near its end. */
class CardAdapter(
	private val cards: Cards,
	/** The cards' width (changes with the page's card size; the grid makes new cards then). */
	var width: Int,
	private val onClick: (Item) -> Unit,
	private val onLong: (Item) -> Unit,
	private val onFocus: (Item) -> Unit,
	private val onNeedMore: () -> Unit,
) : RecyclerView.Adapter<CardAdapter.VH>() {
	class VH(view: View) : RecyclerView.ViewHolder(view)

	val items = ArrayList<Item>()
	var hasMore = false

	/** The selected card and its view (backdrop, previews). */
	var onCardFocus: ((Item, View) -> Unit)? = null

	/** A last card after everything, like "Refresh" at the end of Newest uploads. */
	var footer: Pair<String, () -> Unit>? = null

	private val showsFooter: Boolean get() = footer != null && !hasMore && items.isNotEmpty()

	/** The list ended (no more to load): shows the footer card. */
	fun ended() {
		if (hasMore) {
			hasMore = false
			if (showsFooter) notifyItemInserted(items.size)
		}
	}

	fun replace(list: List<Item>) {
		items.clear()
		items.addAll(list)
		notifyDataSetChanged()
	}

	fun append(list: List<Item>) {
		val known = HashSet(items.map { it.kind.name + it.id })
		val add = list.filter { known.add(it.kind.name + it.id) }
		if (add.isEmpty()) return
		val start = items.size
		items.addAll(add)
		notifyItemRangeInserted(start, add.size)
	}

	/** Takes cards out; the others stay as they are. */
	fun drop(gone: (Item) -> Boolean) {
		val footerWas = showsFooter
		for (i in items.size - 1 downTo 0) if (gone(items[i])) {
			items.removeAt(i)
			notifyItemRemoved(i)
		}
		if (footerWas && !showsFooter) notifyItemRemoved(items.size)
	}

	override fun getItemViewType(position: Int): Int = if (position >= items.size) 1 else 0

	override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
		if (viewType == 1) {
			val box = refreshCard(parent.context, cards.zoom)
			box.layoutParams = RecyclerView.LayoutParams(width, width * 9 / 16).apply {
				setMargins(Theme.dp(11), Theme.dp(14), Theme.dp(11), Theme.dp(14))
			}
			return VH(box)
		}
		val card = cards.create(width)
		card.layoutParams = RecyclerView.LayoutParams(width, cards.heightFor(width)).apply {
			setMargins(Theme.dp(11), Theme.dp(14), Theme.dp(11), Theme.dp(14))
		}
		return VH(card)
	}

	override fun getItemCount(): Int = items.size + if (showsFooter) 1 else 0

	override fun onBindViewHolder(holder: VH, position: Int) {
		if (position >= items.size) {
			val f = footer ?: return
			holder.itemView.findViewWithTag<TextView>("footer")?.text = f.first
			holder.itemView.setOnClickListener { f.second() }
			return
		}
		val item = items[position]
		cards.bind(holder.itemView, item)
		holder.itemView.setOnClickListener { onClick(item) }
		holder.itemView.setOnLongClickListener {
			onLong(item)
			true
		}
		val view = holder.itemView
		Theme.zoomOnFocus(view, cards.zoom) { has ->
			if (has) {
				onFocus(item)
				onCardFocus?.invoke(item, view)
			}
		}
		if (hasMore && position >= items.size - 12) onNeedMore()
	}
}
