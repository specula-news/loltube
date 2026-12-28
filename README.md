# Loltube

**YouTube on the TV, in the Lolish look.** Ad-free, with SponsorBlock and DeArrow, and a start screen you can rearrange and resize yourself: move icons, rename and hide menu items, make cards, the banner and the menu bigger or smaller.

Loltube is the YouTube sibling of [Lolish's Project](https://github.com/specula-news/Lolishs_Project) (the Jellyfin app): same themes, same fonts, same remote-control feel. It works like [TizenTube](https://github.com/reisxd/TizenTube): YouTube's own TV app, with Loltube added on top.

![Loltube Home](docs/screenshots/01-home-amber.png)

<table>
<tr>
<td width="50%"><img src="docs/screenshots/02-home-rows.png" alt="Rows"><br><sub><b>Home:</b> Newest uploads, Recommended, Shorts</sub></td>
<td width="50%"><img src="docs/screenshots/03-subscriptions.png" alt="Subscriptions"><br><sub><b>Subscriptions:</b> your channels and their newest videos</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/04-menu-editor.png" alt="Menu editor"><br><sub><b>Hold OK</b> on a menu item: move, rename, change icon, hide</sub></td>
<td><img src="docs/screenshots/10-layout-move-clock.png" alt="Layout editor"><br><sub><b>Layout editor:</b> move and resize things with the remote</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/07-home-glass.png" alt="Glass theme"><br><sub><b>Glass</b> theme</sub></td>
<td><img src="docs/screenshots/09-home-purple-left.png" alt="Purple theme, menu on the left"><br><sub><b>Li'Server purple</b>, menu on the left</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/06-settings-look.png" alt="Settings"><br><sub><b>Settings</b></sub></td>
<td><img src="docs/screenshots/13-car-home.png" alt="Car screen"><br><sub><b>Car screen</b> (1024×600, touch)</sub></td>
</tr>
</table>

<sub>The screenshots are made automatically by the test suite, with made-up videos and artwork.</sub>

---

## What it does

### Your own look

- **Themes:** Lolish amber, Glass, Li'Server purple, YouTube night, or your own accent and background colors.
- **Fonts:** DM Sans and Fraunces (the Lolish fonts), or the TV's own font. Text size and rounded corners are adjustable.
- **Menu on top or on the left.** Hold **OK** on a menu item to:
  - move it
  - rename it
  - give it another icon
  - show it as an icon only
  - hide it, or show hidden items again (YouTube's extra pages, such as Music and Gaming, start out hidden)
- **Sizes you can change:** menu, menu icons, banner height, cards, row titles, text, and how much the selected card grows.
- **Layout editor** (Settings › Layout editor, or hold OK on a menu item › Layout editor): move the clock, the notifications and the speed badge anywhere on the screen, resize them or hide them, and make the menu, banner, cards and titles bigger or smaller, all with the remote (or a finger). The logo stays in its place.
- **Home in sections, each under its own heading:** *Newest uploads* (the newest videos from your subscriptions, always first), *Recommended* and *Shorts*, in that order. *Live*, *Watch later*, *Recently watched* and YouTube's own rows can be switched on too (Settings › Home & cards › Rows on Home). Hold OK on a card to move its row up or down.
- **Refresh** at the end of every row: seen them all? It gets new videos and takes you back to the start of the row.
- **Newest uploads page:** *Newest uploads* in the menu (after Subscriptions) shows every new video from your subscriptions in one grid, newest first; more load as you scroll down.
- **Previews:** stay on a card for 5 seconds and the video starts playing, with sound, in a box under its row. It keeps playing while you move along the row looking for something else; nothing new starts until you stop it. **Down** selects the box and **OK** opens it full screen from the same spot; **Up** (or another row, or Back) stops it. The wait (1–15 s), the sound, and whether it should open in the player by itself after a while are in Settings › Home & cards.
- **Who is live**: a small window plays the stream when a friend goes live on your Li'Server's streaming page, or a channel you subscribe to on YouTube. OK makes it full screen. A LIVE button in the menu shows everybody who is.
- **Several friends live at once: split screen.** Left or Right puts them side by side, Up or Down one above the other; then the arrows choose a picture and OK turns its sound on or off. Hold OK for the rest: grid, one big, one small in the corner, only one, who is shown and whose sound you hear.
- Your YouTube picture sits at the end of the menu once you're signed in.

### Signing in

Loltube signs in to YouTube by itself: Settings › Account & search › Sign in (or the *Sign in* card under *Newest uploads*) shows a code and a QR code; enter the code at **youtube.com/activate** on your phone or computer and pick your account. Loltube keeps the sign-in on the TV and uses it for everything: Home, Subscriptions, likes, subscribing, Watch later and the player. YouTube's own TV sign-in screens ("Who's watching?") don't show up any more. Sign out from the same place.

### Play from the phone

The **Cast** button of the YouTube app (and YouTube Music) plays in LolTube, with the phone as the remote: play, pause, jump, next, the queue, volume and subtitles.

- **On the same Wi-Fi** no code is needed: press Cast in a video and choose *LolTube*. LolTube has to be open, unless LolHome is on the TV: then LolHome opens it.
- **From anywhere:** Settings › Play from the phone › *Link a phone with a TV code*. Once for each phone; it works while LolTube is open.
- The TV's own Chromecast stays in the same list under the TV's name. That one always opens YouTube's own app. (Morphe has a third one, the TV's name with *no ads*: that is the TV's Chromecast too, not LolTube.)
- **LolTube isn't in the list?** Settings › Play from the phone › *Check the Wi-Fi* tells whether phones can find this TV.

### Ads & sponsors (one Settings section)

- **Ad blocking:** video ads, home page ads, ads between Shorts, the "paid promotion" note, shopping buttons.
- **SponsorBlock:** skips sponsors, self-promotion, "like and subscribe" reminders and more; choose per category: skip, only show on the timeline, or off.
- **DeArrow:** honest titles (and optionally thumbnails) instead of clickbait.
- **Hide Shorts**, hide end-screen cards, never ask "Are you still watching?".

### Everything in Loltube's own screens

You never see YouTube's own TV screens: YouTube only decodes the video underneath, and Loltube draws the rest.

- **Loltube player:** slim controls under the video with everything YouTube has: the channel (OK opens it), **Subscribe** and the **bell**, **like / dislike**, **comments** and the **description** beside the video, **Watch later**, a timeline with SponsorBlock segments, ±10 s (or your own jump), play/pause, next video, subtitles, speed, quality, repeat, and an "Up next" row. When a video ends: *Up next* with a countdown (or turn autoplay off).
- **Your buttons, your way:** hold OK on any button in the player for a small menu: move it (◀ ▶), make the buttons bigger or smaller, or hide it, live.
- **Subtitles** drawn by Loltube, with YouTube's **live translation** into your language (Swedish, English and many more): yellow button or the subtitles button; Settings › Player keeps them on for every video.
- **Shorts** play in the same Loltube player as other videos (the way TizenTube does it), not in YouTube's Shorts screen.
- **Search** (green button or the menu) with the TV's or phone's own keyboard: suggestions appear while you type (like Netflix), your recent searches when the box is empty, and results on the right that update as you go. After a video, Back takes you to the same search.
- **When YouTube asks something** (sign in with a code or QR code, "confirm you're not a bot", who's watching, an error), Loltube shows the question in its own style; its buttons press YouTube's. If a button doesn't get through, **Answer on YouTube's screen** shows YouTube's own screen for that one question: answer it with the remote there and Loltube comes back by itself (or press green).
- Settings › Developer can show YouTube's own screens again (for testing).

### Lolish's Manager

Settings › Updates & about › **Lolish's Manager** installs, updates or opens [Lolish's Project](https://github.com/specula-news/Lolishs_Project) (the Jellyfin app) straight from its GitHub releases (the Jellyfin build or the standalone build).

**LolHome**, our home screen for the TV without ads, is there too (from your Li'Server). LolTube tells it which videos you haven't finished, and which of the channels you follow are live: OK there plays them here.

### TVs, cars, phones

- Fills any screen shape: 16:9 TVs, wide car screens, tablets and phones in portrait.
- **Interface size** (Settings › Screen & touch) makes everything bigger for small screens; *Automatic* picks a bigger size on car units and phones.
- **Screen edges** (Settings › Screen & touch): Loltube uses the whole screen. If your TV cuts off the edges of the picture (overscan), keep 2–10% clear so menus and Settings aren't hidden under the frame.
- Long lists (Settings, choices, search) show a scroll bar, and moving down keeps the next item in view, so you see what's coming.
- **Compact layout** for narrow screens: icon-only menu, smaller banner.
- **Touch:** tap cards and menu items, swipe rows sideways and the page up and down; in the player, tap to show or hide the controls and double-tap the left or right side to jump back or forward.
- Screen orientation: automatic, landscape or portrait.

---

## Install

### Android TV, Google TV, Fire TV, car head units, phones

1. Open **[Releases](https://github.com/specula-news/loltube/releases/latest)** and download `loltube-v1.0.N-release.apk`.
2. Install it with a file manager, *Downloader* or `adb install`. Allow *Install unknown apps* when Android asks.
3. Sign in to YouTube the first time: Loltube shows a code and a QR code to use on your phone.

Loltube checks for new versions and offers each update (Settings › Updates & apps).

### Samsung TV (TizenBrew)

1. Install [TizenBrew](https://github.com/reisxd/TizenBrew).
2. In TizenBrew's module manager (green button), choose **Install from GitHub** and enter `specula-news/loltube`.

TizenBrew keeps Loltube up to date by itself.

---

## The remote

| Button | Loltube Home | Player |
|---|---|---|
| ◀ ▲ ▼ ▶ / OK | move / open | ◀ ▶ jump (hold to go faster), ▲ ▼ controls, OK play / pause |
| **Hold OK** | menu item: move, rename, icon, hide, Layout editor. Card: play from start, move or hide its row | on a button: move, resize or hide it |
| **Back** | back to Home, then the menu, then *Exit?* | hides the controls, then back to Home |
| **Red** or **Menu** | Settings | player settings |
| **Green** | Search | back to Home |
| **Yellow / Blue** | | subtitles / quality |
| ⏪ ⏩ ⏭ | | jump back / forward, next video |

## Settings at a glance

| Section | What's there |
|---|---|
| Look | Theme, accent and background colors, font, italic titles, text size, rounded corners, artwork glow, blur, animations, clock |
| Screen & touch | Interface size, screen edges (overscan), layout (automatic / TV / compact), touch buttons, picture mode (4K / Full HD / this screen), orientation, which TV to identify as |
| Menu & icons | Menu on top or left, menu size, icon size, names next to icons, menu items, reset |
| Home & cards | Banner (height, speed, how many videos), card size, selected card zoom, row title size, what cards show, rows on Home (Newest uploads, Recommended, Shorts, Live, Watch later, Recently watched, YouTube's own rows), Refresh card, previews (on/off, wait, open by themselves or not, sound), row order |
| Layout editor | Move & resize on screen, show or hide each widget, reset |
| Ads & sponsors | Ads, paid promotion, shopping, sign-in reminders, end cards, "Are you still watching?", Shorts · SponsorBlock: on/off, notifications, timeline markers, each category: skip / only show / off · DeArrow: better titles and thumbnails |
| Player | Speed, remember speed, resolution (Highest available, Automatic or a fixed one, and Force so YouTube can't lower it), video format, jump length, autoplay and its countdown, when the controls hide · button size, show hidden buttons · subtitles in every video, live translation, subtitle size · "Up next" row, clock |
| Play from the phone | The Cast button of the YouTube app: on/off, link a phone with a TV code, the TV's name on the phone, unlink every phone |
| Account & search | Sign in to YouTube with a code / QR (or sign out), sign in with Loltube or YouTube's TV screens, remember searches, clear them |
| Developer | Show YouTube's own screens (off), and with them: start in them, Loltube colors on them, YouTube's side menu |
| Updates & about | Version, check for updates, Lolish's Manager (Lolish's Project / Jellyfin), credits, reset everything |

---

## How it works

- `android/` is the Android TV app, a native app: its own screens (Home, Subscriptions, Newest uploads, Search, Library, channels, playlists, Settings) built like Lolflix's, YouTube's data asked from YouTube's API the way YouTube's TV app asks it (signed in with a code on your phone), and its own player (Media3 ExoPlayer) that plays YouTube's stream files with the TV's video chip, up to 4K. No ads (the stream files have none), SponsorBlock, DeArrow. The selected card is animated: hold OK on a card, then *Animation…*, to try the styles and the speed on it (also in Settings › Cards). Home shows YouTube's own rows, with *Recently uploaded* first, *Recommended* second and *Discovery* third: the newest videos of popular channels about AI, tech, PC hardware and games from the last 7 days, newest first (choose the subjects in Settings › Home & previews › Discovery). Hold OK on a card to hide its row, all rows with new names that YouTube makes up, or everything from its channel (*Don't show this channel*; only in Loltube, Settings › Home & previews › Hidden channels brings it back). Up from the top of a page goes to the menu button straight above.
- `userscript/` is Loltube for Samsung TVs (TizenBrew): one JavaScript file (`dist/loltube.js`) that runs inside YouTube's TV interface (`youtube.com/tv`). It hooks YouTube's answers before YouTube uses them (that's where ads and Shorts are removed and menus changed) and draws Loltube Home, Settings and the editors on top.
- `package.json` at the top makes the repository a TizenBrew module.

Every push to `main` builds the script and the APK with GitHub Actions, commits `dist/loltube.js` (for TizenBrew) and publishes a release `v1.0.<build>`.

## Building

```sh
npm install
npm run build          # dist/loltube.js (the TizenBrew script)
npm test               # drives Loltube in a pretend YouTube TV in headless Chromium; screenshots in test/out
```

The Android app (Android Studio, or Gradle 9.9 with JDK 21):

```sh
cd android
# fonts: put dmsans_regular/medium/bold.ttf and fraunces_black_italic.ttf from Lolish's Project in app/src/main/assets/fonts
gradle assembleRelease
```

## Credits and license

Loltube is free software under the **GPL-3.0** (see `LICENSE`).

- Look, fonts and icons from Lolish's Project. DM Sans and Fraunces are under the SIL Open Font License; Material Icons under Apache-2.0.
- The ad blocking and YouTube TV hooks build on ideas from [TizenTube](https://github.com/reisxd/TizenTube) (GPL-3.0) and [youtube-webos](https://github.com/webosbrew/youtube-webos); signing in with a code and asking YouTube's API as its TV app follow [SmartTube](https://github.com/yuliskov/SmartTube).
- [SponsorBlock](https://sponsor.ajay.app) and [DeArrow](https://dearrow.ajay.app) by Ajay Ramachandran and their communities.

Loltube is not affiliated with YouTube or Google.
