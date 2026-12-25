package app.loltube.tv.ui

import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import app.loltube.tv.R

/** A page that can load its videos again from YouTube in place (the ↻ buttons, the red key). */
interface Refreshable {
	/** [fromEnd]: pressed at the end of the page, so it goes back to the top with the new videos. */
	fun refresh(fromEnd: Boolean)
}

/** "Refresh" as the last card of a row or a grid (its text is tagged "footer"). */
fun refreshCard(context: Context, zoom: Float): LinearLayout {
	val box = LinearLayout(context).apply {
		orientation = LinearLayout.VERTICAL
		gravity = Gravity.CENTER
		isFocusable = true
		isClickable = true
		background = Theme.states3(
			Theme.rect(Theme.SURFACE, Theme.cardRadius, Theme.BORDER, 1),
			Theme.rect(Theme.SURFACE, Theme.cardRadius, Theme.BORDER, 1),
			Theme.rect(Theme.ACCENT_DIM, Theme.cardRadius, Theme.ACCENT, Theme.ringWidth),
		)
	}
	box.addView(ImageView(context).apply {
		setImageResource(R.drawable.ic_refresh)
		imageTintList = Theme.navColors()
		isDuplicateParentStateEnabled = true
	}, LinearLayout.LayoutParams(Theme.dp(34), Theme.dp(34)))
	box.addView(Theme.text(context, "Refresh", 16f, Theme.TEXT, Theme.bold, lines = 2).apply {
		setTextColor(Theme.rowColors())
		isDuplicateParentStateEnabled = true
		gravity = Gravity.CENTER
		setPadding(Theme.dp(10), Theme.dp(10), Theme.dp(10), 0)
		tag = "footer"
	})
	Shine.prepare(box, box, Theme.dpf(Theme.cardRadius.toFloat()))
	Theme.zoomOnFocus(box, zoom)
	return box
}

/**
 * The small ↻ at the top of a page: just the icon until it's selected ("Refresh"), then "Refreshing…", then for a few
 * seconds what came of it ("Up to date", "3 new").
 */
class RefreshChip(context: Context, onClick: () -> Unit) {
	val view = LinearLayout(context).apply {
		orientation = LinearLayout.HORIZONTAL
		gravity = Gravity.CENTER_VERTICAL
		isFocusable = true
		isClickable = true
		background = Theme.pillBackground()
		minimumHeight = Theme.dp(36)
		setPadding(Theme.dp(10), Theme.dp(6), Theme.dp(10), Theme.dp(6))
		contentDescription = "Refresh"
		setOnClickListener { onClick() }
	}
	private val label = Theme.text(context, "", 13f, Theme.TEXT, Theme.bold).apply {
		setTextColor(Theme.pillColors())
		isDuplicateParentStateEnabled = true
	}
	private var busy = false
	private var note: String? = null
	private var focused = false
	private val clear = Runnable {
		note = null
		update()
	}

	init {
		view.addView(ImageView(context).apply {
			setImageResource(R.drawable.ic_refresh)
			imageTintList = Theme.pillColors()
			isDuplicateParentStateEnabled = true
		}, LinearLayout.LayoutParams(Theme.dp(18), Theme.dp(18)))
		view.addView(label, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = Theme.dp(6) })
		Theme.zoomOnFocus(view, 1.06f) { has ->
			focused = has
			update()
		}
		update()
	}

	val isBusy: Boolean get() = busy

	fun busy() {
		view.removeCallbacks(clear)
		busy = true
		note = null
		update()
	}

	fun done(text: String) {
		busy = false
		note = text
		update()
		view.removeCallbacks(clear)
		view.postDelayed(clear, 4000)
	}

	private fun update() {
		val t = when {
			busy -> "Refreshing…"
			note != null -> note!!
			focused -> "Refresh"
			else -> ""
		}
		label.text = t
		label.visibility = if (t.isEmpty()) View.GONE else View.VISIBLE
	}

	companion object {
		/** "Up to date" / "1 new" / "12 new". */
		fun result(fresh: Int): String = if (fresh <= 0) "Up to date" else "$fresh new"
	}
}
