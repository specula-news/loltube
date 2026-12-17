package app.loltube.tv.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.view.View

/** The player's timeline: played, loaded, SponsorBlock parts and chapters' marks. */
class TimeBar(context: Context) : View(context) {
	var duration = 0L
	var position = 0L
	var buffered = 0L

	/** (start, end, color) */
	var marks: List<Triple<Long, Long, Int>> = emptyList()
		set(value) {
			field = value
			invalidate()
		}

	/** Where chapters start: a small gap in the bar at each one (none at the very start). */
	var chapters: List<Long> = emptyList()
		set(value) {
			field = value
			invalidate()
		}

	private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
	private val rect = RectF()

	init {
		isFocusable = true
		minimumHeight = Theme.dp(28)
	}

	fun update(position: Long, buffered: Long, duration: Long) {
		this.position = position
		this.buffered = buffered
		this.duration = duration
		invalidate()
	}

	override fun onDraw(canvas: Canvas) {
		super.onDraw(canvas)
		val h = if (isFocused) Theme.dpf(10f) else Theme.dpf(6f)
		val cy = height / 2f
		val left = Theme.dpf(10f)
		val right = width - Theme.dpf(10f)
		val w = right - left
		val r = h / 2
		fun x(t: Long): Float = if (duration <= 0) left else left + w * (t.coerceIn(0, duration).toFloat() / duration)
		rect.set(left, cy - h / 2, right, cy + h / 2)
		paint.color = 0x55FFFFFF
		canvas.drawRoundRect(rect, r, r, paint)
		rect.set(left, cy - h / 2, x(buffered), cy + h / 2)
		paint.color = 0x88FFFFFF.toInt()
		canvas.drawRoundRect(rect, r, r, paint)
		rect.set(left, cy - h / 2, x(position), cy + h / 2)
		paint.color = Theme.ACCENT
		canvas.drawRoundRect(rect, r, r, paint)
		for ((s, e, color) in marks) {
			rect.set(x(s), cy - h / 2, maxOf(x(e), x(s) + Theme.dpf(2f)), cy + h / 2)
			paint.color = color
			canvas.drawRect(rect, paint)
		}
		if (chapters.isNotEmpty() && duration > 0) {
			paint.color = 0xCC000000.toInt()
			val gap = Theme.dpf(2.5f)
			for (t in chapters) {
				if (t <= 0 || t >= duration) continue
				val cx = x(t)
				rect.set(cx - gap / 2, cy - h / 2 - Theme.dpf(1f), cx + gap / 2, cy + h / 2 + Theme.dpf(1f))
				canvas.drawRect(rect, paint)
			}
		}
		if (isFocused) {
			paint.color = 0xFFFFFFFF.toInt()
			canvas.drawCircle(x(position), cy, Theme.dpf(11f), paint)
		}
	}

	override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: android.graphics.Rect?) {
		super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
		invalidate()
	}
}
