package app.loltube.tv.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.util.TypedValue
import android.view.View
import android.widget.TextView

/** The Lolish amber look: colors, fonts and the shapes everything is drawn with. */
object Theme {
	const val BG = 0xFF131110.toInt()
	const val SURFACE = 0xFF1D1A16.toInt()
	const val SURFACE2 = 0xFF2A251F.toInt()
	const val SURFACE3 = 0xFF3A332A.toInt()
	const val ACCENT = 0xFFF0A63A.toInt()
	const val ACCENT_DARK = 0xFF1A1206.toInt()
	const val TEXT = 0xFFF5EDDD.toInt()
	const val TEXT2 = 0xFFB3A895.toInt()
	const val TEXT3 = 0xFF7D7466.toInt()
	const val RED = 0xFFE5484D.toInt()
	const val GREEN = 0xFF46A758.toInt()

	var regular: Typeface = Typeface.DEFAULT
		private set
	var medium: Typeface = Typeface.DEFAULT
		private set
	var bold: Typeface = Typeface.DEFAULT_BOLD
		private set
	var display: Typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD_ITALIC)
		private set

	private var density = 1f

	fun init(context: Context) {
		density = context.resources.displayMetrics.density
		val assets = context.assets
		fun font(name: String, fallback: Typeface): Typeface = try {
			Typeface.createFromAsset(assets, "fonts/$name")
		} catch (e: Exception) {
			fallback
		}
		regular = font("dmsans_regular.ttf", Typeface.DEFAULT)
		medium = font("dmsans_medium.ttf", Typeface.create("sans-serif-medium", Typeface.NORMAL))
		bold = font("dmsans_bold.ttf", Typeface.DEFAULT_BOLD)
		display = font("fraunces_black_italic.ttf", Typeface.create(Typeface.SERIF, Typeface.BOLD_ITALIC))
	}

	fun dp(v: Int): Int = (v * density + 0.5f).toInt()
	fun dpf(v: Float): Float = v * density

	fun rect(color: Int, radiusDp: Int, strokeColor: Int = 0, strokeDp: Int = 0): GradientDrawable = GradientDrawable().apply {
		shape = GradientDrawable.RECTANGLE
		cornerRadius = dpf(radiusDp.toFloat())
		setColor(color)
		if (strokeDp > 0) setStroke(dp(strokeDp), strokeColor)
	}

	fun oval(color: Int): GradientDrawable = GradientDrawable().apply {
		shape = GradientDrawable.OVAL
		setColor(color)
	}

	/** [normal] background, [focused] when selected with the remote. */
	fun states(normal: Drawable?, focused: Drawable?): StateListDrawable = StateListDrawable().apply {
		addState(intArrayOf(android.R.attr.state_focused), focused)
		addState(intArrayOf(android.R.attr.state_selected), focused)
		addState(intArrayOf(), normal)
	}

	fun textColors(normal: Int, focused: Int): ColorStateList = ColorStateList(
		arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf(android.R.attr.state_selected), intArrayOf()),
		intArrayOf(focused, focused, normal),
	)

	fun text(context: Context, value: CharSequence, sizeSp: Float, color: Int = TEXT, face: Typeface = regular, lines: Int = 1): TextView =
		TextView(context).apply {
			text = value
			typeface = face
			setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
			setTextColor(color)
			includeFontPadding = false
			if (lines > 0) {
				maxLines = lines
				ellipsize = android.text.TextUtils.TruncateAt.END
			}
		}

	/** Grows a little when selected. */
	fun zoomOnFocus(view: View, scale: Float, also: ((Boolean) -> Unit)? = null) {
		view.setOnFocusChangeListener { v, has ->
			v.animate().scaleX(if (has) scale else 1f).scaleY(if (has) scale else 1f).setDuration(130L).start()
			v.translationZ = if (has) dpf(8f) else 0f
			also?.invoke(has)
		}
	}
}
