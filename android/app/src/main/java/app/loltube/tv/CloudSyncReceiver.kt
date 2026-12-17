package app.loltube.tv

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * "Sync all my apps" from Lolflix, Loltab or LolTube itself: LolTube syncs its own settings with your Li'Server (only
 * when you are signed in there). It carries nothing and answers nothing: the worst another app could do with it is
 * make LolTube sync.
 */
class CloudSyncReceiver : BroadcastReceiver() {
	override fun onReceive(context: Context, intent: Intent) {
		if (intent.action != LiSync.ACTION_SYNC_ALL) return
		val pending = goAsync()
		Thread({
			try {
				LiSync.init(context)
				if (LiSync.base() == null) UpdateServer.refresh(context, Prefs(context).updateServer)
				if (LiSync.signedIn) Diag.log("cloud sync (asked by another app): ${LiSync.smartSync()}")
			} catch (e: Exception) {
				Diag.log("cloud sync (asked by another app): ${e.message}")
			} finally {
				pending.finish()
			}
		}, "cloud-sync").start()
	}
}
