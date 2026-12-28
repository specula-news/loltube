package app.loltube.tv.cast

import android.content.Context
import android.net.wifi.WifiManager
import java.io.InputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URLDecoder
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/**
 * Shows this TV under the Cast button of the YouTube app of a phone on the same Wi-Fi, the way TVs without Google's Cast do it
 * (DIAL): it answers when a phone asks the network who there is, and when the phone chooses this TV, [chosen] gets the code it
 * came with ([Lounge.register]). Nothing else can be asked for or started here. The same file is in LolTube and LolHome (but for
 * its first line): change both. LolHome does it when it is on the TV, because it always runs; else LolTube, while it is open.
 */
class Dial(
	private val id: String,
	private val name: () -> String,
	private val model: String,
	private val log: (String) -> Unit,
	/** The code, and "cl" for the YouTube app or "m" for YouTube Music. On a thread of its own. */
	private val chosen: (code: String, theme: String) -> Unit,
) {
	@Volatile private var alive = false
	private var web: ServerSocket? = null
	private var ears: MulticastSocket? = null
	private var lock: WifiManager.MulticastLock? = null
	private var port = 0

	// What phones have done here, for the settings and for reports ([status]).
	@Volatile private var asked = 0
	@Volatile private var askedAt = 0L
	@Volatile private var visits = 0
	@Volatile private var visitor = ""
	@Volatile private var chosenAt = 0L
	private val told = HashSet<String>()

	/** A phone on this Wi-Fi looked for TVs since this began. */
	val heard: Boolean get() = asked > 0 || visits > 0

	/** When a phone last looked for TVs here (ms), 0 for never. */
	val lastAsked: Long get() = askedAt

	private val workers = ThreadPoolExecutor(0, 6, 20, TimeUnit.SECONDS, SynchronousQueue(), { r -> Thread(r, "dial-one").apply { isDaemon = true } }, ThreadPoolExecutor.DiscardPolicy())

	@Synchronized
	fun start(context: Context?): Boolean {
		if (alive) return true
		try {
			web = ServerSocket(0, 16).also { port = it.localPort }
			ears = MulticastSocket(null).apply {
				reuseAddress = true // the TV's own Cast listens here too
				bind(InetSocketAddress(GROUP_PORT))
				soTimeout = 30_000
			}
		} catch (e: Exception) {
			log("dial: ${e.javaClass.simpleName} ${e.message}")
			close()
			return false
		}
		// (Many TVs drop what is sent to everybody on the Wi-Fi unless an app says it wants it.)
		lock = try {
			(context?.applicationContext?.getSystemService(Context.WIFI_SERVICE) as? WifiManager)?.createMulticastLock("loltube-cast")?.apply {
				setReferenceCounted(false)
				acquire()
			}
		} catch (e: Exception) {
			null
		}
		alive = true
		val w = web
		val m = ears
		Thread({ if (w != null) serve(w) }, "dial-web").apply { isDaemon = true; start() }
		Thread({ if (m != null) hear(m) }, "dial-ears").apply { isDaemon = true; start() }
		log("dial: here on port $port")
		return true
	}

	@Synchronized
	fun stop() {
		if (!alive) return
		alive = false
		val m = ears
		ears = null
		val w = web
		web = null
		Thread({
			if (m != null) try {
				tell(m, "ssdp:byebye")
			} catch (e: Exception) {
				// it is forgotten after a while anyway
			}
			m?.close()
			w?.close()
		}, "dial-bye").start()
		close()
	}

	private fun close() {
		web?.let { runCatching { it.close() } }
		web = null
		ears?.close()
		ears = null
		lock?.let { runCatching { if (it.isHeld) it.release() } }
		lock = null
	}

	// ── "Who is there?" on the network ───────────────────────────────────────────
	private fun networks(): List<Pair<NetworkInterface, InetAddress>> = try {
		Collections.list(NetworkInterface.getNetworkInterfaces()).filter { it.isUp && !it.isLoopback && it.supportsMulticast() }
			.mapNotNull { n -> Collections.list(n.inetAddresses).firstOrNull { it is Inet4Address && !it.isLoopbackAddress }?.let { n to it } }
	} catch (e: Exception) {
		emptyList()
	}

	@Volatile private var joined: Set<String> = emptySet()

	/** Listens on every network there is; again when the Wi-Fi went away and came back. */
	private fun join(m: MulticastSocket, fresh: Boolean): Boolean {
		val now = networks()
		val names = now.map { "${it.first.name} ${it.second.hostAddress}" }.toSet()
		val same = names == joined
		if (same && !fresh) return false
		for ((n, _) in now) {
			try {
				m.leaveGroup(InetSocketAddress(GROUP, GROUP_PORT), n)
			} catch (e: Exception) {
				// it was not listening there yet
			}
			try {
				m.joinGroup(InetSocketAddress(GROUP, GROUP_PORT), n)
			} catch (e: Exception) {
				once("dial: ${n.name}: ${e.message}")
			}
		}
		joined = names
		if (!same) log("dial: listens on ${now.joinToString { it.first.name }.ifEmpty { "no network" }}")
		return now.isNotEmpty() && !same
	}

	private fun hear(m: MulticastSocket) {
		val buffer = ByteArray(2048)
		var looked = 0L
		var turn = 0
		joined = emptySet()
		while (alive && ears === m) {
			try {
				val now = System.nanoTime() / 1_000_000
				if (looked == 0L || now - looked > 30_000) {
					// (every other time also on the networks it already listens to: routers and Wi-Fi chips forget who listens)
					if (join(m, fresh = turn++ % 2 == 1)) tell(m, "ssdp:alive")
					looked = now
				}
				val p = DatagramPacket(buffer, buffer.size)
				m.receive(p)
				if (!alive || ears !== m) return
				answer(String(p.data, p.offset, p.length, Charsets.ISO_8859_1), p.address, p.port)
			} catch (e: SocketTimeoutException) {
				continue
			} catch (e: Exception) {
				if (!alive || ears !== m) return
				log("dial: ${e.javaClass.simpleName} ${e.message}")
				try {
					Thread.sleep(2_000)
				} catch (e: InterruptedException) {
					return
				}
			}
		}
	}

	private fun answer(text: String, who: InetAddress, port: Int) {
		if (!text.startsWith("M-SEARCH")) return
		val st = Regex("(?im)^ST:\\s*(\\S+)").find(text)?.groupValues?.get(1) ?: return
		val kinds = if (st == "ssdp:all") listOf(SERVICE) else if (st in KINDS || st == "uuid:$id") listOf(st) else return
		if (st == SERVICE && TEST !in text) {
			asked++
			askedAt = System.currentTimeMillis()
			once("dial: somebody on the Wi-Fi looks for TVs (…${who.hostAddress?.substringAfterLast('.')})")
		}
		DatagramSocket().use { s ->
			s.connect(who, port) // (which of this TV's addresses the phone can reach)
			val me = s.localAddress.hostAddress ?: return
			for (kind in kinds) {
				val b = ("HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nEXT:\r\nLOCATION: http://$me:${this.port}/dd.xml\r\nSERVER: $SERVER\r\n" +
					"ST: $kind\r\nUSN: ${usn(kind)}\r\nBOOTID.UPNP.ORG: 1\r\nCONFIGID.UPNP.ORG: 1\r\n\r\n").toByteArray()
				s.send(DatagramPacket(b, b.size))
			}
		}
	}

	private fun usn(kind: String) = if (kind.startsWith("uuid:")) kind else "uuid:$id::$kind"

	/** "Here I am" and "goodbye", to everybody. */
	private fun tell(m: MulticastSocket, what: String) {
		for ((n, me) in networks()) for (kind in KINDS) {
			val b = ("NOTIFY * HTTP/1.1\r\nHOST: $GROUP_IP:$GROUP_PORT\r\nCACHE-CONTROL: max-age=1800\r\nLOCATION: http://${me.hostAddress}:$port/dd.xml\r\nSERVER: $SERVER\r\n" +
				"NT: $kind\r\nNTS: $what\r\nUSN: ${usn(kind)}\r\nBOOTID.UPNP.ORG: 1\r\nCONFIGID.UPNP.ORG: 1\r\n\r\n").toByteArray()
			try {
				m.networkInterface = n
				m.send(DatagramPacket(b, b.size, GROUP, GROUP_PORT))
			} catch (e: Exception) {
				// not on this network then
			}
		}
	}

	// ── The page the phone asks ──────────────────────────────────────────────────
	private fun serve(w: ServerSocket) {
		while (alive && web === w) {
			val s = try {
				w.accept()
			} catch (e: Exception) {
				if (!alive || web !== w) return
				continue
			}
			workers.execute {
				try {
					s.use {
						it.soTimeout = 5_000
						one(it)
					}
				} catch (e: Exception) {
					// the phone went away in the middle
				}
			}
		}
		runCatching { w.close() }
	}

	private fun line(from: InputStream): String {
		val b = StringBuilder()
		while (b.length < 4_000) {
			val c = from.read()
			if (c < 0 || c == '\n'.code) break
			if (c != '\r'.code) b.append(c.toChar())
		}
		return b.toString()
	}

	private fun one(s: Socket) {
		val from = s.getInputStream().buffered()
		val first = line(from).split(' ')
		if (first.size < 3) return
		val heads = HashMap<String, String>()
		while (heads.size < 60) {
			val l = line(from)
			if (l.isEmpty()) break
			heads[l.substringBefore(':').trim().lowercase(Locale.ROOT)] = l.substringAfter(':', "").trim()
		}
		val size = heads["content-length"]?.toIntOrNull() ?: 0
		if (size !in 0..8_192) return send(s, 413, "")
		val raw = ByteArray(size)
		var at = 0
		while (at < size) {
			val n = from.read(raw, at, size - at)
			if (n < 0) return
			at += n
		}
		val body = String(raw, Charsets.UTF_8)
		// Web pages may not ask this TV anything (YouTube's own may); neither may a name that only pretends to be this address.
		val origin = heads["origin"].orEmpty()
		if (origin.startsWith("http", ignoreCase = true) && !Regex("https://([\\w-]+\\.)?youtube\\.com").matches(origin)) return send(s, 403, "")
		if (!Regex("[\\d.]+(:\\d+)?").matches(heads["host"].orEmpty())) return send(s, 403, "")
		val me = "http://${s.localAddress.hostAddress}:$port"
		val path = first[1].substringBefore('?').replace("//", "/").let { if (it == "/appsYouTube") "/apps/YouTube" else it }.let { if (it.length > 1) it.trimEnd('/') else it }
		if (path == "/dd.xml" || path == "/apps/YouTube") {
			visits++
			visitor = heads["user-agent"].orEmpty().take(60)
			once("dial: a phone asks what this is, ${first[0]} $path ($visitor)")
		}
		when {
			first[0] == "GET" && path == "/dd.xml" -> send(s, 200, about(me), listOf("Application-URL: $me/apps/"))
			first[0] == "GET" && path == "/apps/YouTube" -> send(s, 200, app())
			first[0] == "POST" && path == "/apps/YouTube" -> {
				val said = body.split('&').associate { URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8") }
				val code = said["pairingCode"].orEmpty()
				if (!Regex("[\\w-]{4,100}").matches(code)) return send(s, 400, "")
				chosenAt = System.currentTimeMillis()
				send(s, 201, "", listOf("LOCATION: $me/apps/YouTube/run"))
				log("dial: chosen on a phone (${said["theme"]})")
				chosen(code, if (said["theme"] == "m") "m" else "cl")
			}
			first[0] == "GET" && path == "/apps" -> send(s, 204, "")
			path.startsWith("/apps/YouTube/") -> send(s, 501, "")
			else -> send(s, 404, "")
		}
	}

	private fun send(s: Socket, code: Int, xml: String, more: List<String> = emptyList()) {
		val b = xml.toByteArray()
		val head = (listOf("HTTP/1.1 $code ${WORDS[code] ?: "No"}", "Content-Type: text/xml; charset=utf-8", "Content-Length: ${b.size}", "Connection: close") + more)
			.joinToString("\r\n", postfix = "\r\n\r\n")
		s.getOutputStream().apply {
			write(head.toByteArray())
			write(b)
			flush()
		}
	}

	private fun esc(t: String) = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

	private fun about(me: String) = """<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
<specVersion><major>1</major><minor>0</minor></specVersion>
<URLBase>$me</URLBase>
<device>
<deviceType>$DEVICE</deviceType>
<friendlyName>${esc(name())}</friendlyName>
<manufacturer>Lolish</manufacturer>
<modelName>${esc(model)}</modelName>
<UDN>uuid:$id</UDN>
<serviceList><service>
<serviceType>$SERVICE</serviceType>
<serviceId>urn:dial-multiscreen-org:serviceId:dial</serviceId>
<controlURL>/none</controlURL><eventSubURL>/none</eventSubURL><SCPDURL>/none</SCPDURL>
</service></serviceList>
</device>
</root>
"""

	private fun app() = """<?xml version="1.0" encoding="UTF-8"?>
<service xmlns="urn:dial-multiscreen-org:schemas:dial" dialVer="1.7">
<name>YouTube</name>
<options allowStop="false"/>
<state>${if (System.currentTimeMillis() - chosenAt < 60_000) "running" else "stopped"}</state>
</service>
"""

	// ── How it goes ──────────────────────────────────────────────────────────────
	/** Only the first time (of many alike). */
	private fun once(text: String) {
		synchronized(told) { if (told.size > 40 || !told.add(text)) return }
		log(text)
	}

	/** For a report: is it on, on which networks, and what phones did. */
	fun status(): String {
		val f = SimpleDateFormat("HH:mm:ss", Locale.US)
		return "${if (alive) "on, port $port" else "off"}, networks ${joined.joinToString { it.substringBefore(' ') }.ifEmpty { "none" }}, asked $asked" +
			(if (askedAt > 0) " (last ${f.format(Date(askedAt))})" else "") + ", visits $visits" + (if (visitor.isNotEmpty()) " ($visitor)" else "") +
			(if (chosenAt > 0) ", chosen ${f.format(Date(chosenAt))}" else "")
	}

	/** Asks the network itself, the way a phone does: does this TV hear it, and who else answers? Takes 3 seconds. */
	fun test(): String {
		if (!alive) return "off"
		var mine = false
		val others = HashSet<String>()
		val here = networks()
		try {
			MulticastSocket(0).use { s ->
				val b = ("M-SEARCH * HTTP/1.1\r\nHOST: $GROUP_IP:$GROUP_PORT\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: $SERVICE\r\nUSER-AGENT: $TEST\r\n\r\n").toByteArray()
				for ((n, _) in here) runCatching {
					s.networkInterface = n
					s.send(DatagramPacket(b, b.size, GROUP, GROUP_PORT))
				}
				val until = System.nanoTime() + 3_000_000_000
				val p = DatagramPacket(ByteArray(2048), 2048)
				while (System.nanoTime() < until) {
					s.soTimeout = ((until - System.nanoTime()) / 1_000_000).toInt().coerceAtLeast(1)
					p.length = 2048
					s.receive(p)
					val t = String(p.data, p.offset, p.length, Charsets.ISO_8859_1)
					if (id in t) mine = true else others.add(if (here.any { it.second == p.address }) "this TV's own Cast" else "…${p.address.hostAddress?.substringAfterLast('.')}")
				}
			}
		} catch (e: SocketTimeoutException) {
			// that was all of them
		} catch (e: Exception) {
			return "${e.javaClass.simpleName} ${e.message}"
		}
		return "${if (mine) "hears itself" else "does NOT hear itself"}, others: ${others.sorted().joinToString().ifEmpty { "none" }}"
	}

	private companion object {
		const val TEST = "LolTube-test"
		const val GROUP_IP = "239.255.255.250"
		const val GROUP_PORT = 1900
		val GROUP: InetAddress = InetAddress.getByAddress(byteArrayOf(239.toByte(), 255.toByte(), 255.toByte(), 250.toByte()))
		const val DEVICE = "urn:dial-multiscreen-org:device:dial:1"
		const val SERVICE = "urn:dial-multiscreen-org:service:dial:1"
		val KINDS = listOf(SERVICE, DEVICE, "upnp:rootdevice")
		const val SERVER = "Linux/4.0 UPnP/1.1 LolTube/1.0"
		val WORDS = mapOf(200 to "OK", 201 to "Created", 204 to "No Content", 400 to "Bad Request", 403 to "Forbidden", 404 to "Not Found", 413 to "Too Large", 501 to "Not Implemented")
	}
}
