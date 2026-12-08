"""Exercise the first-flash sequence without attaching or programming a tablet."""
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

source = Path(__file__).resolve().parents[2] / "firmware/core/flash-tablet.py"
spec = importlib.util.spec_from_file_location("tablet", source)
tablet = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tablet)

class ReadError(Exception):
    pass


class Commissioning(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.root = Path(self.work.name)
        self.tool = MagicMock()
        self.tool.FatalError = ReadError
        self.rom = self.tool.detect_chip.return_value.__enter__.return_value
        self.rom.CHIP_NAME = "ESP32-P4"
        self.rom.secure_download_mode = False
        self.rom.get_chip_revision.return_value = 103
        self.rom.get_secure_boot_enabled.return_value = False
        self.rom.get_flash_encryption_enabled.return_value = False
        self.tool.detect_flash_size.return_value = "16MB"
        self.esp = self.tool.run_stub.return_value
        self.esp.read_mac.return_value = (1, 2, 3, 4, 5, 6)
        self.original = b"\xff" * tablet.FLASH_BYTES
        self.esp.read_flash = self.read_block
        self.images = [(0x10000, b"core")]

    def read_block(self, offset, size):
        self.assertLessEqual(size, 1024)
        return self.original[offset:offset + size]

    def flash(self):
        tablet.commission(self.tool, "mock-port", 115200, self.images, self.root)

    def test_blank_board(self):
        self.flash()
        backup, = self.root.glob("010203040506-*.bin")
        self.assertEqual(backup.read_bytes(), self.original)
        ops = [c[0] for c in self.tool.method_calls if c[0] in
               ("read_flash", "verify_flash", "write_flash", "reset_chip", "erase_region")]
        self.assertEqual(ops, ["verify_flash", "write_flash", "verify_flash", "reset_chip"])

    def test_factory_settings(self):
        self.original = b"\x00" * tablet.FLASH_BYTES
        self.flash()
        self.tool.erase_region.assert_called_once_with(self.esp, 0x9000, 0x7000)

    def test_backup_failure_preserves_flash(self):
        self.tool.verify_flash.side_effect = OSError("backup failed")
        with self.assertRaises(OSError):
            self.flash()
        self.tool.erase_region.assert_not_called()
        self.tool.write_flash.assert_not_called()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_dropped_packet_resumes_on_a_fresh_connection(self):
        failed_offset = 0x5d000
        # Make a missed, duplicated or misplaced block visible in the final comparison.
        self.original = b"".join(i.to_bytes(4, "little") * 256 for i in range(tablet.FLASH_BYTES // 1024))
        resumed = MagicMock()
        resumed.read_mac.return_value = self.esp.read_mac.return_value
        self.tool.run_stub.side_effect = [self.esp, resumed]
        def interrupted(offset, size):
            if offset == failed_offset:
                raise ReadError("Corrupt data")
            return self.read_block(offset, size)
        self.esp.read_flash = interrupted
        offsets = []
        def recovered(offset, size):
            offsets.append(offset)
            return self.read_block(offset, size)
        resumed.read_flash = recovered
        self.flash()
        self.assertEqual(offsets, list(range(failed_offset, tablet.FLASH_BYTES, 1024)))
        backup, = self.root.glob("*.bin")
        self.assertEqual(backup.read_bytes(), self.original)
        self.tool.reset_chip.assert_called_once_with(resumed)
        self.assertEqual(self.tool.detect_chip.return_value.__exit__.call_count, 2)

    def test_persistent_short_reads_abort(self):
        self.esp.read_flash = Mock(return_value=b"short")
        with self.assertRaisesRegex(ValueError, "0x00000000 after 3 attempts"):
            self.flash()
        self.assertEqual(self.esp.read_flash.call_count, 3)
        self.assertEqual(self.tool.detect_chip.call_count, 3)
        self.tool.verify_flash.assert_not_called()
        self.tool.write_flash.assert_not_called()
        self.tool.erase_region.assert_not_called()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_reconnect_to_different_tablet_aborts(self):
        self.esp.read_flash = Mock(side_effect=ReadError("Missing digest"))
        self.esp.read_mac.side_effect = [bytes(6), bytes([1] * 6)]
        with self.assertRaisesRegex(ValueError, "different tablet"):
            self.flash()
        self.esp.read_flash.assert_called_once()
        self.tool.write_flash.assert_not_called()
        self.tool.erase_region.assert_not_called()

    def test_unsupported_boards(self):
        for field, value in (("get_chip_revision", 300), ("get_secure_boot_enabled", True),
                             ("get_flash_encryption_enabled", True)):
            with self.subTest(field=field):
                method = getattr(self.rom, field)
                default = method.return_value
                method.return_value = value
                with self.assertRaises(ValueError):
                    self.flash()
                method.return_value = default
        self.tool.detect_flash_size.return_value = "8MB"
        with self.assertRaises(ValueError):
            self.flash()
        self.tool.verify_flash.assert_not_called()
        self.tool.write_flash.assert_not_called()

    def test_existing_install(self):
        data = bytearray(self.original)
        data[0x310050:0x310070] = b"transport_display".ljust(32, b"\0")
        self.original = bytes(data)
        with self.assertRaisesRegex(ValueError, "already installed"):
            self.flash()
        self.tool.write_flash.assert_not_called()
        self.tool.erase_region.assert_not_called()

    def test_programming_verification_failure(self):
        self.tool.verify_flash.side_effect = [None, OSError("readback failed")]
        with self.assertRaises(OSError):
            self.flash()
        self.tool.reset_chip.assert_not_called()


if __name__ == "__main__":
    unittest.main()
