import CryptoKit
import JavaScriptCore
import XCTest
@testable import OpenTubeX

/// The host functions that sync's encryption and compression rely on. They must
/// match Web Crypto and CompressionStream byte for byte, or the Apple TV cannot
/// read what the other apps synced.
final class NativeHostTests: XCTestCase {
    private var context: JSContext!
    private var host: NativeHost!

    override func setUpWithError() throws {
        context = JSContext()
        host = try NativeHost(context: context, queue: .main, plugins: [:])
        context.setObject(host.object, forKeyedSubscript: "native" as NSString)
    }

    private func evaluate(_ script: String) -> JSValue {
        var failure: String?
        context.exceptionHandler = { _, exception in failure = exception?.toString() }
        let value = context.evaluateScript(script)!
        XCTAssertNil(failure, script)
        return value
    }

    func testReadsTypedArraysFromTheirOffset() {
        XCTAssertEqual(host.data(evaluate("new Uint8Array([1, 2, 3, 4, 5]).subarray(2, 4)")), Data([3, 4]))
        XCTAssertEqual(host.data(evaluate("new Uint8Array(new Uint8Array([9, 8, 7]).buffer, 1)")), Data([8, 7]))
        XCTAssertEqual(host.data(evaluate("new Uint8Array(0)")), Data())
        XCTAssertNil(host.data(evaluate("null")))
    }

    func testPassesBytesToJavaScript() {
        context.setObject(host.bytes(Data([5, 6, 7])), forKeyedSubscript: "bytes" as NSString)
        XCTAssertEqual(evaluate("bytes instanceof Uint8Array && Array.from(bytes).join(',')").toString(), "5,6,7")
    }

    func testConvertsUtf8LikeTextEncoderAndTextDecoder() {
        XCTAssertEqual(host.data(evaluate("native.encodeUtf8('a\\u0000é日🎬')")), Data("a\0é日🎬".utf8))
        // A lone surrogate becomes U+FFFD.
        XCTAssertEqual(host.data(evaluate("native.encodeUtf8('a\\ud83c')")), Data([0x61, 0xef, 0xbf, 0xbd]))
        XCTAssertTrue(evaluate("native.decodeUtf8(native.encodeUtf8('a\\u0000é日🎬'), true) === 'a\\u0000é日🎬'").toBool())
        XCTAssertTrue(evaluate("native.decodeUtf8(new Uint8Array(0), true) === ''").toBool())
        // The caller removes a byte order mark.
        XCTAssertTrue(evaluate("native.decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), false) === '\\ufeffa'").toBool())
        // Each incomplete sequence becomes one U+FFFD, as does each byte that can't start one.
        XCTAssertTrue(evaluate("native.decodeUtf8(new Uint8Array([0x61, 0xff, 0xe2, 0x82, 0x62, 0xed, 0xa0, 0x80]), false) === 'a\\ufffd\\ufffdb\\ufffd\\ufffd\\ufffd'").toBool())
        XCTAssertTrue(evaluate("(() => { try { native.decodeUtf8(new Uint8Array([0xc3]), true) } catch { return true } })()").toBool())
    }

    func testDecryptsWhatAesGcmEncrypts() throws {
        let key = SymmetricKey(size: .bits256)
        let nonce = AES.GCM.Nonce()
        let sealed = try AES.GCM.seal(Data("library".utf8), using: key, nonce: nonce, authenticating: Data("context".utf8))
        context.setObject(host.bytes(key.withUnsafeBytes { Data($0) }), forKeyedSubscript: "key" as NSString)
        context.setObject(host.bytes(Data(nonce)), forKeyedSubscript: "iv" as NSString)
        // Web Crypto appends the tag to the ciphertext. A view into a larger
        // buffer, as sync passes, must decrypt the same.
        let combined = Data([0, 0]) + sealed.ciphertext + sealed.tag
        context.setObject(host.bytes(combined), forKeyedSubscript: "data" as NSString)
        context.setObject(host.bytes(Data("context".utf8)), forKeyedSubscript: "aad" as NSString)
        let plain = evaluate("native.aesGcm(false, key, iv, data.subarray(2), aad, 128)")
        XCTAssertEqual(host.data(plain), Data("library".utf8))
        let roundTrip = evaluate("native.aesGcm(false, key, iv, native.aesGcm(true, key, iv, new Uint8Array([120]), aad, 128), aad, 128)")
        XCTAssertEqual(host.data(roundTrip), Data("x".utf8))
    }

    func testReadsGzipFromBrowsers() throws {
        // Python's gzip of "OpenTubeX sync\n", with the header CompressionStream writes too.
        let gzip = Data(base64Encoded: "H4sIAAAAAAAC//MvSM0LKU1KjVAorsxL5gIAIdl2EA8AAAA=")!
        XCTAssertEqual(try Zlib.decompress(gzip, format: "gzip"), Data("OpenTubeX sync\n".utf8))
    }

    func testChecksGzipHeaders() throws {
        // The same member with a header checksum (FHCRC), then with a wrong one and with a reserved flag.
        let checked = Data(base64Encoded: "H4sIAgAAAAAA/5DJ8y9IzQspTUqNUCiuzEvmAgAh2XYQDwAAAA==")!
        XCTAssertEqual(try Zlib.decompress(checked, format: "gzip"), Data("OpenTubeX sync\n".utf8))
        XCTAssertThrowsError(try Zlib.decompress(Data(base64Encoded: "H4sIAgAAAAAA/5HJ8y9IzQspTUqNUCiuzEvmAgAh2XYQDwAAAA==")!, format: "gzip"))
        XCTAssertThrowsError(try Zlib.decompress(Data(base64Encoded: "H4sIIgAAAAAA/5DJ8y9IzQspTUqNUCiuzEvmAgAh2XYQDwAAAA==")!, format: "gzip"))
    }

    func testDecompressesWhatItCompresses() throws {
        let text = Data(String(repeating: "{\"videoId\":\"jNQXAC9IVRw\"},", count: 5000).utf8)
        for format in ["gzip", "deflate", "deflate-raw"] {
            let compressed = try Zlib.compress(text, format: format)
            XCTAssertLessThan(compressed.count, text.count / 10, format)
            XCTAssertEqual(try Zlib.decompress(compressed, format: format), text, format)
        }
    }

    func testStoresCoreAndLibraryDataInCachesDirectory() throws {
        // Physical Apple TVs reject writes to Application Support, while the simulator allows them.
        let caches = try FileManager.default
            .url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .resolvingSymlinksInPath()
            .path

        let files = try CoreFiles()
        XCTAssertTrue(files.directory.resolvingSymlinksInPath().path.hasPrefix(caches + "/"))
        let fileName = "test-\(UUID().uuidString).txt"
        defer { try? files.remove(fileName) }
        try files.write(fileName, "hello")
        try files.append(fileName, " world")
        XCTAssertEqual(try files.read(fileName), "hello world")

        let libraryDirectory = try LibraryDatabase.directory()
        XCTAssertTrue(libraryDirectory.resolvingSymlinksInPath().path.hasPrefix(caches + "/"))
        let database = try LibraryDatabase(directory: libraryDirectory, name: "test-\(UUID().uuidString.lowercased())")
        defer { try? database.drop() }
        _ = try database.execute([["CREATE TABLE items (value TEXT)"], ["INSERT INTO items (value) VALUES (?)", ["ok"]]], transaction: true)
        let rows = try database.execute([["SELECT value FROM items"]], transaction: false)
        XCTAssertEqual((rows.first as? [[Any]])?.first?.first as? String, "ok")
    }
}
