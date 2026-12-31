import importlib.util
import io
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location(
    "android_apks", Path(__file__).resolve().parents[2] / "_scripts/android/apks.py"
)
apks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(apks)


def elf(*needed, align=0x4000):
    """Build a minimal 64-bit ELF file that links the given libraries."""
    strings, offsets = b"\0", []
    for name in needed:
        offsets.append(len(strings))
        strings += name.encode() + b"\0"
    table = 64 + 2 * 56
    dynamic = b"".join(struct.pack("<qQ", tag, value)
                       for tag, value in [(1, offset) for offset in offsets] + [(5, table), (0, 0)])
    size = table + len(strings) + len(dynamic)
    return (b"\x7fELF\x02\x01\x01" + bytes(9)
            + struct.pack("<HHIQQQIHHHHHH", 3, 183, 1, 0, 64, 0, 0, 64, 56, 2, 0, 0, 0)
            + struct.pack("<IIQQQQQQ", 1, 4, 0, 0, 0, size, size, align)
            + struct.pack("<IIQQQQQQ", 2, 4, table + len(strings), table + len(strings), 0,
                          len(dynamic), len(dynamic), 8)
            + strings + dynamic)


def symlink(name, target):
    info = zipfile.ZipInfo(name)
    info.create_system = 3
    info.external_attr = 0o120777 << 16
    return info, target


class ApkPackagingTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.source = Path(self.temp.name) / "source"
        self.output = Path(self.temp.name) / "output"
        self.source.mkdir()
        self.metadata = dict(applicationId="org.opentubex.app.nightly", elements=[])
        for abi in sorted(apks.ABIS | {"universal"}):
            name = f"app-{abi}-nightly.apk"
            self.metadata["elements"].append(dict(
                filters=[] if abi == "universal" else [dict(filterType="ABI", value=abi)],
                versionName="0.34.0-nightly-1234", outputFile=name,
                versionCode=246900 + apks.ABI_VERSION_CODES[abi],
            ))
            self.write_apk(name, apks.ABIS if abi == "universal" else {abi})
        self.write_metadata()

    def write_metadata(self):
        (self.source / "output-metadata.json").write_text(json.dumps(self.metadata))

    def write_lite_apks(self, runtime=False):
        self.metadata["applicationId"] += ".lite"
        self.write_metadata()
        for element in self.metadata["elements"]:
            abi = element["filters"][0]["value"] if element["filters"] else None
            with zipfile.ZipFile(self.source / element["outputFile"], "w") as apk:
                apk.writestr("classes.dex", b"fixture")
                for arch in [abi] if abi else apks.ABIS:
                    apk.writestr(f"lib/{arch}/libopentubex_cast.so", b"fixture")
                    if runtime:
                        apk.writestr(f"lib/{arch}/libffmpeg.so", b"fixture")

    def write_apk(self, name, abis, build_only=False, ffmpeg=b"fixture", python_files=(), ffmpeg_files=(),
                  native_files=(), dex=b"fixture", assets=()):
        def runtime(files):
            data = io.BytesIO()
            with zipfile.ZipFile(data, "w") as archive:
                archive.writestr("usr/lib/runtime.so", b"fixture")
                if build_only:
                    archive.writestr("usr/lib/quickjs/libquickjs.a", b"build-only")
                for entry, content in files:
                    archive.writestr(entry, content)
            return data.getvalue()

        with zipfile.ZipFile(self.source / name, "w") as apk:
            apk.writestr("classes.dex", dex)
            for entry, content in assets:
                apk.writestr(f"assets/public/{entry}", content)
            for abi in abis:
                for executable in ("python", "qjs", "ffprobe"):
                    apk.writestr(f"lib/{abi}/lib{executable}.so", b"fixture")
                apk.writestr(f"lib/{abi}/libffmpeg.so", ffmpeg)
                apk.writestr(f"lib/{abi}/libpython.zip.so", runtime(python_files))
                apk.writestr(f"lib/{abi}/libffmpeg.zip.so", runtime(ffmpeg_files))
                for entry, content in native_files:
                    apk.writestr(f"lib/{abi}/{entry}", content)

    def test_names_and_reports_all_nightly_apks(self):
        report = apks.prepare(self.source, self.output)
        self.assertEqual(len(list(self.output.glob("*.apk"))), 5)
        for abi in apks.ABIS | {"universal"}:
            self.assertIn(f"opentubex-0.34.0-nightly-1234-android-{abi}.apk", report)

    def test_names_release_apks_beta(self):
        self.metadata["applicationId"] = "org.opentubex.app"
        for element in self.metadata["elements"]:
            element["versionName"] = "0.34.0"
        self.write_metadata()
        apks.prepare(self.source, self.output, release=True)
        self.assertTrue((self.output / "org.opentubex.app-0.34.0-beta.apk").exists())
        self.assertTrue((self.output / "org.opentubex.app-0.34.0-beta-arm64-v8a.apk").exists())

    def test_names_lite_nightly_apks(self):
        self.write_lite_apks()
        apks.prepare(self.source, self.output, lite=True)
        self.assertEqual(
            {path.name for path in self.output.glob("*.apk")},
            {f"opentubex-0.34.0-nightly-1234-android-lite-{abi}.apk"
             for abi in apks.ABIS | {"universal"}},
        )

    def test_names_alpha_apks(self):
        self.metadata["applicationId"] = "org.opentubex.app.alpha"
        self.metadata["elements"] = [element for element in self.metadata["elements"]
                                     if element["filters"] and element["filters"][0]["value"] in apks.ALPHA_ABIS]
        self.write_metadata()
        with self.assertRaisesRegex(ValueError, "Expected package org.opentubex.app.nightly"):
            apks.prepare(self.source, self.output)
        apks.prepare(self.source, self.output, alpha=True)
        self.assertEqual(
            {path.name for path in self.output.glob("*.apk")},
            {f"opentubex-alpha-0.34.0-nightly-1234-{abi}.apk" for abi in ("arm64-v8a", "armeabi-v7a")},
        )

    def test_names_lite_release_apks(self):
        self.metadata["applicationId"] = "org.opentubex.app"
        for element in self.metadata["elements"]:
            element["versionName"] = "0.34.0"
        self.write_metadata()
        self.write_lite_apks()
        apks.prepare(self.source, self.output, release=True, lite=True)
        self.assertTrue((self.output / "org.opentubex.app-0.34.0-beta-lite.apk").exists())
        self.assertTrue((self.output / "org.opentubex.app-0.34.0-beta-lite-arm64-v8a.apk").exists())

    def test_rejects_lite_apks_with_the_full_package_id(self):
        self.write_lite_apks()
        with self.assertRaisesRegex(ValueError, "Expected package org.opentubex.app.nightly, found org.opentubex.app.nightly.lite"):
            apks.prepare(self.source, self.output)
        with self.assertRaisesRegex(ValueError, "Expected package org.opentubex.app.lite, found org.opentubex.app.nightly.lite"):
            apks.prepare(self.source, self.output, release=True, lite=True)

    def test_rejects_lite_apks_with_the_yt_dlp_runtime(self):
        self.write_lite_apks(runtime=True)
        with self.assertRaisesRegex(ValueError, "lite APK packages the yt-dlp runtime: ffmpeg"):
            apks.prepare(self.source, self.output, lite=True)
        self.assertFalse(self.output.exists())

    def test_enforces_lite_download_size_budget(self):
        self.write_lite_apks()
        with self.assertRaisesRegex(ValueError, "size budget"):
            apks.prepare(self.source, self.output, lite=True, max_abi_mib=0.0001)

    def test_rejects_shared_architecture_version_codes(self):
        for element in self.metadata["elements"]:
            element["versionCode"] = 246900
        self.write_metadata()
        with self.assertRaisesRegex(ValueError, "Unexpected APK version codes"):
            apks.prepare(self.source, self.output)
        self.assertFalse(self.output.exists())

    def test_rejects_incomplete_set_before_copying(self):
        self.metadata["elements"].pop()
        self.write_metadata()
        with self.assertRaisesRegex(ValueError, "Expected four"):
            apks.prepare(self.source, self.output)
        self.assertFalse(self.output.exists())

    def test_rejects_universal_payload_mislabeled_as_arm64(self):
        self.write_apk("app-arm64-v8a-nightly.apk", apks.ABIS)
        with self.assertRaisesRegex(ValueError, "expected architectures"):
            apks.prepare(self.source, self.output)

    def test_rejects_proprietary_google_classes(self):
        # F-Droid's scanner rejects references to these classes, even unused ones.
        for descriptor in (b"Lcom/google/mlkit/vision/barcode/BarcodeScanner;",
                           b"Lcom/google/android/gms/tasks/OnSuccessListener;"):
            with self.subTest(descriptor=descriptor):
                self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, dex=b"dex\n035\0" + descriptor)
                with self.assertRaisesRegex(ValueError, "proprietary.*" + descriptor.decode()[1:-1]):
                    apks.prepare(self.source, self.output)
                self.assertFalse(self.output.exists())

    def test_accepts_only_webassembly_built_from_source(self):
        # F-Droid rejects prebuilt WebAssembly, so its rebuild needs these modules built from source.
        wasm_dir = Path(self.temp.name) / "wasm"
        (wasm_dir / "quickjs").mkdir(parents=True)
        (wasm_dir / "quickjs/emscripten-module.wasm").write_bytes(b"\0asm built from source")
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, assets=[("1a2b.wasm", b"\0asm built from source")])
        apks.prepare(self.source, self.output, wasm_dir=wasm_dir)

        for path in self.output.iterdir():
            path.unlink()
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, assets=[("3c4d.wasm", b"\0asm from npm")])
        with self.assertRaisesRegex(ValueError, "assets/public/3c4d.wasm is not built from source"):
            apks.prepare(self.source, self.output, wasm_dir=wasm_dir)
        self.assertFalse(any(self.output.iterdir()))

    def test_rejects_build_only_runtime_files(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, build_only=True)
        with self.assertRaisesRegex(ValueError, "build-only"):
            apks.prepare(self.source, self.output)

    def test_resolves_runtime_libraries_through_symlinks_in_either_runtime(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, ffmpeg=elf("libavcodec.so.61", "libc.so"),
                       python_files=[("usr/lib/libz.so.1.3.1", elf()), symlink("usr/lib/libz.so.1", "libz.so.1.3.1")],
                       ffmpeg_files=[("usr/lib/libavcodec.so.61.19.101", elf("libz.so.1")),
                                     symlink("usr/lib/libavcodec.so.61", "libavcodec.so.61.19.101")])
        apks.prepare(self.source, self.output)
        self.assertEqual(len(list(self.output.glob("*.apk"))), 5)

    def test_resolves_runtime_libraries_from_the_native_library_directory(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, ffmpeg=elf("libavcodec.so.61"),
                       ffmpeg_files=[("usr/lib/libavcodec.so.61", elf("libwebp.so"))],
                       native_files=[("libwebp.so", elf())])
        apks.prepare(self.source, self.output)
        self.assertEqual(len(list(self.output.glob("*.apk"))), 5)

    def test_rejects_64_bit_libraries_not_aligned_for_16_kb_pages(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, ffmpeg=elf("libwebp.so"),
                       ffmpeg_files=[("usr/lib/libwebp.so", elf(align=0x1000))])
        with self.assertRaisesRegex(ValueError, r"arm64-v8a: lib/arm64-v8a/libffmpeg\.zip\.so!usr/lib/libwebp\.so is not aligned"):
            apks.prepare(self.source, self.output)
        self.assertFalse(self.output.exists())

    def test_rejects_runtime_without_a_linked_library(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"}, ffmpeg=elf("libavcodec.so.61"),
                       ffmpeg_files=[("usr/lib/libavcodec.so.61", elf("libx264.so.164"))])
        with self.assertRaisesRegex(ValueError, "libavcodec.so.61 needs libx264.so.164"):
            apks.prepare(self.source, self.output)
        self.assertFalse(self.output.exists())

    def test_rejects_python_module_without_a_linked_library(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"},
                       python_files=[("usr/lib/python3.12/lib-dynload/_ssl.cpython-312.so", elf("libssl.so.3"))])
        with self.assertRaisesRegex(ValueError, "_ssl.cpython-312.so needs libssl.so.3"):
            apks.prepare(self.source, self.output)

    def test_rejects_dangling_runtime_symlinks(self):
        self.write_apk("app-arm64-v8a-nightly.apk", {"arm64-v8a"},
                       ffmpeg_files=[symlink("usr/lib/libz.so.1", "libz.so.1.3.1")])
        with self.assertRaisesRegex(ValueError, "dangling symlink: usr/lib/libz.so.1"):
            apks.prepare(self.source, self.output)

    def test_enforces_download_size_budget(self):
        with self.assertRaisesRegex(ValueError, "size budget"):
            apks.prepare(self.source, self.output, max_abi_mib=0.001)
        self.assertFalse(self.output.exists())

    def test_enforces_universal_download_size_budget(self):
        inspect = apks.inspect_apk

        def inspect_oversized_universal(path, abi, lite=False, wasm=None):
            sizes = inspect(path, abi, lite, wasm)
            if abi == "universal":
                sizes["native"] += round(225.01 * apks.MIB) - sum(sizes.values())
            return sizes

        with patch.object(apks, "inspect_apk", side_effect=inspect_oversized_universal):
            with self.assertRaisesRegex(ValueError, "225.01 MiB exceeds the 225 MiB size budget"):
                apks.prepare(self.source, self.output)
        self.assertFalse(self.output.exists())

    def test_rejects_nightly_package_in_release_upload(self):
        with self.assertRaisesRegex(ValueError, "Expected package"):
            apks.prepare(self.source, self.output, release=True)

    def test_rejects_stale_output_files(self):
        self.output.mkdir()
        (self.output / "stale.apk").touch()
        with self.assertRaisesRegex(ValueError, "must be empty"):
            apks.prepare(self.source, self.output)


if __name__ == "__main__":
    unittest.main()
