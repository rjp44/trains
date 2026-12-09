# Transport Display

Transport Display runs live transport maps on a 10.1-inch Elecrow CrowPanel and in a browser. The tablet core runs four independently installable apps. The signed directory lists the versions available for download.

[created by rjp44](https://github.com/rjp44/trains)

| App | What it shows |
| --- | --- |
| [Hemel rail monitor](https://transport.pickering.org/apps/hemel/) | Live trains, signals and booked calls around Hemel Hempstead and Watford Junction, with three recorded journeys through the diagram. |
| [Lakes Transit](https://transport.pickering.org/apps/lakes/) | Lake District buses, coastal trains and the Lancaster–Carlisle WCML on a relief map. Avanti, TransPennine Express and Lumo trains have their own liveries. |
| [Crewe to Birmingham International](https://transport.pickering.org/apps/crewe-birmingham/) | Scrollable track diagram via Stafford, Wolverhampton and Birmingham New Street, with train descriptions on running lines and platform roads and mapped signal indications at Crewe and around Birmingham. |
| [Preston to Crewe](https://transport.pickering.org/apps/preston-crewe/) | Scrollable track diagram via Wigan North Western and Warrington Bank Quay, with individual running lines, platform berths and signal indications at Crewe. |

## Get the apps

The public site opens the app directory. Choose **Open in browser** for any route. Each map has Settings at the top left. The top-right button cycles through Light, Dark and Sunset (automatic). At the top of **Settings → App**, **Current app** shows the open app by name. Choose another name to switch. The browser lists the directory when online and saved apps when offline. The tablet lists installed apps. Views, filters and replay controls follow the selector. **Downloads** lets you search the directory, save another app for offline use, check for updates and remove a saved copy. The bundled recordings work offline after the browser finishes downloading the app.

On all three WCML web maps, pinch or use **−** and **+** to adjust track spacing. Hemel puts the controls in the map toolbar. On the web and tablet, Hemel’s **15-mile sector** fits the full route, with optional DC and Abbey stops labelled where space permits. The two regional maps have zoom controls beside **Location**. Click the percentage to reset. On the tablet, all three WCML maps, including Hemel, support continuous two-finger zoom and one-finger panning. Trains and signal aspects update over fixed track geometry. A train label can extend past its berth at tight spacing. Neighbouring station names move onto a second row as needed. When junction and approach labels no longer fit, they hide together.

In **Settings → App → Train labels**, choose **Headcode** or **Operator + destination**. The latter pairs the operator with the abbreviated destination. London Overground uses an orange roundel and London Underground uses a red roundel. Both have a blue bar and a thin white contour. Confirmed freight shows **FRT**. Tap a train for its headcode and service details. An unidentified working keeps its reported headcode. An identified TfL service keeps its roundel when the destination abbreviation is unavailable. The three signalling maps share this preference on the same tablet or browser.

Tap a station and choose **Watch**, or use **Settings → App → Watch station**. Each map remembers its own station. On the three line diagrams, its name and track background are highlighted while the station watch is active. Reported trains bring up a service card. On Preston to Crewe, Crewe to Birmingham and Lakes, tap **Unwatch** followed by the station name directly on that card to dismiss it and turn off the station’s alerts. **Sound** can play a horn for every arrival or only confirmed stopping trains. On the WCML maps, **Follow train** beside the headcode outlines the train, keeps it in view and pauses station cards and horns. **Stop following** or the train leaving the map restores the station watch.

In **Display**, choose **Sunrise / sunset** to follow the active map’s UK location or adjust map brightness. **Sound** controls train horns, **Wi-Fi** reports browser connectivity, and **About** credits the data sources. [App directory](https://transport.pickering.org/apps/) · [Machine-readable directory](https://transport.pickering.org/directory.json)

On a commissioned tablet, connect to Wi-Fi in **Settings**, then open **Downloads** (**Apps** on core 0.9.5 and earlier). From core 0.9.6, opening Downloads checks both firmware and app versions in the background. **Directory** shows each app's download size and flash space, and the header shows remaining capacity. **Installed** lets you open or delete apps offline. **About** shows versions, data credits and a QR link to this repository. [Hardware, commissioning and OTA](firmware/core/README.md)

## Run locally

Use Node.js 22.4 or newer. From the repository root, install the dependencies and run the development server for the app you want.

```sh
npm ci --prefix esp32
npm ci --prefix lakes
node server.mjs
# In another terminal, or separately
node lakes/server.mjs
```

Hemel listens on port 8174. Lakes listens on port 8186 and uses Python for its local bus-data reader. Both new corridor apps are included in the static build. For the public app directory and signed PWAs, run `node build-preview.mjs`. Netlify publishes the resulting `dist/` and proxies the live HTTP endpoints. [Hemel guide](apps/hemel/README.md) · [Lakes guide](lakes/README.md) · [WCML panels](web/corridor/README.md) · [Tests and simulator](tests/conformance/README.md)

## How a release works

The core owns the touchscreen, Wi-Fi, app storage and updater. Each app package contains a manifest, data, attribution and tables for one of the core’s renderers. A new app can reuse a renderer. Adding a renderer requires a core update. A browser app verifies the same signed package and uses its web renderer. The release key stays with the publisher. Netlify deploys the public catalogue and content-addressed files committed under `releases/`. [Package format](packages/app-format/README.md) · [Publishing guide](firmware/core/README.md#publishing-a-release)

The core version lives in `firmware/core/VERSION`. Each app owns the version in `apps/<id>/app.json`. Change the component that ships. Release tags identify the source and signed catalogue for each rollout.

**Design decision for TfL train labels.** In **Operator + destination** mode, pair the abbreviated destination with the orange Overground roundel for London Overground or the red-and-blue Underground roundel for any identified Tube movement. Use the same Tube symbol across lines. On track shared with Network Rail the location generally implies the Tube line, as it does for the Bakerloo at Harrow & Wealdstone. Use a thin white contour around the ring and bar on the existing train badge in both themes. [Light and dark previews](previews/Watford-DC-roundel-preview.png)

## Licence and credits

The project's original software is licensed under the GNU General Public License, version 3 only (SPDX `GPL-3.0-only`). Third-party software, rail mappings, map tiles, timetable data, terrain and fonts retain their respective licences and attribution. [GPLv3 licence](LICENSE) · [Hemel credits](apps/hemel/credits.md) · [Lakes credits](apps/lakes/credits.md)
