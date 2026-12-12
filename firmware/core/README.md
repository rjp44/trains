# Transport Display on the CrowPanel

The production target is the Elecrow CrowPanel Advanced 10.1-inch, PCB V1.2, with a revision 1.x ESP32-P4, 16 MiB flash and 1024 × 600 display. One ESP-IDF application handles the launcher, hardware, Wi-Fi, OTA, and both native renderers. A new tablet opens Wi-Fi setup, then the app downloader. [Public app directory](https://transport.pickering.org/apps/)

## Using the tablet

The gear opens **Wi-Fi** while disconnected and **App** when connected. In core 0.9.19, **Current app** shows the running app by name. Choose another installed app to open it, including while offline. The controls for the current map appear underneath. From core 0.9.6 the tabs are **App**, **Downloads**, **Sound**, **Display**, **Wi-Fi** and **About**. With no app installed, a connected tablet opens on Downloads.

- **Hemel** offers the 15-mile sector, Hemel Hempstead and Watford Junction views, live data and three recordings. On Hemel and both regional WCML maps, pinch around a station to change track spacing and drag with one finger to pan. Nearby station names stagger when needed. Optional junction and approach names hide across the view when space runs short. **Settings → App** offers named views and track-spacing controls. The tablet remembers spacing for each app and view. Across all maps, tap a watched station or open **Settings → App** and choose **Unwatch** followed by the station name to stop its alerts.
- **Lakes** groups route filters, orientation, zoom, fit and live/replay controls on its tab. Pinch to zoom around the midpoint of your fingers and drag with one finger to pan. The app tabs also provide named views and zoom buttons for single-touch panels. Tap a vehicle for its journey card, tap a numbered chevron for intermediate stops or tap outside to dismiss. Buses follow their routes and space themselves along busy roads. From core 0.9.7 and Lakes 0.9.6, trains and buses both show their roofs near north or south, their sides near east or west, and a three-quarter view on the diagonals. Bus headlights illuminate the road in dark mode. From Lakes 0.9.7, the yellow cab shows the direction of train travel in both themes.

1. Connect in **Settings → Wi-Fi**, then open **Downloads**. It checks the signed catalogue in the background. **Refresh** checks again on demand. Choose **Directory** to browse and search all apps or stay on **Installed** to see updates for your apps.
2. Each entry shows download size and on-device space. The header shows remaining capacity. **Download** and **Update** verify the package before writing it. Updating the running app restarts it. Updating another app leaves the current display running.
3. **Installed** lists the apps you can open offline. **Delete** asks for confirmation and frees the stored app. Deleting the running app restarts in the launcher. Wi-Fi credentials, brightness, horn and app-view preferences are stored separately.
4. **Update firmware** installs a newer core in the alternate boot slot. Apps that need newer firmware show **Upgrade core first** alongside a disabled update or download button. After the firmware restarts, the tablet checks again as soon as Wi-Fi and network time are available. **About** shows the installed versions, data credits and the repository QR link.

Choose **Display → Sunrise / sunset** to switch to the light map at sunrise and the dark map at sunset. Hemel uses Hemel Hempstead and Lakes uses Windermere. The tablet refreshes a seven-day schedule daily, keeps a separate offline cache for each location and displays times on the local clock. If the cache runs out while offline, it keeps the current theme until fresh times arrive. The top-right map button cycles through **Light → Dark → Sunset (automatic) → Light**. Its icon shows the selected mode. Choosing Sunset immediately applies the current scheduled theme when times are available. [Open-Meteo sunrise and sunset data](https://open-meteo.com/en/docs)

In **Settings → Wi-Fi**, joining a network saves its credentials on the display once it obtains an IP address. At startup and after a lost connection, the display tries the last working network first, then the other saved networks. This includes manually entered hidden networks. Tap a saved network to reconnect, or choose **Change password** to replace its password after a successful connection. Updating from an earlier firmware preserves its saved network.

In **Settings → Display**, enable **Dim backlight to 5% at night** and choose **From** and **To** in 24-hour local time. The schedule starts disabled and defaults to 22:00–07:00. It can cross midnight. Matching times leave the normal brightness in effect. During the window, touching anywhere restores your brightness setting until five minutes after the last touch. At the end of the window the tablet returns to normal brightness automatically. Dimming works with any map appearance once the tablet clock is set.

In **Settings → Sound → Quiet hours**, enable up to three daily From/To windows in local time. The horn is silent while any enabled window is active, including across midnight. Your selected horn mode and volume apply again when the last window ends. All three windows start disabled.

## Publishing a release

Use Node.js 22.4+, Python 3 with Pillow, and `rsvg-convert` from librsvg. For firmware, activate ESP-IDF v5.5.3 with the ESP32-P4 toolchain. Run the following from the repository root. `releases/signing.pem` is the public key embedded in the production firmware. The existing private P-256 signing key belongs only on the commissioning machine.

Set the core release in `firmware/core/VERSION` and each app release in its own `apps/<id>/app.json`. Bump only components whose bytes change. The catalogue preserves components omitted from an incremental release. The packager and CMake convert versions to comparable OTA integers, so pre-0.9 tablets can install the release. [Version rules and package layout](../../packages/app-format/README.md)

```sh
npm ci --prefix esp32
mkdir -p .transport-private
node packages/compiler/app.mjs hemel .transport-private/hemel.tda
node packages/compiler/app.mjs lakes .transport-private/lakes.tda
tools/release/build-core.sh https://transport.pickering.org releases
node tools/release/publish.mjs .transport-private .transport-release \
  .transport-private/hemel.tda .transport-private/lakes.tda firmware/core/build/transport_display.bin
node tools/release/public.mjs .transport-release releases/signing.pem releases
node build-preview.mjs
```

Set `ART_PYTHON` if Pillow is installed in a virtual environment. The publisher checks that the core image targets this board, its project name is `transport_display`, and its ESP-IDF image version matches the release. It rejects a downgrade or changed bytes for an existing version. The exporter checks signatures, file sizes and hashes against the preceding public catalogue. A fresh signing workspace needs all current components. A fork commissioning its own tablets needs its own signing pair and its public key embedded at first flash.

Commit the source, signed records and content-addressed files in `releases/`. The `main` branch deploys to the existing trains-panel Netlify project. Its build command is `node build-preview.mjs` and its publish directory is `dist/`. Older public artifact URLs are retained for previously installed clients. After checking the public catalogue and an OTA installation, tag the release source. [Public manifest](https://transport.pickering.org/directory.json) · [Acceptance checks](../../tests/conformance/README.md)

## Commissioning and recovery

For new tablets, download the [signed USB commissioning kit for core 0.9.21](https://transport.pickering.org/commissioning/crowpanel-usb-0.9.21.zip). It contains the launcher, bootloader, partition table, OTA metadata, flasher and instructions. The script verifies the kit, backs up each board under its own MAC address, flashes and verifies the launcher, then reboots to Wi-Fi setup. [USB setup instructions](USB-SETUP.md)

To produce a commissioning kit for a subsequent release, use the same ESP-IDF build whose core has been signed and exported above. Install the Python `cryptography` package, then run:

```sh
python3 tools/release/build-usb-kit.py firmware/core/build .transport-private \
  "releases/commissioning/crowpanel-usb-$(cat firmware/core/VERSION).zip"
```

| Region | Offset | Capacity |
| --- | --- | --- |
| Settings (NVS), PHY | 0x9000, 0xF000 | 24 KiB, 4 KiB |
| Two OTA core slots | 0x10000, 0x310000 | 3 MiB each |
| OTA boot metadata | 0x610000 | 8 KiB |
| Four app extents | 0x620000, 0x890000, 0xB00000, 0xD70000 | 0x270000 bytes each |

The four extents provide 9.75 MiB of app storage. A download needs a contiguous run of 4 KiB sectors in one extent. An update stages the new copy alongside the confirmed one. The library and selected app are committed together in NVS. An interrupted download leaves the confirmed copy available. A failed first boot can roll an app or core back to its previous working version. Devices on the old LAN-only firmware need a one-time update from their previously trusted server or a commissioned USB flash to reach the public release channel.

## Diagnostics

The USB console runs at 115200 baud. Open it with DTR and RTS disabled to avoid resetting the panel. `STATUS` reports the slot, running app and versions, Wi-Fi, preferences and free app space. `APP check`, `APP install core`, `APP install hemel`, `APP open lakes` and `APP delete hemel` invoke the corresponding library actions. `SETTINGS` opens the touchscreen controls. For USB Wi-Fi provisioning, run `python3 firmware/core/provision.py "$PORT"` with pySerial installed.

For feed diagnosis, record the console while the tablet runs normally. Hemel logs relay connections, freshness changes and live train IDs. A `SHOT` framebuffer capture takes about 14 seconds over USB and can itself interrupt the feed. Lakes logs each HTTPS vehicle snapshot. [Hemel feed behaviour](../../apps/hemel/README.md#live-feed)

## Diagnosing intermittent stale maps over USB

Connect the tablet’s USB serial port at 115200 baud. The reader opens the port with DTR and RTS disabled. Run it from the repository root. With several USB serial devices attached, use `--list` and pass the tablet’s port as the last argument. An ESP-IDF Python environment already includes pySerial.

```sh
# Core 0.9.22: start before reproducing the issue, then press Ctrl-C.
uv run --with pyserial firmware/core/netlog.py --live | tee tablet-live.log

# Core 0.9.23: retrieve recent history after seeing Stale, before restarting the tablet.
uv run --with pyserial firmware/core/netlog.py | tee tablet-netlog.log

# Retrieve history and continue recording new events.
uv run --with pyserial firmware/core/netlog.py --follow | tee tablet-netlog.log
```

In a serial terminal, send `NETLOG` followed by Enter for the same history. `STATUS` also works on 0.9.22. Core 0.9.23 retains the most recent 256 diagnostic events in RAM (16 if external RAM allocation fails). A restart or app switch that reboots the tablet clears that history. The dump reports its firmware, app, boot ID, uptime, UTC, current signal strength and how many older events rolled out. UTC becomes meaningful after network time synchronises. Each row carries milliseconds since boot. The buffer records endpoint labels, measurements and error codes. It excludes Wi-Fi names, credentials, request URLs and response bodies.

| What appears around the incident | How to interpret it |
| --- | --- |
| `wifi disconnected` then `wifi got_ip` | The tablet lost its Wi-Fi association and regained an IP address. The disconnect reason and RSSI narrow down the local link issue. |
| `http … open`, `headers`, `read` or `incomplete` | The request failed at that stage. Read the elapsed time, bytes received, errno and ESP-TLS fields. A zero HTTP status means the tablet recorded no HTTP response code. |
| `status=429` or `upgrade_http=429` | The responding HTTP endpoint or WebSocket gateway rate-limited the request. `5xx` indicates a server or gateway error. The log includes the retry interval when supplied in seconds. |
| `projection state=Partial` | Check `live_areas` to see which signalling areas are current. From 0.9.25, an area that has been quiet for 45 seconds can resume on the same connection while other areas keep updating. |
| `relay feed_timeout`, `timestamp_skew`, `sequence_gap` | The WCML feed saw no fresh signalling data anywhere on the map for over 45 seconds, rejected a relay timestamp, or missed a numbered message. Core 0.9.23–0.9.24 logged `area_timeout` or `late_update` and reconnected when even one area went quiet. |
| `display frame_timeout`, `rejected_frame`, `relay slow_processing`, `local_queue_full` | The WCML display can independently go stale after 6.5 seconds without an accepted frame. Processing times and queue events help distinguish a busy tablet from a quiet relay. |
| `http lakes-snapshot ok` with `upstream rail http status=429` | The tablet reached the Lakes service and the service reported rate limiting from its rail provider. Bus and rail have separate source records. A service running the older response format reports a failed source as `unknown`. |
| `upstream … ok` with `stale_fixes` or high `snapshot_age_s` | The HTTP request succeeded. Compare snapshot age, source generation age and the number of fixes already at least two minutes old. Individual Lakes vehicles can age between polls. |

When sharing a capture, include the map name, the approximate time Stale first appeared and whether it recovered on its own. The lines on both sides of the transition are usually the most informative.
