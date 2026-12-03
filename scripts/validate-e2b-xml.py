"""Validate generated E2B(R3) XML against the checked-in official ICH XSD.

Run from anywhere with: python scripts/validate-e2b-xml.py [file.xml ...]
Without file arguments, validates every XML fixture in artifacts/e2b-r3.
Requires lxml (pip install lxml). This checks schema structure, not VigiFlow
validated-import acceptance or clinical correctness.
"""

import hashlib
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from lxml import etree


ROOT = Path(__file__).resolve().parents[1]
PACKAGE_DIR = ROOT / "regulatory-assets" / "e2b-r3" / "official-ich"
PACKAGE = PACKAGE_DIR / "ICH_ICSR_XML_Schema_Set_v2.5.zip"
SCHEMA_PATH = Path("4_ICH_ICSR_Schema_Files/multicacheschemas/MCCI_IN200100UV01.xsd")


def main(paths: list[str]) -> int:
    checksums = (PACKAGE_DIR / "CHECKSUMS.sha256").read_text().splitlines()
    expected = next(
        line.split()[0] for line in checksums if line.endswith("*" + PACKAGE.name)
    )
    actual = hashlib.sha256(PACKAGE.read_bytes()).hexdigest()
    if actual != expected:
        print("Official ICH schema archive checksum mismatch", file=sys.stderr)
        return 2

    files = [Path(p) for p in paths] if paths else sorted((ROOT / "artifacts/e2b-r3").glob("*.xml"))
    if not files:
        print("No XML files to validate", file=sys.stderr)
        return 2

    failures = 0
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    with TemporaryDirectory(prefix="safetycore-ich-xsd-") as directory:
        with ZipFile(PACKAGE) as archive:
            archive.extractall(directory)
        schema = etree.XMLSchema(etree.parse(str(Path(directory) / SCHEMA_PATH), parser))
        for file in files:
            try:
                document = etree.parse(str(file), parser)
                if not schema.validate(document):
                    raise ValueError(str(schema.error_log.last_error))
            except (OSError, etree.XMLSyntaxError, ValueError) as error:
                failures += 1
                print(f"FAIL {file}: {error}")
            else:
                print(f"PASS {file}")
    print(f"Validated {len(files)} file(s); {failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
