package app.loltube.tv

import android.content.Context
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import android.util.DisplayMetrics
import android.view.WindowManager
import org.json.JSONObject

/**
 * What this TV's video chip plays: for each format YouTube sends (AV1, VP9, H.264, HEVC), the tallest picture a
 * hardware decoder plays at 30 and at 60 frames a second, and the screen's own height. The WebView would also take
 * formats it can only decode on the processor (AV1, 8K), which stutters on a TV; the page keeps only the streams the
 * chip plays, the way a Samsung TV (Tizen) only offers what its chip plays.
 */
object VideoCaps {
	private val MIMES = linkedMapOf(
		"av01" to "video/av01",
		"vp09" to "video/x-vnd.on2.vp9",
		"avc1" to "video/avc",
		"hev1" to "video/hevc",
	)
	private val HEIGHTS = intArrayOf(4320, 2160, 1440, 1080, 720, 480, 360)

	@Volatile
	private var cached: JSONObject? = null

	/** {hw: {av01: {h30, h60}, vp09: {...}, ...}, screen: 2160}; 0 = no hardware decoder for that. */
	fun get(context: Context): JSONObject = cached ?: build(context).also { cached = it }

	private fun hardware(info: MediaCodecInfo): Boolean {
		if (Build.VERSION.SDK_INT >= 29) return info.isHardwareAccelerated && !info.isAlias
		val n = info.name.lowercase()
		return !(n.startsWith("omx.google.") || n.startsWith("c2.android.") || n.contains(".sw.") || n.endsWith(".sw"))
	}

	private fun fits(vc: MediaCodecInfo.VideoCapabilities, height: Int, fps: Double): Boolean = try {
		vc.areSizeAndRateSupported(height * 16 / 9, height, fps)
	} catch (e: Exception) {
		false
	}

	private fun build(context: Context): JSONObject {
		val hw = JSONObject()
		try {
			val infos = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
			for ((key, mime) in MIMES) {
				var h30 = 0
				var h60 = 0
				for (info in infos) {
					if (info.isEncoder || !hardware(info)) continue
					if (info.supportedTypes.none { it.equals(mime, ignoreCase = true) }) continue
					val vc = try {
						info.getCapabilitiesForType(mime).videoCapabilities
					} catch (e: Exception) {
						null
					} ?: continue
					for (height in HEIGHTS) {
						if (height > h30 && fits(vc, height, 30.0)) h30 = height
						if (height > h60 && fits(vc, height, 60.0)) h60 = height
					}
				}
				hw.put(key, JSONObject().put("h30", h30).put("h60", h60))
			}
		} catch (e: Exception) {
			return JSONObject() // unknown: the page keeps every stream, as before
		}
		return JSONObject().put("hw", hw).put("screen", screenHeight(context))
	}

	/** The screen's tallest mode: a 4K TV often draws its menus at 1080p but plays video at 2160p. */
	@Suppress("DEPRECATION")
	private fun screenHeight(context: Context): Int = try {
		val display = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
		var height = 0
		for (mode in display.supportedModes) height = maxOf(height, minOf(mode.physicalWidth, mode.physicalHeight))
		if (height == 0) {
			val dm = DisplayMetrics()
			display.getRealMetrics(dm)
			height = minOf(dm.widthPixels, dm.heightPixels)
		}
		height
	} catch (e: Exception) {
		0
	}
}
