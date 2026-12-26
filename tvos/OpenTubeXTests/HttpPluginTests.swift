import Network
import XCTest
@testable import OpenTubeX

final class HttpPluginTests: XCTestCase {
    func testReusesConnectionsWithoutKeepingCookies() async throws {
        let queue = DispatchQueue(label: "http-plugin-test")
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

        let plugin = HttpPlugin()
        func status(_ path: String, disableRedirects: Bool) async throws -> Int? {
            let options: [String: Any] = ["requestId": UUID().uuidString, "url": base + path, "disableRedirects": disableRedirects]
            return (try await plugin.call("request", options) as? [String: Any])?["status"] as? Int
        }
        for _ in 0..<3 {
            let redirect = try await status("/redirect", disableRedirects: true)
            XCTAssertEqual(redirect, 302)
            let followed = try await status("/redirect", disableRedirects: false)
            XCTAssertEqual(followed, 200)
        }

        queue.sync {
            XCTAssertEqual(requests.count, 9)
            XCTAssertFalse(requests.contains { $0.lowercased().contains("cookie:") }, "A cookie would let YouTube recognize a returning visitor")
            XCTAssertEqual(connections, 2, "Requests that follow redirects and those that don't each keep one connection")
        }
    }
}
