#!/usr/bin/env python3
"""Read the Transport Display USB feed diagnostics at 115200 baud."""
import argparse
from datetime import datetime, timezone
import re
import sys
import time

try:
    import serial
    from serial.tools.list_ports import comports
except ImportError:
    sys.exit("Install pySerial in your Python environment, or run: uv run --with pyserial firmware/core/netlog.py")


ansi = re.compile(r"\x1b\[[0-9;]*m")
legacy_log = re.compile(r"\b(?:feed|lakes|panel_wifi|esp-tls|HTTP_CLIENT|websocket_client|transport_ws): ")
end_marker = re.compile(r"NETLOG_END boot=([0-9a-f]{8}) last=(\d+)")


def dump(port, cursor=None):
    cmd = "NETLOG" if cursor is None else "NETLOG %s %s" % cursor
    port.write(("\n" + cmd + "\n").encode("ascii"))
    deadline = time.monotonic() + 8
    began = False
    while time.monotonic() < deadline:
        line = ansi.sub("", port.readline().decode("utf-8", "replace")).strip()
        if line == "NETLOG_BUSY" or line.startswith("NETLOG_ERROR"):
            raise RuntimeError(line + " (retry the command)")
        if line.startswith("NETLOG_BEGIN "):
            began = True
        if not began or not line.startswith(("NETLOG ", "NETLOG_BEGIN ", "NETLOG_LOST ", "NETLOG_END ")):
            continue
        print(line, flush=True)
        end = end_marker.fullmatch(line)
        if end:
            return end.groups()
        deadline = time.monotonic() + 8
    if began:
        raise RuntimeError("USB log ended before NETLOG_END. Reconnect and run the command again.")
    raise RuntimeError("No NETLOG reply. On 0.9.22 use --live and leave USB connected while reproducing the issue.")


def live(port):
    port.write(b"\nSTATUS\n")
    print("Listening for live feed events. Press Ctrl-C to finish.", file=sys.stderr)
    while True:
        line = ansi.sub("", port.readline().decode("utf-8", "replace")).strip()
        if legacy_log.search(line) or line.startswith(("TRANSPORT_STATUS ", "TRANSPORT_READY ")):
            print(datetime.now(timezone.utc).isoformat(timespec="seconds"), line, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", help="serial device (optional for a single USB serial adapter)")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--list", action="store_true", help="show available USB serial ports")
    modes.add_argument("--follow", action="store_true", help="dump history then collect new entries every five seconds")
    modes.add_argument("--live", action="store_true", help="collect existing live ESP-IDF console messages, including on 0.9.22")
    args = parser.parse_args()
    devices = [p.device for p in comports() if p.vid is not None]
    if args.list:
        print("\n".join(devices) or "No USB serial adapter detected.")
        return
    if not args.port and len(devices) != 1:
        parser.error("Connect the tablet by USB and use --list, or specify the port explicitly.")
    port = serial.Serial(port=None, baudrate=115200, timeout=0.5, write_timeout=2)
    port.dtr = port.rts = False
    port.port = args.port or devices[0]
    with port:
        if args.live:
            live(port)
        else:
            cursor = dump(port)
            while args.follow:
                time.sleep(5)
                cursor = dump(port, cursor)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (RuntimeError, serial.SerialException) as exc:
        sys.exit(str(exc))
