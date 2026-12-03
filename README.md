# Loltube

**YouTube on the TV, in the Lolish look.** Ad-free, with SponsorBlock and DeArrow, and a start screen you can rearrange and resize yourself: move icons, rename and hide menu items, make cards, the banner and the menu bigger or smaller.

Loltube is the YouTube sibling of [Lolish's Project](https://github.com/specula-news/Lolishs_Project) (the Jellyfin app): same themes, same fonts, same remote-control feel. It works like [TizenTube](https://github.com/reisxd/TizenTube): YouTube's own TV app, with Loltube added on top.

![Loltube Home](docs/screenshots/01-home-amber.png)

<table>
<tr>
<td width="50%"><img src="docs/screenshots/02-home-rows.png" alt="Rows"><br><sub><b>Home:</b> Continue watching, subscriptions and more</sub></td>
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
- **Layout editor** (Settings › Layout editor): move the clock, the logo, the notifications and the speed badge anywhere on the screen, resize them or hide them, and make the menu, banner, cards and titles bigger or smaller, all with the remote (or a finger).
- **Rows:** pick which rows Home shows (Settings › Home & cards › Rows on Home, or hold OK on a card), for example only *Recently uploaded* and *Recommended*, and keep rows YouTube adds later away. Hold OK on a card to move its row up or down.
- **Refresh** at the end of every row: seen them all? It gets new videos and takes you back to the start of the row.
- **Previews:** stay on a card for a few seconds and it starts playing, without sound, behind Home (like Netflix). Press OK and it carries on from there with sound. Turn it off, change the wait or keep the sound in Settings › Home & cards.
- **New uploads** on Home: the newest videos from the channels you subscribe to, as the first row. Loltube can add *Watch later* and *Recently watched* rows too; switch each on or off in Rows on Home.
- Rows such as *Recommended* and *Recently uploaded* come from your YouTube account, so they show up once you're signed in (Settings › Account & search).

### The YouTube part (like TizenTube)

- **Ad blocking:** video ads, home page ads, ads between Shorts, the "paid promotion" note, shopping buttons.
- **SponsorBlock:** skips sponsors, self-promotion, "like and subscribe" reminders and more; choose per category: skip, only show on the timeline, or off.
- **DeArrow:** honest titles (and optionally thumbnails) instead of clickbait.
- **Hide Shorts**, hide end-screen cards, never ask "Are you still watching?".

### Everything in Loltube's own screens

You never see YouTube's own TV screens: YouTube only decodes the video underneath, and Loltube draws the rest.

- **Loltube player:** title and channel, a timeline with SponsorBlock segments, ±10 s (or your own jump), play/pause, next video, subtitles, speed, quality, repeat, video details, and an "Up next" row. When a video ends: *Up next* with a countdown (or turn autoplay off).
- **Shorts** play in the same Loltube player as other videos (the way TizenTube does it), not in YouTube's Shorts screen.
- **Search** (green button or the menu) with the TV's or phone's own keyboard: suggestions appear while you type (like Netflix), your recent searches when the box is empty, and results on the right that update as you go. After a video, Back takes you to the same search.
- **When YouTube asks something** (sign in with a code or QR code, "confirm you're not a bot", who's watching, an error), Loltube shows the question in its own style; its buttons press YouTube's. If a button doesn't get through, **Answer on YouTube's screen** shows YouTube's own screen for that one question: answer it with the remote there and Loltube comes back by itself (or press green).
- **Sign in** from Settings › Account & search.
- Settings › Developer can show YouTube's own screens again (for testing).

### Jellyfin

The **Jellyfin** menu item downloads, updates or opens [Lolish's Project](https://github.com/specula-news/Lolishs_Project) straight from its GitHub releases (the Jellyfin build or the standalone build).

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
3. Sign in to YouTube the first time: Loltube shows YouTube's code and QR code to use on your phone.

Loltube checks this page for new versions and offers each update (Settings › Updates & about).

### Samsung TV (TizenBrew)

1. Install [TizenBrew](https://github.com/reisxd/TizenBrew).
2. In TizenBrew's module manager (green button), choose **Install from GitHub** and enter `specula-news/loltube`.

TizenBrew keeps Loltube up to date by itself.

---

## The remote

| Button | Loltube Home | Player |
|---|---|---|
| ◀ ▲ ▼ ▶ / OK | move / open | ◀ ▶ jump (hold to go faster), ▲ ▼ controls, OK play / pause |
| **Hold OK** | menu item: move, rename, icon, hide. Card: play from start, move or hide its row | controls |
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
| Home & cards | Banner (height, speed, how many videos), card size, selected card zoom, row title size, what cards show, rows on Home (YouTube's rows plus New uploads, Watch later, Recently watched), Refresh card, previews (on/off, wait, sound), row order |
| Layout editor | Move & resize on screen, show or hide each widget, reset |
| Ad blocking | Ads, Shorts, paid promotion, shopping, sign-in reminders, end cards, "Are you still watching?" |
| SponsorBlock | On/off, notifications, timeline markers, each category: skip / only show / off |
| DeArrow | Better titles, better thumbnails |
| Player | Speed, remember speed, resolution (Highest available, Automatic or a fixed one, and Force so YouTube can't lower it), video format, jump length, autoplay and its countdown, when the controls hide, "Up next" row, clock |
| Account & search | Sign in to YouTube (code / QR), remember searches, clear them |
| Developer | Show YouTube's own screens (off), and with them: start in them, Loltube colors on them, YouTube's side menu |
| Jellyfin | Download, update or open Lolish's Project |
| Updates & about | Version, check for updates, credits, reset everything |

---

## How it works

- `userscript/` is Loltube itself: one JavaScript file (`dist/loltube.js`) that runs inside YouTube's TV interface (`youtube.com/tv`). It hooks YouTube's answers before YouTube uses them (that's where ads and Shorts are removed and menus changed) and draws Loltube Home, Settings and the editors on top. Videos play in YouTube's own player.
- `android/` is the Android app: a full-screen WebView that loads `youtube.com/tv` with a TV identity, adds the script before YouTube's own scripts, and helps it with things a web page can't do (SponsorBlock/DeArrow requests, fonts, installing updates and Lolish's Project).
- `package.json` at the top makes the repository a TizenBrew module.

Every push to `main` builds the script and the APK with GitHub Actions, commits `dist/loltube.js` (for TizenBrew) and publishes a release `v1.0.<build>`.

## Building

```sh
npm install
npm run build          # dist/loltube.js (also copied into the Android app)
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
- The ad blocking and YouTube TV hooks build on ideas from [TizenTube](https://github.com/reisxd/TizenTube) (GPL-3.0) and [youtube-webos](https://github.com/webosbrew/youtube-webos); the WebView approach on Android follows [NoTubeTV](https://github.com/ycngmn/NoTubeTV).
- [SponsorBlock](https://sponsor.ajay.app) and [DeArrow](https://dearrow.ajay.app) by Ajay Ramachandran and their communities.

Loltube is not affiliated with YouTube or Google.
