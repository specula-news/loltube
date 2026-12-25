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

/** Lolflix's "Lolish amber" look: the same colors, fonts and shapes as Lolish's Project. */
object Theme {
	const val BG = 0xFF131110.toInt()
	const val BAR = 0xFF171412.toInt()
	const val SURFACE = 0xFF1D1A16.toInt()
	const val SURFACE2 = 0xFF27221C.toInt()
	/** Lolflix's border color. */
	const val SURFACE3 = 0xFF3B342A.toInt()
	const val BORDER = 0xFF3B342A.toInt()
	const val DIVIDER = 0xFF2E2820.toInt()
	/** The accent colour (Settings › Colours & text); amber by default. */
	var ACCENT = 0xFFF0A63A.toInt()
		private set
	var ACCENT_DIM = 0xFF382A18.toInt()
		private set
	/** Text on an amber background. */
	const val ACCENT_DARK = 0xFF131110.toInt()
	const val TEXT = 0xFFF5EDDD.toInt()
	const val TEXT2 = 0xFFB3A895.toInt()
	const val TEXT3 = 0xFF7A7166.toInt()
	const val HAIRLINE = 0x1FF5EDDD
	const val HUD = 0xF21D1A16.toInt()
	const val PILL_IDLE = 0xE61D1A16.toInt()
	const val TAG = 0xE6131110.toInt()
	const val RED = 0xFFE5675A.toInt()
	const val GREEN = 0xFF8ED3A2.toInt()

	var regular: Typeface = Typeface.DEFAULT
		private set
	var medium: Typeface = Typeface.DEFAULT
		private set
	var bold: Typeface = Typeface.DEFAULT_BOLD
		private set
	var display: Typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD_ITALIC)
		private set

	private var density = 1f

	/** Text size from Settings (1 = normal). */
	var textScale = 1f
		private set

	/** Card corners and the selected card's ring, in dp. */
	var cardRadius = 12
		private set
	var ringWidth = 4
		private set

	/** Reads the colours and sizes chosen in Settings. */
	fun apply(context: Context, prefs: app.loltube.tv.Prefs) {
		val accent = app.loltube.tv.Prefs.ACCENTS.getOrNull(prefs.accent)?.second ?: 0xFFF0A63A.toInt()
		ACCENT = accent
		ACCENT_DIM = blend(accent, BG, 0.2f)
		textScale = prefs.textScale.coerceIn(80, 150) / 100f
		cardRadius = prefs.cardRadius.coerceIn(0, 24)
		ringWidth = prefs.ringWidth.coerceIn(1, 8)
		motion(context, prefs)
	}

	/** The selected card's animation, as chosen; works at once. */
	fun motion(context: Context, prefs: app.loltube.tv.Prefs) =
		Shine.set(context, prefs.shine, prefs.shineStyle.coerceIn(0, Shine.STYLES.lastIndex), prefs.shineSpeed.coerceIn(0, Shine.SPEEDS.lastIndex))

	/** [a] over [b] at [amount] (0..1). */
	private fun blend(a: Int, b: Int, amount: Float): Int {
		fun ch(shift: Int): Int {
			val x = (a shr shift) and 0xFF
			val y = (b shr shift) and 0xFF
			return (y + (x - y) * amount).toInt().coerceIn(0, 255)
		}
		return (0xFF shl 24) or (ch(16) shl 16) or (ch(8) shl 8) or ch(0)
	}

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

	/** [normal] background, [focused] when selected with the remote (also when marked "selected"). */
	fun states(normal: Drawable?, focused: Drawable?): StateListDrawable = StateListDrawable().apply {
		addState(intArrayOf(android.R.attr.state_focused), focused)
		addState(intArrayOf(android.R.attr.state_selected), focused)
		addState(intArrayOf(), normal)
	}

	/** Separate looks for focused, selected (the current page) and normal. */
	fun states3(normal: Drawable?, selected: Drawable?, focused: Drawable?): StateListDrawable = StateListDrawable().apply {
		setEnterFadeDuration(140)
		setExitFadeDuration(180)
		addState(intArrayOf(android.R.attr.state_focused), focused)
		addState(intArrayOf(android.R.attr.state_selected), selected)
		addState(intArrayOf(), normal)
	}

	fun textColors(normal: Int, focused: Int): ColorStateList = ColorStateList(
		arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf(android.R.attr.state_selected), intArrayOf()),
		intArrayOf(focused, focused, normal),
	)

	/** Lolflix's menu items: amber text, a dim amber background when chosen, an amber ring when selected. */
	fun navBackground(): StateListDrawable = states3(rect(0, 12), rect(ACCENT_DIM, 12), rect(ACCENT_DIM, 12, ACCENT, 2))

	fun navColors(): ColorStateList = textColors(TEXT2, ACCENT)

	/** Lolflix's buttons ("More info"): dark with a thin border, amber when selected. */
	fun pillBackground(): StateListDrawable = states3(rect(PILL_IDLE, 24, BORDER, 1), rect(ACCENT_DIM, 24, ACCENT, 2), rect(ACCENT, 24))

	fun pillColors(): ColorStateList = ColorStateList(
		arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf(android.R.attr.state_selected), intArrayOf()),
		intArrayOf(ACCENT_DARK, ACCENT, TEXT),
	)

	/** Lolflix's main button ("Play"): light, amber when selected. */
	fun primaryBackground(): StateListDrawable = states3(rect(TEXT, 24), rect(TEXT, 24), rect(ACCENT, 24, TEXT, 2))

	fun primaryColors(): ColorStateList = ColorStateList.valueOf(ACCENT_DARK)

	/** The ring around a selected card (Lolflix's card_focus). */
	fun cardRing(): StateListDrawable = states3(rect(0, cardRadius, HAIRLINE, 1), rect(0, cardRadius, HAIRLINE, 1), rect(0, cardRadius, ACCENT, ringWidth))

	/** Lolflix's list rows (Settings, menus): plain, dim amber with an amber ring when selected. */
	fun rowBackground(): StateListDrawable = states(rect(0, 12), rect(ACCENT_DIM, 12, ACCENT, 2))

	fun rowColors(): ColorStateList = textColors(TEXT, ACCENT)

	fun rowColors2(): ColorStateList = textColors(TEXT2, (ACCENT and 0x00FFFFFF) or (0xCC shl 24))

	/** Panels and menus (Lolflix's bg_hud). */
	fun hud(radiusDp: Int = 16): GradientDrawable = rect(HUD, radiusDp, BORDER, 1)

	fun text(context: Context, value: CharSequence, sizeSp: Float, color: Int = TEXT, face: Typeface = regular, lines: Int = 1): TextView =
		TextView(context).apply {
			text = value
			typeface = face
			setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp * textScale)
			setTextColor(color)
			includeFontPadding = false
			if (lines > 0) {
				maxLines = lines
				ellipsize = android.text.TextUtils.TruncateAt.END
			}
		}

	/** Springs up when selected; a card also shines ([Shine], prepared when it was made). */
	fun zoomOnFocus(view: View, scale: Float, also: ((Boolean) -> Unit)? = null) {
		view.setOnFocusChangeListener { v, has ->
			Shine.focus(v, has, scale, ACCENT)
			v.translationZ = if (has) dpf(8f) else 0f
			also?.invoke(has)
		}
	}
}
