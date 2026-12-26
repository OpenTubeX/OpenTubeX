import CryptoKit
import JavaScriptCore
import Network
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
        var gzip = Data(base64Encoded: "H4sIAAAAAAAC//MvSM0LKU1KjVAorsxL5gIAIdl2EA8AAAA=")!
        XCTAssertEqual(try Zlib.decompress(gzip), Data("OpenTubeX sync\n".utf8))
        // Damaged data, here a wrong checksum, must not reach the library.
        gzip[gzip.count - 5] ^= 1
        XCTAssertThrowsError(try Zlib.decompress(gzip))
    }

    func testDecompressesWhatItCompresses() throws {
        let text = Data(String(repeating: "{\"videoId\":\"jNQXAC9IVRw\"},", count: 5000).utf8)
        let compressed = try Zlib.compress(text)
        XCTAssertLessThan(compressed.count, text.count / 10)
        XCTAssertEqual(try Zlib.decompress(compressed), text)
    }

    /// A new connection takes longer, and a cookie would let YouTube recognize a returning visitor.
    @MainActor
    func testReusesOneConnectionWithoutKeepingCookies() async throws {
        let queue = DispatchQueue(label: "native-request-test")
        var connections = 0
        var requests: [String] = []
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .loopback
        let listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { connection in
            connections += 1
            connection.start(queue: queue)
            func receive(_ received: Data = Data()) {
                connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, _, _ in
                    guard let data else { connection.cancel(); return }
                    let request = String(decoding: received + data, as: UTF8.self)
                    guard request.hasSuffix("\r\n\r\n") else { receive(received + data); return }
                    requests.append(request)
                    let status = request.contains(" /redirect ") ? "302 Found\r\nLocation: /target" : "200 OK"
                    connection.send(content: Data("HTTP/1.1 \(status)\r\nSet-Cookie: visitor=known; Path=/\r\nContent-Length: 2\r\n\r\nok".utf8),
                                    completion: .contentProcessed { _ in receive() })
                }
            }
            receive()
        }
        let ready = expectation(description: "Server ready")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.start(queue: queue)
        defer { listener.cancel() }
        await fulfillment(of: [ready], timeout: 30)
        let base = "http://127.0.0.1:\(try XCTUnwrap(listener.port).rawValue)"

        let finished = expectation(description: "Requests finished")
        let finish: @convention(block) (String) -> Void = { results in
            XCTAssertEqual(results, "302 ok,200 ok,302 ok,200 ok,302 ok,200 ok")
            finished.fulfill()
        }
        context.setObject(finish, forKeyedSubscript: "finish" as NSString)
        _ = evaluate("""
            const results = []
            const next = () => {
              if (results.length === 6) return finish(results.join())
              native.request({
                id: `request ${results.length}`, method: 'GET', url: '\(base)/redirect', headers: [], timeout: 20000,
                redirect: results.length % 2 === 0 ? 'manual' : 'follow',
              }, null, (error, head, body) => {
                results.push(error ?? `${head.status} ${native.decodeUtf8(body, false)}`)
                next()
              })
            }
            next()
            """)
        await fulfillment(of: [finished], timeout: 60)

        queue.sync {
            XCTAssertEqual(requests.count, 9)
            XCTAssertFalse(requests.contains { $0.lowercased().contains("cookie:") })
            XCTAssertEqual(connections, 1)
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
        XCTAssertEqual(try files.read(fileName), "hello")

        let libraryDirectory = try LibraryDatabase.directory()
        XCTAssertTrue(libraryDirectory.resolvingSymlinksInPath().path.hasPrefix(caches + "/"))
        let database = try LibraryDatabase(directory: libraryDirectory, name: "test-\(UUID().uuidString.lowercased())")
        defer { try? database.drop() }
        _ = try database.execute([["CREATE TABLE items (value TEXT)"], ["INSERT INTO items (value) VALUES (?)", ["ok"]]], transaction: true)
        let rows = try database.execute([["SELECT value FROM items"]], transaction: false)
        XCTAssertEqual((rows.first as? [[Any]])?.first?.first as? String, "ok")
    }
}
