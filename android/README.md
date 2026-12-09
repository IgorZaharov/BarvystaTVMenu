# Barvysta TV (Android app)

A thin native shell around the TV display page. The app opens `https://tv.barvysta.com.ua/s/` full screen, starts by itself after power-on, restarts after a crash, and keeps the menu, photos and videos on the box for work without Wi-Fi.

- Package: `ua.com.barvysta.tv`
- minSdk 26, targetSdk 35, Kotlin, one Gradle module (`app`), no libraries.
- Target boxes: Google TV Streamer (Android 14) and Xiaomi TV Box S (Android TV 12).

## Requirements

- JDK 17, for example `C:\Program Files\Eclipse Adoptium\jdk-17.0.20.101-hotspot`. Set `JAVA_HOME` to it before you run `gradlew`. Do not use the JDK in Android Studio's `jbr` folder: it is now JDK 25, and Gradle 8.11.1 fails on it with the error "25.0.4".
- Android SDK with platform `android-35` and build tools 34 or later.
- Gradle comes with the wrapper (`gradlew`). It downloads Gradle 8.11.1 on the first run.

The build reads the SDK path from `android/local.properties`. This file is not in git. If it is missing, create it with one line:

```properties
sdk.dir=C\:/Users/<you>/AppData/Local/Android/Sdk
```

## Build

Run all commands in the `android` folder.

```powershell
.\gradlew.bat assembleDebug
```

The debug APK is `app\build\outputs\apk\debug\app-debug.apk`.

```powershell
.\gradlew.bat testDebugUnitTest
```

The unit tests cover the cache index, Range parsing, response plans, request routing and MIME types. They run on the PC without a device.

## Point a debug build to a local server

A release build always opens `https://tv.barvysta.com.ua/s/`. A debug build opens the URL in the `displayUrl` Gradle property. A debug build also allows plain `http`.

1. Find the LAN IP address of the PC, for example `192.168.1.10`.
2. Start the web project so that it listens on the LAN, not only on 127.0.0.1. For example: `npx wrangler pages dev dist --ip 0.0.0.0 --port 8788`.
3. Build the app with the URL:

```powershell
.\gradlew.bat assembleDebug -PdisplayUrl=http://192.168.1.10:8788/s/
```

To keep the URL, put `displayUrl=http://192.168.1.10:8788/s/` in `android/local.properties`. The Android emulator reaches the PC at `http://10.0.2.2:8788/s/`. End the URL with a slash: the server redirects `/s` to `/s/`, and the app does not save a page that it gets through a redirect.

A debug build turns on WebView remote debugging. Open `chrome://inspect` on the PC to see the page console.

## Sign a release

You make the signing key one time and keep it safe. Every update must use the same key, or Android refuses to install it over the old app.

1. Make a key:

```powershell
keytool -genkeypair -v -keystore barvysta-tv.jks -alias barvysta-tv -keyalg RSA -keysize 4096 -validity 10000
```

2. Move `barvysta-tv.jks` to the `android` folder. Git ignores `*.jks`.
3. Create `android/keystore.properties` (git ignores it too):

```properties
storeFile=barvysta-tv.jks
storePassword=<password>
keyAlias=barvysta-tv
keyPassword=<password>
```

4. Build:

```powershell
.\gradlew.bat assembleRelease
```

The signed APK is `app\build\outputs\apk\release\app-release.apk`. Without `keystore.properties` the build makes `app-release-unsigned.apk`, which Android does not install.

Increase `versionCode` and `versionName` in `app/build.gradle.kts` for each release. Admin shows the version of each TV.

## Install on the box

### With adb

1. On the box, open Settings, System, About, and click Build (Android TV OS build) 7 times. This turns on Developer options.
2. In Developer options, turn on USB debugging or Network debugging (on Google TV: Wireless debugging).
3. Find the IP address of the box in Settings, Network.
4. Connect and install:

```powershell
adb connect 192.168.1.50:5555
```

```powershell
adb install -r app\build\outputs\apk\release\app-release.apk
```

On Google TV with Wireless debugging, pair first with `adb pair <ip>:<pairing port>` and the code on the TV screen. Then connect to the port that the TV shows.

### With the Downloader app

1. Put the APK on a URL that the box can open, for example a file on the Pages site or a cloud drive link.
2. On the box, install "Downloader" by AFTVnews from the Play Store.
3. In Settings, Apps, Security (or "Install unknown apps"), allow Downloader to install apps.
4. Open Downloader, type the URL, and install the APK.

## First setup on each box

The app starts by itself after power-on only if it has "Display over other apps" (SYSTEM_ALERT_WINDOW). Android 10 and later blocks the start without it. The same permission lets the app come back 10 s after a crash.

On the first start the app opens the settings page for this permission. If the box has the page, turn the permission on and press Back. Google TV often hides this page. In that case the app shows a short message, and you give the permission with adb:

```powershell
adb shell appops set ua.com.barvysta.tv SYSTEM_ALERT_WINDOW allow
```

Optional, for an exact 10 s restart after a crash on Android 13 and later (without it the restart can come later):

```powershell
adb shell appops set ua.com.barvysta.tv SCHEDULE_EXACT_ALARM allow
```

Then make sure that it works: pull the power, plug it in again, and wait. The menu must open without a remote. Also turn off the screen saver (Settings, System, Ambient mode or Screen saver: Never), because some boxes start it after the app.

## What the app does

- `MainActivity` shows one full-screen WebView with the display page. The screen stays on. The system bars are hidden. The Back button does nothing. Home still leaves the app.
- JavaScript, DOM storage and service workers are on. Muted video plays without a click. The app hides the mouse pointer, text selection and the long-press menu. A video shows no grey poster before it starts.
- The WebView stays on the display site. A link to another site does not open.
- `BootReceiver` opens the menu on `BOOT_COMPLETED`, `QUICKBOOT_POWERON` and `MY_PACKAGE_REPLACED` (after an update).

### Self-healing

- If the WebView renderer crashes, the app makes a new WebView and loads the page again.
- If the page does not load, the app tries again after 2 s, 4 s, 8 s, and so on, up to every 60 s. When the network comes back, it tries at once.
- If the app crashes, AlarmManager opens it again after 10 s.

### Screen sizes

The display page must scale itself to the screen. The WebView gives the page `window.innerWidth` and `window.innerHeight` in CSS pixels, which are screen pixels divided by the screen density. They differ per box:

| Screen | Density | CSS viewport |
|---|---|---|
| 1920x1080 box | 2.0 | 960x540 |
| 1920x1080 box | 1.0 | 1920x1080 |
| 1366x768 TV | 1.0 | 1366x768 |
| 1366x768 TV | 1.33 | 1024x576 |

So the page draws a fixed 1920x1080 stage and scales it with `transform: scale(Math.min(innerWidth / 1920, innerHeight / 1080))`, and scales again on `resize`. The app keeps the text zoom at 100 %, so the Android font size setting does not change the layout. `BarvystaTV.screenInfo()` gives the real numbers.

## Offline store

The app keeps files in its own storage (`files/offline/`). Android does not delete these files to free space, and clearing WebView data does not touch them. The store is in two parts.

- `store/`: files that the page asks for with `BarvystaTV.cachePut(url)`. Use it for the menu state, photos and videos. When the WebView asks for a URL that is in the store, the app always answers from disk, also when the network is up. Video gets correct `Range` answers (206), so seeking and looping work.
- `shell/`: the display page and its scripts, styles and fonts. The app saves them on every load from the network. It answers from disk only when the network fails or the server answers 5xx. So a cold start without Wi-Fi opens the last page. The app deletes shell files that it did not save again for 14 days.

The API (`/api/*`) always goes to the network. The page keeps the last menu state itself, through the store.

Rules for the web side:

- A URL in the store wins over the network. If a URL can change its content, give each version its own URL (for example `?v=12`), or call `cachePut(url)` again to download a new copy. The old copy stays until the new one is complete.
- The key is the full URL without `#fragment`. The query is part of the key.
- In the app, do not register the service worker. Use the service worker only in a plain browser. If one is registered anyway, its requests use the same store.

## JS bridge

The page sees the bridge as `window.BarvystaTV`. It exists only in the app. The methods are synchronous, except the download in `cachePut`. The bridge cannot return objects, so lists come back as JSON text. TypeScript declaration for `src/display/offline.ts`:

```ts
interface BarvystaTVBridge {
  /** UUID made on first start, kept in the app. */
  deviceId(): string;
  /** versionName, for example "1.0.0". */
  appVersion(): string;
  /** versionCode, for example 1. */
  appVersionCode(): number;
  /** The device token, or "" when the TV is not paired. */
  getToken(): string;
  /** Saves the device token. "" removes it. */
  setToken(token: string): void;
  /**
   * New process if the app may start itself (see "First setup"),
   * otherwise a new WebView.
   */
  restartApp(): void;
  /** Screen data as JSON text: {"widthPx","heightPx","density","cssWidth","cssHeight"}. */
  screenInfo(): string;

  /**
   * Starts a download of url into the store. Returns false if url is not http(s).
   * With callbackName, the app calls window[callbackName](url, ok, error) when the download ends.
   * error is null when ok is true. callbackName is a global function name: letters, digits, _ and $.
   */
  cachePut(url: string): boolean;
  cachePut(url: string, callbackName: string): boolean;
  /** True when url is in the store (download complete). */
  cacheHas(url: string): boolean;
  /** "pending" | "done" | "error" | "none". */
  cacheState(url: string): string;
  /** JSON text: [{"url": string, "bytes": number, "mime": string, "savedAt": number}] (savedAt in ms). */
  cacheList(): string;
  /** Removes url from the store. False if it was not there. */
  cacheRemove(url: string): boolean;
  /** Bytes on disk: the store plus the saved page shell. */
  cacheBytes(): number;
}

declare global {
  interface Window {
    BarvystaTV?: BarvystaTVBridge;
  }
}
```

Example:

```ts
const tv = window.BarvystaTV;
if (tv) {
  (window as any).__tvCacheDone = (url: string, ok: boolean, error: string | null) => {
    /* mark url ready, or retry later with backoff */
  };
  tv.cachePut('https://app.barvysta.com.ua/media/video/winter.mp4', '__tvCacheDone');
}
```

A second `cachePut` for a URL that is still downloading joins the first download. A failed download keeps the earlier copy and does not retry: the page retries with backoff, as the offline plan says.

## Code layout

- `app/src/main/java/ua/com/barvysta/tv/`
  - `MainActivity.kt`: the WebView, retries, renderer recovery, system UI, Back key, permission prompt.
  - `TvBridge.kt`: the JS bridge.
  - `BarvystaApp.kt`: app start, crash restart.
  - `Restarter.kt`: AlarmManager restart.
  - `BootReceiver.kt`: start on power-on and after an update.
  - `DeviceIdentity.kt`: device id and token in SharedPreferences.
  - `offline/`: the store. `CacheIndex`, `ByteRange`, `Mime`, `Routing` and `Json` are plain JVM code with unit tests. `WebInterceptor` connects them to the WebView.
- `app/src/test/`: unit tests.
