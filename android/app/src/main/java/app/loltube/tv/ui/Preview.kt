package app.loltube.tv.ui

import android.os.Handler
import android.os.Looper
import android.view.TextureView
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.Playback
import app.loltube.tv.yt.Streams
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * A short preview, with sound, of the selected video inside its card or the Home banner, after you stay on it
 * for a few seconds (Settings › Look & Home › Previews).
 */
class Preview(private val main: MainActivity) {
	private val handler = Handler(Looper.getMainLooper())
	private var pending: Runnable? = null
	private var pendingFrame: FrameLayout? = null
	private var job: Job? = null
	private var player: ExoPlayer? = null
	private var texture: TextureView? = null
	private var host: FrameLayout? = null

	/** Starts a preview of [videoId] in [frame] (at child [index]) after the delay; [stillHere] says the selection stayed. */
	fun focus(videoId: String, frame: FrameLayout, index: Int, stillHere: () -> Boolean) {
		stop()
		if (!main.prefs.previews) return
		val r = Runnable { start(videoId, frame, index, stillHere) }
		pending = r
		pendingFrame = frame
		handler.postDelayed(r, main.prefs.previewDelay.coerceIn(1, 30) * 1000L)
	}

	/** The selection left [frame]: its preview stops. */
	fun leave(frame: FrameLayout) {
		if (host === frame || pendingFrame === frame) stop()
	}

	fun stop() {
		pending?.let { handler.removeCallbacks(it) }
		pending = null
		pendingFrame = null
		job?.cancel()
		job = null
		player?.release()
		player = null
		texture?.let { (it.parent as? ViewGroup)?.removeView(it) }
		texture = null
		host = null
	}

	private fun start(videoId: String, frame: FrameLayout, index: Int, stillHere: () -> Boolean) {
		pending = null
		job = main.scope.launch {
			val si = try {
				withContext(Dispatchers.IO) { Streams.load(videoId) }
			} catch (e: Exception) {
				Diag.log("preview $videoId: ${e.message}")
				return@launch
			}
			if (!frame.isAttachedToWindow || !stillHere()) return@launch
			val videos = Playback.pickVideos(main, main.prefs, si, 720, allowHdr = false)
			val audio = Playback.pickAudio(si, null)
			val source = try {
				Playback.source(si, videos, audio)
			} catch (e: Exception) {
				return@launch
			}
			val tv = TextureView(main)
			tv.alpha = 0f
			frame.addView(tv, index.coerceIn(0, frame.childCount), FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
			val p = ExoPlayer.Builder(main).build()
			p.setVideoTextureView(tv)
			p.volume = if (main.prefs.previewSound) 1f else 0f
			p.repeatMode = Player.REPEAT_MODE_ONE
			p.addListener(object : Player.Listener {
				override fun onRenderedFirstFrame() {
					tv.animate().alpha(1f).setDuration(350L).start()
				}

				override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
					Diag.log("preview error ${error.errorCodeName}")
					stop()
				}
			})
			p.setMediaSource(source, if (si.isLive) 0L else minOf(si.durationMs / 10, 60_000L))
			p.prepare()
			p.playWhenReady = true
			player = p
			texture = tv
			host = frame
		}
	}
}
