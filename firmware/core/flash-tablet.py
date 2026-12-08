"""Commission an Elecrow CrowPanel Advanced 10.1 V1.2 using a signed Transport Display USB kit."""
import argparse
import base64
import hashlib
import json
import os
from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
from pathlib import Path

FLASH_BYTES = 16 * 1024 * 1024
BACKUP_BLOCK_BYTES = 1024
READ_ATTEMPTS = 3
BOARD = "crowpanel-p4-v1.2-rev1"
# Offsets and maximum lengths for the four regions supplied by ESP-IDF.
REGIONS = {
    "bootloader.bin": (0x2000, 0x6000),
    "partition-table.bin": (0x8000, 0x1000),
    "transport_display.bin": (0x10000, 0x300000),
    "ota_data_initial.bin": (0x610000, 0x2000),
}


def read_kit(folder):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    signed = json.loads((folder / "kit.json").read_bytes())
    body = base64.b64decode(signed["payload"], validate=True)
    public_key = serialization.load_pem_public_key((folder / "signing.pem").read_bytes())
    public_key.verify(base64.b64decode(signed["signature"], validate=True), body, ec.ECDSA(hashes.SHA256()))
    kit = json.loads(body)
    if kit["board"] != BOARD or set(kit["images"]) != set(REGIONS):
        raise ValueError("Unexpected target board or set of flash images.")
    images = []
    for name, (offset, limit) in REGIONS.items():
        entry = kit["images"][name]
        data = (folder / name).read_bytes()
        if (entry["offset"] != offset or not 0 < len(data) <= limit or
                len(data) != entry["bytes"] or hashlib.sha256(data).hexdigest() != entry["sha256"]):
            raise ValueError(f"Invalid USB image: {name}")
        images.append((offset, data))
    return kit["version"], images


@contextmanager
def connect_tablet(tool, port, baud):
    with tool.detect_chip(port) as rom:
        if rom.CHIP_NAME != "ESP32-P4" or rom.secure_download_mode:
            raise ValueError("Expected an ESP32-P4 in normal download mode.")
        if not 100 <= rom.get_chip_revision() < 200:
            raise ValueError("This kit requires ESP32-P4 silicon revision 1.x.")
        if rom.get_secure_boot_enabled() or rom.get_flash_encryption_enabled():
            raise ValueError("This kit requires a board with secure boot and flash encryption disabled.")
        esp = tool.run_stub(rom)
        tool.attach_flash(esp)
        if tool.detect_flash_size(esp) != "16MB":
            raise ValueError("This kit requires 16 MiB of flash.")
        esp.flash_set_parameters(FLASH_BYTES)
        esp.change_baud(baud)
        yield esp


def read_backup(tool, session, port, baud, esp, mac):
    original = bytearray()
    for offset in range(0, FLASH_BYTES, BACKUP_BLOCK_BYTES):
        size = min(BACKUP_BLOCK_BYTES, FLASH_BYTES - offset)
        for attempt in range(1, READ_ATTEMPTS + 1):
            try:
                if esp is None:
                    esp = session.enter_context(connect_tablet(tool, port, baud))
                    if bytes(esp.read_mac()).hex() != mac:
                        raise ValueError("A different tablet is connected. Start its backup separately.")
                # A sub-sector request returns one data packet and its digest.
                block = esp.read_flash(offset, size)
                if len(block) != size:
                    raise tool.FatalError(f"Expected {size} backup bytes, received {len(block)}.")
                original.extend(block)
                break
            except (tool.FatalError, OSError) as error:
                if attempt == READ_ATTEMPTS:
                    raise ValueError(f"Backup failed at {offset:#010x} after {attempt} attempts: {error}") from error
                print(f"Read failed at {offset:#010x}: {error} Reconnecting for attempt "
                      f"{attempt + 1}/{READ_ATTEMPTS}.", flush=True)
                # A failed stream may still be waiting for an acknowledgement.
                session.close()
                esp = None
        if len(original) % (256 * 1024) == 0 or len(original) == FLASH_BYTES:
            print(f"Backed up {len(original) // 1024:,} / {FLASH_BYTES // 1024:,} KiB", flush=True)
    return esp, original


def commission(tool, port, baud, images, backup_dir):
    with ExitStack() as session:
        esp = session.enter_context(connect_tablet(tool, port, baud))
        mac = bytes(esp.read_mac()).hex()
        backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup = backup_dir / f"{mac}-{stamp}.bin"
        print(f"Backing up 16 MiB to {backup}", flush=True)
        esp, original = read_backup(tool, session, port, baud, esp, mac)
        partial = backup.with_suffix(".partial")
        fd = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(original)
                out.flush()
                os.fsync(out.fileno())
            tool.verify_flash(esp, [(0, str(partial))])
            if backup.exists():
                raise FileExistsError(backup)
            partial.replace(backup)
        finally:
            partial.unlink(missing_ok=True)
        for slot in (0x10000, 0x310000):
            if original[slot + 80:slot + 112].split(b"\0")[0] == b"transport_display":
                raise ValueError("Transport Display already installed. Use Settings → Downloads for updates.")
        # Factory demos can leave incompatible NVS behind. The empty launcher
        # recreates its own settings and app index on first boot.
        if original[0x9000:0x10000] != b"\xff" * 0x7000:
            tool.erase_region(esp, 0x9000, 0x7000)
        options = dict(flash_mode="dio", flash_freq="80m", flash_size="16MB")
        tool.write_flash(esp, images, **options)
        tool.verify_flash(esp, images, **options)
        tool.reset_chip(esp)
        print(f"Launcher verified and restarted. Original flash backup: {backup}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--check", action="store_true", help="verify the kit without connecting a tablet")
    action.add_argument("--port", help="USB programming port of the new tablet")
    parser.add_argument("--baud", type=int, default=460800, help="USB transfer rate (default 460800)")
    parser.add_argument("--backup-dir", type=Path, default=Path.home() / "Traintimes-tablet-backups")
    args = parser.parse_args()
    if args.baud <= 0:
        parser.error("--baud must be positive")
    try:
        import esptool
        from cryptography.exceptions import InvalidSignature
    except ImportError:
        parser.exit(1, 'Install the kit dependencies with: python -m pip install -r requirements.txt\n')
    try:
        version, images = read_kit(Path(__file__).resolve().parent)
        print(f"Verified signed CrowPanel USB kit {version}.")
        if args.port:
            commission(esptool, args.port, args.baud, images, args.backup_dir)
    except InvalidSignature:
        parser.exit(1, "USB kit signature verification failed.\n")
    except (ValueError, OSError, KeyError, esptool.FatalError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
