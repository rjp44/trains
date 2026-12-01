# Flash a new CrowPanel tablet

This kit installs the Transport Display launcher on an Elecrow CrowPanel Advanced 10.1-inch V1.2 with an ESP32-P4 revision 1.x and 16 MiB flash. It includes the bootloader, partition table, initial OTA metadata and core firmware.

Unzip the kit and open a terminal in the extracted folder. Set up Python 3.10 or newer once on the commissioning computer.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python flash-tablet.py --check
.venv/bin/python -m serial.tools.list_ports -v
```

Connect one tablet using a data cable and its USB programming port. Replace the example port with the one shown for your tablet.

```sh
.venv/bin/python flash-tablet.py --port /dev/cu.usbmodemXXXX
```

On Windows, use `.venv\Scripts\python.exe` and a port such as `COM4`. If automatic reset cannot enter the bootloader, hold BOOT, tap RESET, then release BOOT and retry.

The script checks the chip, flash size and security settings before writing. It makes a verified 16 MiB backup in `~/Traintimes-tablet-backups`, named with the board MAC and time. Use `--backup-dir PATH` to choose another directory. Keep backups private because they can contain saved settings. It clears factory settings, writes the four image regions, verifies them and restarts the tablet. For a tablet already running Transport Display, use **Settings → Downloads** to update it.

Join Wi-Fi on the tablet. The launcher opens **Downloads** when connected. Choose **Directory**, download an app, then tap **Open**. Repeat the same flash command for the next new tablet, changing the port if needed.
