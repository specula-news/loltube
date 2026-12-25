package app.loltube.tv.ui

import android.app.Activity
import android.app.Dialog
import android.graphics.drawable.ColorDrawable
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** One choice in a menu. [checked]: null = no tick column, true/false = ticked or not. */
class MenuItem(
	val label: String,
	val hint: String = "",
	val checked: Boolean? = null,
	val icon: Int = 0,
	/** Keep the menu open after choosing (e.g. a toggle you may flip again). */
	val stay: Boolean = false,
	/** In a menu that stays open: whether it is ticked now, and what its hint says now (asked again after each choice). */
	val ticked: (() -> Boolean)? = null,
	val says: (() -> String)? = null,
	val action: () -> Unit,
)

/**
 * Menus and messages as a panel on the right. The list scrolls with the selection (the same scrolling as the
 * pages), so the selected line can never end up below the screen.
 */
object Menus {
	fun show(
		activity: Activity,
		title: String,
		items: List<MenuItem>,
		subtitle: String = "",
		body: String = "",
		wide: Boolean = false,
		onClose: (() -> Unit)? = null,
		/** A narrow column at the right edge (about a fifth of the screen), the rest left undimmed (comments). */
		side: Boolean = false,
		/** With [side]: at the left edge instead. */
		left: Boolean = false,
	): Dialog {
		val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen)
		val root = FrameLayout(activity).apply { setBackgroundColor(if (side) 0 else 0x99000000.toInt()) }
		val panel = LinearLayout(activity).apply {
			orientation = LinearLayout.VERTICAL
			background = Theme.hud(20)
			setPadding(Theme.dp(10), Theme.dp(22), Theme.dp(10), Theme.dp(14))
			elevation = Theme.dpf(16f)
		}
		panel.addView(Theme.text(activity, title, 22f, Theme.TEXT, Theme.display, lines = 2).apply {
			setPadding(Theme.dp(16), 0, Theme.dp(16), Theme.dp(4))
		})
		if (subtitle.isNotEmpty()) {
			panel.addView(Theme.text(activity, subtitle, 13f, Theme.TEXT2, lines = 3).apply {
				setPadding(Theme.dp(16), Theme.dp(2), Theme.dp(16), Theme.dp(6))
			})
		}
		val scroll = TvScrollView(activity).apply { isVerticalScrollBarEnabled = true }
		val list = LinearLayout(activity).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(0, Theme.dp(8), 0, Theme.dp(8))
		}
		scroll.addView(list, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		if (body.isNotEmpty()) {
			list.addView(Theme.text(activity, body, 15f, Theme.TEXT, lines = 0).apply {
				setPadding(Theme.dp(16), Theme.dp(4), Theme.dp(16), Theme.dp(14))
				setLineSpacing(Theme.dpf(3f), 1f)
				// A long message scrolls too: each paragraph can take the selection when there are no choices.
				isFocusable = items.isEmpty()
			})
		}
		var first: View? = null
		var checkedRow: View? = null
		val again = ArrayList<() -> Unit>()
		for (item in items) {
			val row = row(activity, item, side, again)
			row.setOnClickListener {
				if (!item.stay) dialog.dismiss()
				item.action()
				if (item.stay) again.forEach { it() }
			}
			list.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
				bottomMargin = Theme.dp(4)
			})
			if (first == null) first = row
			if ((item.ticked?.invoke() ?: item.checked) == true && checkedRow == null) checkedRow = row
		}
		panel.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		if (side) {
			val screen = activity.resources.displayMetrics.widthPixels
			val width = maxOf(screen / 5, Theme.dp(210))
			panel.setPadding(Theme.dp(4), Theme.dp(16), Theme.dp(4), Theme.dp(10))
			root.addView(panel, FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.MATCH_PARENT, if (left) Gravity.START else Gravity.END).apply {
				setMargins(if (left) Theme.dp(16) else 0, Theme.dp(16), if (left) 0 else Theme.dp(16), Theme.dp(16))
			})
		} else {
			val width = Theme.dp(if (wide) 620 else 440)
			root.addView(panel, FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.END or Gravity.CENTER_VERTICAL).apply {
				setMargins(Theme.dp(28), Theme.dp(28), Theme.dp(36), Theme.dp(28))
			})
		}
		dialog.setContentView(root)
		dialog.window?.let { w ->
			w.setBackgroundDrawable(ColorDrawable(0))
			w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
			w.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
		}
		dialog.setOnDismissListener { onClose?.invoke() }
		dialog.show()
		val target = checkedRow ?: first
		root.post { target?.requestFocus() }
		return dialog
	}

	/** [again]: gets what the line does when a choice was made in a menu that stays open. */
	private fun row(activity: Activity, item: MenuItem, narrow: Boolean = false, again: MutableList<() -> Unit>? = null): View {
		val row = LinearLayout(activity).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.rowBackground()
			if (narrow) setPadding(Theme.dp(10), Theme.dp(8), Theme.dp(10), Theme.dp(8))
			else setPadding(Theme.dp(16), Theme.dp(12), Theme.dp(16), Theme.dp(12))
		}
		val colors = Theme.rowColors()
		val faint = Theme.rowColors2()
		if (item.icon != 0) {
			row.addView(ImageView(activity).apply {
				setImageResource(item.icon)
				imageTintList = colors
				isDuplicateParentStateEnabled = true
			}, LinearLayout.LayoutParams(Theme.dp(22), Theme.dp(22)).apply { rightMargin = Theme.dp(14) })
		}
		val texts = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
		texts.addView(Theme.text(activity, item.label, if (narrow) 13f else 16f, Theme.TEXT, Theme.medium, lines = 2).apply {
			setTextColor(colors)
			isDuplicateParentStateEnabled = true
		})
		val hint = item.says?.invoke() ?: item.hint
		if (hint.isNotEmpty()) {
			texts.addView(Theme.text(activity, hint, if (narrow) 12f else 12.5f, Theme.TEXT2, lines = if (narrow) 12 else 3).apply {
				setTextColor(faint)
				isDuplicateParentStateEnabled = true
				setPadding(0, Theme.dp(3), 0, 0)
				item.says?.let { says -> again?.add { text = says() } }
			})
		}
		texts.isDuplicateParentStateEnabled = true
		row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		val checked = item.ticked?.invoke() ?: item.checked
		if (checked != null) {
			row.addView(TextView(activity).apply {
				text = if (checked) "✓" else ""
				item.ticked?.let { ticked -> again?.add { text = if (ticked()) "✓" else "" } }
				textSize = 18f
				typeface = Theme.bold
				setTextColor(colors)
				isDuplicateParentStateEnabled = true
				gravity = Gravity.END
			}, LinearLayout.LayoutParams(Theme.dp(28), ViewGroup.LayoutParams.WRAP_CONTENT))
		}
		return row
	}

	/** A message with an OK button (and more [buttons] if given). */
	fun message(activity: Activity, title: String, text: String, buttons: List<MenuItem> = listOf(MenuItem("OK") {})): Dialog =
		show(activity, title, buttons, body = text, wide = true)

	/** Asks for a line of text (an address, a name). */
	fun input(activity: Activity, title: String, hint: String, initial: String, subtitle: String = "", password: Boolean = false, onDone: (String) -> Unit) {
		val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen)
		val root = FrameLayout(activity).apply { setBackgroundColor(0x99000000.toInt()) }
		val panel = LinearLayout(activity).apply {
			orientation = LinearLayout.VERTICAL
			background = Theme.hud(20)
			setPadding(Theme.dp(26), Theme.dp(22), Theme.dp(26), Theme.dp(22))
		}
		panel.addView(Theme.text(activity, title, 22f, Theme.TEXT, Theme.display))
		if (subtitle.isNotEmpty()) panel.addView(Theme.text(activity, subtitle, 13f, Theme.TEXT2, lines = 4).apply { setPadding(0, Theme.dp(6), 0, 0) })
		val edit = EditText(activity).apply {
			setText(initial)
			this.hint = hint
			setSingleLine()
			inputType = if (password) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
			if (password) transformationMethod = android.text.method.PasswordTransformationMethod.getInstance()
			imeOptions = EditorInfo.IME_ACTION_DONE
			setTextColor(Theme.TEXT)
			setHintTextColor(Theme.TEXT3)
			typeface = Theme.medium
			textSize = 18f
			background = Theme.states(Theme.rect(Theme.PILL_IDLE, 12, Theme.BORDER, 1), Theme.rect(Theme.ACCENT_DIM, 12, Theme.ACCENT, 2))
			setPadding(Theme.dp(16), Theme.dp(12), Theme.dp(16), Theme.dp(12))
		}
		panel.addView(edit, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(16) })
		val buttons = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
		fun button(label: String, onClick: () -> Unit) {
			val b = pill(activity, label, 0) { onClick() }
			buttons.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(12) })
		}
		button(if (password) "Sign in" else "Save") {
			dialog.dismiss()
			onDone(if (password) edit.text.toString() else edit.text.toString().trim())
		}
		button("Cancel") { dialog.dismiss() }
		panel.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(18) })
		edit.setOnEditorActionListener { _, actionId, event ->
			if (actionId == EditorInfo.IME_ACTION_DONE || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
				dialog.dismiss()
				onDone(if (password) edit.text.toString() else edit.text.toString().trim())
				true
			} else false
		}
		root.addView(panel, FrameLayout.LayoutParams(Theme.dp(620), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
		dialog.setContentView(root)
		dialog.window?.setBackgroundDrawable(ColorDrawable(0))
		dialog.show()
		root.post { edit.requestFocus() }
	}
}
