package app.loltube.tv.ui

import android.content.Context
import android.graphics.Outline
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
import app.loltube.tv.Prefs
import app.loltube.tv.yt.DeArrow
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import java.util.concurrent.Executors

/** Builds the video, channel and playlist cards and the rows that hold them. */
class Cards(private val context: Context, private val prefs: Prefs) {
	private val deArrowPool = Executors.newFixedThreadPool(3)

	val cardWidth: Int
		get() = Theme.dp(
			when (prefs.cardSize) {
				0 -> 220
				2 -> 340
				3 -> 420
				else -> 280
			}
		)

	val zoom: Float get() = prefs.focusZoom.coerceIn(100, 130) / 100f

	private class Holder(
		val frame: FrameLayout,
		val image: ImageView,
		val duration: TextView,
		val badge: TextView,
		val progress: View,
		val progressTrack: View,
		val title: TextView,
		val channel: TextView,
		val meta: TextView,
		val width: Int,
	) {
		var item: Item? = null
	}

	/** An empty card [width] wide; fill it with [bind]. */
	fun create(width: Int = cardWidth): View {
		val height = width * 9 / 16
		val card = LinearLayout(context).apply {
			orientation = LinearLayout.VERTICAL
			isFocusable = true
			isClickable = true
			clipChildren = false
			clipToPadding = false
			layoutParams = ViewGroup.MarginLayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT)
		}
		val frame = FrameLayout(context).apply {
			background = Theme.rect(Theme.SURFACE, 12)
			foreground = Theme.states(null, Theme.rect(0, 12, Theme.ACCENT, 3))
			isDuplicateParentStateEnabled = true
			outlineProvider = object : ViewOutlineProvider() {
				override fun getOutline(view: View, outline: Outline) {
					outline.setRoundRect(0, 0, view.width, view.height, Theme.dpf(12f))
				}
			}
			clipToOutline = true
		}
		val image = ImageView(context).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
		frame.addView(image, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val duration = Theme.text(context, "", 12f, Theme.TEXT, Theme.bold).apply {
			background = Theme.rect(0xD9000000.toInt(), 6)
			setPadding(Theme.dp(6), Theme.dp(3), Theme.dp(6), Theme.dp(3))
		}
		frame.addView(duration, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
			setMargins(0, 0, Theme.dp(8), Theme.dp(10))
		})
		val badge = Theme.text(context, "", 11f, 0xFFFFFFFF.toInt(), Theme.bold).apply {
			background = Theme.rect(Theme.RED, 6)
			setPadding(Theme.dp(6), Theme.dp(3), Theme.dp(6), Theme.dp(3))
		}
		frame.addView(badge, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
			setMargins(Theme.dp(8), Theme.dp(8), 0, 0)
		})
		val track = View(context).apply { setBackgroundColor(0x66FFFFFF) }
		frame.addView(track, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(4), Gravity.BOTTOM))
		val progress = View(context).apply { setBackgroundColor(Theme.RED) }
		frame.addView(progress, FrameLayout.LayoutParams(0, Theme.dp(4), Gravity.BOTTOM or Gravity.START))
		card.addView(frame, LinearLayout.LayoutParams(width, height))

		val title = Theme.text(context, "", 14.5f, Theme.TEXT, Theme.bold, lines = 2).apply {
			setLineSpacing(Theme.dpf(1f), 1f)
		}
		card.addView(title, LinearLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(9) })
		val channel = Theme.text(context, "", 12.5f, Theme.TEXT2, Theme.medium)
		card.addView(channel, LinearLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(4) })
		val meta = Theme.text(context, "", 12f, Theme.TEXT3)
		card.addView(meta, LinearLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(2) })
		card.tag = Holder(frame, image, duration, badge, progress, track, title, channel, meta, width)
		Theme.zoomOnFocus(card, zoom)
		return card
	}

	fun itemOf(card: View): Item? = (card.tag as? Holder)?.item

	fun bind(card: View, item: Item) {
		val h = card.tag as? Holder ?: return
		h.item = item
		val round = item.kind == Kind.CHANNEL
		val imageParams = h.image.layoutParams as FrameLayout.LayoutParams
		if (round) {
			val side = h.width * 9 / 16 - Theme.dp(24)
			imageParams.width = side
			imageParams.height = side
			imageParams.gravity = Gravity.CENTER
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
			h.image.clipToOutline = false
		}
		h.image.layoutParams = imageParams
		Images.load(h.image, item.picture()) { bmp ->
			if (bmp == null && item.thumb != null && item.thumb != item.picture() && itemOf(card) === item) Images.load(h.image, item.thumb)
		}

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
			Kind.PLAYLIST -> {
				h.duration.text = "≡  PLAYLIST"
				h.duration.visibility = View.VISIBLE
			}
			else -> if (item.duration.isNotEmpty()) {
				h.duration.text = item.duration
				h.duration.visibility = View.VISIBLE
			}
		}
		if (item.progress > 0 && item.isVideo) {
			h.progressTrack.visibility = View.VISIBLE
			h.progress.visibility = View.VISIBLE
			val p = h.progress.layoutParams
			p.width = h.width * item.progress.coerceIn(0, 100) / 100
			h.progress.layoutParams = p
		} else {
			h.progressTrack.visibility = View.GONE
			h.progress.visibility = View.GONE
		}

		h.title.text = item.title
		h.title.gravity = if (round) Gravity.CENTER_HORIZONTAL else Gravity.START
		h.channel.text = item.channel
		h.channel.visibility = if (item.channel.isEmpty()) View.GONE else View.VISIBLE
		h.channel.gravity = if (round) Gravity.CENTER_HORIZONTAL else Gravity.START
		h.meta.text = item.meta
		h.meta.visibility = if (item.meta.isEmpty()) View.GONE else View.VISIBLE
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

	/** A titled row of cards: (row, the strip to add cards to). */
	fun row(title: String): Pair<LinearLayout, LinearLayout> {
		val row = LinearLayout(context).apply {
			orientation = LinearLayout.VERTICAL
			clipChildren = false
			clipToPadding = false
			setPadding(0, Theme.dp(14), 0, 0)
		}
		if (title.isNotBlank()) {
			row.addView(Theme.text(context, title, 19f, Theme.TEXT, Theme.bold).apply {
				setPadding(Theme.dp(4), 0, 0, 0)
			})
		}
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
			setPadding(Theme.dp(4), Theme.dp(14), Theme.dp(60), Theme.dp(16))
		}
		scroller.addView(strip)
		row.addView(scroller)
		return row to strip
	}

	/** Adds [item]'s card to a row strip. */
	fun addTo(strip: LinearLayout, item: Item, onClick: (Item) -> Unit, onLong: (Item) -> Unit, onFocus: ((Item, View) -> Unit)? = null): View {
		val card = create()
		bind(card, item)
		card.setOnClickListener { onClick(item) }
		card.setOnLongClickListener {
			onLong(item)
			true
		}
		Theme.zoomOnFocus(card, zoom) { has -> if (has) onFocus?.invoke(item, card) }
		val lp = LinearLayout.LayoutParams(cardWidth, ViewGroup.LayoutParams.WRAP_CONTENT)
		lp.rightMargin = Theme.dp(18)
		strip.addView(card, lp)
		return card
	}
}

/** A grid of cards that asks for more when you get near its end. */
class CardAdapter(
	private val cards: Cards,
	private val width: Int,
	private val onClick: (Item) -> Unit,
	private val onLong: (Item) -> Unit,
	private val onFocus: (Item) -> Unit,
	private val onNeedMore: () -> Unit,
) : RecyclerView.Adapter<CardAdapter.VH>() {
	class VH(view: View) : RecyclerView.ViewHolder(view)

	val items = ArrayList<Item>()
	var hasMore = false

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

	override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
		val card = cards.create(width)
		card.layoutParams = RecyclerView.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			setMargins(Theme.dp(9), Theme.dp(12), Theme.dp(9), Theme.dp(12))
		}
		return VH(card)
	}

	override fun getItemCount(): Int = items.size

	override fun onBindViewHolder(holder: VH, position: Int) {
		val item = items[position]
		cards.bind(holder.itemView, item)
		holder.itemView.setOnClickListener { onClick(item) }
		holder.itemView.setOnLongClickListener {
			onLong(item)
			true
		}
		Theme.zoomOnFocus(holder.itemView, cards.zoom) { has -> if (has) onFocus(item) }
		if (hasMore && position >= items.size - 12) onNeedMore()
	}
}
