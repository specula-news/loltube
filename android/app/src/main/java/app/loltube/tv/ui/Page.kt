package app.loltube.tv.ui

import android.content.Context
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import app.loltube.tv.MainActivity

/** A screen to the right of the menu. */
abstract class Page(val main: MainActivity) {
	abstract val view: View

	/** The menu entry this page belongs to ("home", "subscriptions"…). */
	open val navId: String = ""

	/** Where the selection was, to come back to it. */
	var lastFocus: View? = null

	/** Called when the page is shown. Start loading here. */
	open fun onShow() {}

	open fun onHide() {}

	/** Back from the player or another page. */
	open fun onReturn() {}

	/** Signed in or out. */
	open fun onAccountChanged() {}

	/** Moves the selection into the page; false when there is nothing to select yet. */
	abstract fun focusFirst(): Boolean

	fun restoreFocus(): Boolean {
		val l = lastFocus
		if (l != null && l.isAttachedToWindow && l.isShown && l.requestFocus()) return true
		return focusFirst()
	}

	/** BACK while the page has the selection. True = handled. */
	open fun onBack(): Boolean = false

	/** A key press while the page has the selection, before normal moving. True = handled. */
	open fun onKey(event: KeyEvent): Boolean = false
}

/** "Loading…", "Nothing here" with a button, or the content: one of them at a time. */
class StateBox(private val context: Context) {
	val view = FrameLayout(context)
	private val spinner = ProgressBar(context).apply {
		isIndeterminate = true
		indeterminateTintList = android.content.res.ColorStateList.valueOf(Theme.ACCENT)
	}
	private val message = LinearLayout(context).apply {
		orientation = LinearLayout.VERTICAL
		gravity = Gravity.CENTER_HORIZONTAL
	}
	var button: View? = null
		private set

	init {
		view.addView(spinner, FrameLayout.LayoutParams(Theme.dp(54), Theme.dp(54), Gravity.CENTER))
		view.addView(message, FrameLayout.LayoutParams(Theme.dp(560), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
		message.visibility = View.GONE
	}

	fun loading() {
		view.visibility = View.VISIBLE
		spinner.visibility = View.VISIBLE
		message.visibility = View.GONE
		button = null
	}

	fun hide() {
		view.visibility = View.GONE
		button = null
	}

	fun show(title: String, text: String, buttonLabel: String? = null, onButton: (() -> Unit)? = null, second: Pair<String, () -> Unit>? = null) {
		view.visibility = View.VISIBLE
		spinner.visibility = View.GONE
		message.visibility = View.VISIBLE
		message.removeAllViews()
		message.addView(Theme.text(context, title, 26f, Theme.TEXT, Theme.display, lines = 2).apply { gravity = Gravity.CENTER })
		if (text.isNotEmpty()) {
			message.addView(Theme.text(context, text, 15f, Theme.TEXT2, lines = 6).apply {
				gravity = Gravity.CENTER
				setPadding(0, Theme.dp(10), 0, 0)
				setLineSpacing(Theme.dpf(2f), 1f)
			})
		}
		button = null
		val row = LinearLayout(context).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER
		}
		if (buttonLabel != null && onButton != null) button = pill(context, buttonLabel, 0) { onButton() }.also { row.addView(it, pillParams()) }
		if (second != null) row.addView(pill(context, second.first, 0) { second.second() }, pillParams())
		if (row.childCount > 0) message.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(22) })
	}

	private fun pillParams() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
		leftMargin = Theme.dp(6)
		rightMargin = Theme.dp(6)
	}
}

/** A rounded button with an optional icon; amber when selected. */
fun pill(context: Context, label: String, icon: Int, onClick: () -> Unit): View {
	val box = LinearLayout(context).apply {
		orientation = LinearLayout.HORIZONTAL
		gravity = Gravity.CENTER_VERTICAL
		isFocusable = true
		isClickable = true
		background = Theme.states(Theme.rect(Theme.SURFACE2, 22), Theme.rect(Theme.ACCENT, 22))
		setPadding(Theme.dp(if (icon != 0) 16 else 22), Theme.dp(10), Theme.dp(22), Theme.dp(10))
		setOnClickListener { onClick() }
	}
	val colors = Theme.textColors(Theme.TEXT, Theme.ACCENT_DARK)
	if (icon != 0) {
		box.addView(android.widget.ImageView(context).apply {
			setImageResource(icon)
			imageTintList = colors
			isDuplicateParentStateEnabled = true
		}, LinearLayout.LayoutParams(Theme.dp(20), Theme.dp(20)).apply { rightMargin = Theme.dp(8) })
	}
	box.addView(Theme.text(context, label, 15f, Theme.TEXT, Theme.bold).apply {
		setTextColor(colors)
		isDuplicateParentStateEnabled = true
	})
	Theme.zoomOnFocus(box, 1.05f)
	return box
}
