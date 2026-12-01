"""Package a matching ESP-IDF first-flash build and signed core for offline USB commissioning."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("build", type=Path)
parser.add_argument("signing_dir", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
core = root / "firmware/core"
public = (root / "releases/signing.pem").read_bytes()
key = serialization.load_pem_private_key((args.signing_dir / "signing.key").read_bytes(), password=None)
published_key = serialization.load_pem_public_key(public)
if key.public_key().public_numbers() != published_key.public_numbers():
    parser.error("Signing key differs from release public key.")
catalogue = json.loads((root / "releases/catalog.json").read_bytes())
body = base64.b64decode(catalogue["payload"])
published_key.verify(base64.b64decode(catalogue["signature"]), body, ec.ECDSA(hashes.SHA256()))
release = json.loads(body)
entry = release["artifacts"]["core"]
version = (core / "VERSION").read_text().strip()
flash = json.loads((args.build / "flasher_args.json").read_bytes())
if (entry["versionName"] != version or flash["extra_esptool_args"]["chip"] != "esp32p4" or
        flash["flash_settings"] != {"flash_mode": "dio", "flash_size": "16MB", "flash_freq": "80m"}):
    parser.error("Unexpected core version or ESP-IDF flash settings.")
files = {}
images = {}
for offset, file in flash["flash_files"].items():
    data = (args.build / file).read_bytes()
    name = Path(file).name
    files[name] = data
    images[name] = {"offset": int(offset, 0), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
if images["transport_display.bin"]["sha256"] != entry["sha256"]:
    parser.error("The supplied build differs from the signed OTA core.")
payload = json.dumps(dict(board=release["board"], version=version, images=images)).encode()
signature = key.sign(payload, ec.ECDSA(hashes.SHA256()))
files["kit.json"] = json.dumps({k: base64.b64encode(v).decode() for k, v in
                                (("payload", payload), ("signature", signature))}).encode()
files.update({"signing.pem": public, "flash-tablet.py": (core / "flash-tablet.py").read_bytes(),
              "README.md": (core / "USB-SETUP.md").read_bytes(), "requirements.txt": b"esptool==5.7.0\n"})
args.output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(args.output, "x", ZIP_DEFLATED) as archive:
    for name, data in files.items():
        archive.writestr(name, data)
print(args.output)
