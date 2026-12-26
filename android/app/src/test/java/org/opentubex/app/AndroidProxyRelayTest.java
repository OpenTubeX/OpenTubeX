package org.opentubex.app;

import static org.junit.Assert.*;

import org.junit.BeforeClass;
import org.junit.Test;
import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.After;

public class AndroidProxyRelayTest {
    @BeforeClass public static void useJvmClock() { AndroidProxyRelay.clock = System::nanoTime; }
    @After public void restoreTimeout() { AndroidProxyRelay.timeout = 30_000; }

    @Test public void permissionPreflightUsesTheSameSystemProxyRouteWithoutResolvingTheDestination() throws Exception {
        java.net.ProxySelector selector = new java.net.ProxySelector() {
            @Override public java.util.List<Proxy> select(java.net.URI uri) {
                return java.util.List.of(uri.getHost().equals("bypass.invalid") ? Proxy.NO_PROXY :
                    new Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved("192.168.1.2", 8080)));
            }
            @Override public void connectFailed(java.net.URI uri, java.net.SocketAddress address, IOException error) {}
        };
        try (AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), selector,
            host -> { throw new AssertionError("Preflight must not resolve the destination: " + host); })) {
            assertEquals("192.168.1.2", relay.connectionHost(new java.net.URI("https://public.invalid")));
            assertEquals("bypass.invalid", relay.connectionHost(new java.net.URI("https://bypass.invalid")));
            relay.configure(new ProxyConfiguration(true, "socks5", "127.0.0.1", "9050", "", ""));
            assertEquals("127.0.0.1", relay.connectionHost(new java.net.URI("https://public.invalid")));
        }
    }

    private static ProxyConfiguration policy(String protocol, int port, String user, String password) {
        return new ProxyConfiguration(true, protocol, "127.0.0.1", Integer.toString(port), user, password);
    }

    private static ServerSocket server() throws Exception {
        ServerSocket socket = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
        socket.setSoTimeout(3000);
        return socket;
    }

    private static final AndroidProxyRelay.AddressResolver LOOPBACK = host -> new InetAddress[] { InetAddress.getByName("127.0.0.1") };

    private static Socket connect(AndroidProxyRelay relay, String target) throws Exception {
        Socket client = new Socket("127.0.0.1", relay.port());
        client.setSoTimeout(3000);
        client.getOutputStream().write(("CONNECT " + target + " HTTP/1.1\r\nHost: " + target +
            "\r\nProxy-Authorization: " + relay.authorizationHeader() + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        return client;
    }

    @Test public void expiredDnsBudgetDoesNotStartAnotherConnection() throws Exception {
        AndroidProxyRelay.timeout = 1000;
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "socks5", "", "0", "", ""), null,
                 host -> {
                     try { Thread.sleep(1100); } catch (InterruptedException error) { throw new IOException(error); }
                     return new InetAddress[] { InetAddress.getByName("127.0.0.1") };
                 });
             Socket client = connect(relay, "destination.test:" + destination.getLocalPort())) {
            client.setSoTimeout(5000);
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 502"));
            destination.setSoTimeout(100);
            assertThrows(SocketTimeoutException.class, destination::accept);
        }
    }

    @Test public void triesNextResolvedAddressWhenFirstAddressCannotConnect() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "socks5", "", "0", "", ""), null,
                 host -> new InetAddress[] { InetAddress.getByName("127.0.0.2"), InetAddress.getByName("127.0.0.1") });
             Socket client = connect(relay, "destination.test:" + destination.getLocalPort())) {
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
            try (Socket remote = destination.accept()) {
                remote.getOutputStream().write(42);
                assertEquals(42, client.getInputStream().read());
            }
        }
    }

    @Test public void unsupportedTlsHalfClosePreservesResponseAfterRequestEof() throws Exception {
        ByteArrayOutputStream sent = new ByteArrayOutputStream();
        Socket client = new Socket() {
            @Override public InputStream getInputStream() {
                return new ByteArrayInputStream("payload".getBytes(StandardCharsets.US_ASCII));
            }
        };
        // Android's older Conscrypt SSLSocket implementations reject half-close.
        Socket remote = new Socket() {
            @Override public OutputStream getOutputStream() { return sent; }
            @Override public InputStream getInputStream() {
                return new ByteArrayInputStream("response".getBytes(StandardCharsets.US_ASCII));
            }
            @Override public void shutdownOutput() { throw new UnsupportedOperationException(); }
        };
        AndroidProxyRelay.copyRequest(client, remote, new AtomicLong());
        assertEquals("payload", sent.toString(StandardCharsets.US_ASCII));
        assertFalse(remote.isClosed());
        assertEquals("response", new String(remote.getInputStream().readAllBytes(), StandardCharsets.US_ASCII));
    }

    @Test public void requestIoFailureStillClosesUpstream() throws Exception {
        Socket client = new Socket() {
            @Override public InputStream getInputStream() throws IOException { throw new IOException("disconnected"); }
        };
        Socket remote = new Socket();
        AndroidProxyRelay.copyRequest(client, remote, new AtomicLong());
        assertTrue(remote.isClosed());
    }

    @Test public void plainSocketHalfCloseSignalsRequestEofAndKeepsResponseReadable() throws Exception {
        try (ServerSocket destination = server(); Socket remote = new Socket("127.0.0.1", destination.getLocalPort());
             Socket origin = destination.accept()) {
            Socket client = new Socket() {
                @Override public InputStream getInputStream() { return new ByteArrayInputStream(new byte[] {42}); }
            };
            AndroidProxyRelay.copyRequest(client, remote, new AtomicLong());
            origin.setSoTimeout(3000);
            assertEquals(42, origin.getInputStream().read());
            assertEquals(-1, origin.getInputStream().read());
            origin.getOutputStream().write(43);
            remote.setSoTimeout(3000);
            assertEquals(43, remote.getInputStream().read());
        }
    }

    @Test public void silentUpstreamIsReleasedOnceTheRequestEnded() throws Exception {
        try (ServerSocket destination = server(); Socket remote = new Socket("127.0.0.1", destination.getLocalPort());
             Socket origin = destination.accept()) {
            // The origin neither answers nor closes, like a peer whose network path died.
            remote.setSoTimeout(100);
            ByteArrayOutputStream received = new ByteArrayOutputStream();
            Socket client = new Socket() {
                @Override public OutputStream getOutputStream() { return received; }
            };
            CompletableFuture<Void> pump = CompletableFuture.runAsync(() -> {
                try { AndroidProxyRelay.copyResponse(remote, client, () -> true, new AtomicLong()); }
                catch (IOException error) { throw new RuntimeException(error); }
            });
            pump.get(5, TimeUnit.SECONDS);
            assertEquals(0, received.size());
        }
    }

    @Test public void idleUpstreamStaysOpenWhileTheClientIsConnected() throws Exception {
        try (ServerSocket destination = server(); Socket remote = new Socket("127.0.0.1", destination.getLocalPort());
             Socket origin = destination.accept()) {
            remote.setSoTimeout(100);
            ByteArrayOutputStream received = new ByteArrayOutputStream();
            Socket client = new Socket() {
                @Override public OutputStream getOutputStream() { return received; }
            };
            CompletableFuture<Void> pump = CompletableFuture.runAsync(() -> {
                try { AndroidProxyRelay.copyResponse(remote, client, () -> false, new AtomicLong()); }
                catch (IOException error) { throw new RuntimeException(error); }
            });
            // Several read timeouts pass before the response arrives.
            Thread.sleep(500);
            assertFalse(pump.isDone());
            origin.getOutputStream().write(42);
            origin.close();
            pump.get(5, TimeUnit.SECONDS);
            assertArrayEquals(new byte[] {42}, received.toByteArray());
        }
    }

    @Test public void responseGetsAWholeTimeoutAfterTheRequestEnded() throws Exception {
        try (ServerSocket destination = server(); Socket remote = new Socket("127.0.0.1", destination.getLocalPort());
             Socket origin = destination.accept()) {
            remote.setSoTimeout(400);
            ByteArrayOutputStream received = new ByteArrayOutputStream();
            Socket client = new Socket() {
                @Override public OutputStream getOutputStream() { return received; }
            };
            // The request ends while the first read is waiting; the response follows soon after.
            long requestEnd = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(300);
            CompletableFuture<Void> pump = CompletableFuture.runAsync(() -> {
                try { AndroidProxyRelay.copyResponse(remote, client, () -> System.nanoTime() >= requestEnd, new AtomicLong()); }
                catch (IOException error) { throw new RuntimeException(error); }
            });
            Thread.sleep(500);
            origin.getOutputStream().write(42);
            origin.close();
            pump.get(5, TimeUnit.SECONDS);
            assertArrayEquals(new byte[] {42}, received.toByteArray());
        }
    }

    @Test public void httpProxyReceivesRemoteHostnameAndCredentialsOnlyInHandshake() throws Exception {
        try (ServerSocket proxy = server(); AndroidProxyRelay relay = new AndroidProxyRelay(
            policy("http", proxy.getLocalPort(), "alice", "secret"), null)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = proxy.accept()) {
                    String headers = AndroidProxyRelay.readHeaders(socket.getInputStream());
                    assertTrue(headers.startsWith("CONNECT never-resolve.invalid:443 HTTP/1.1"));
                    assertTrue(headers.contains("Proxy-Authorization: Basic YWxpY2U6c2VjcmV0\r\n"));
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                    assertEquals(42, socket.getInputStream().read());
                    socket.getOutputStream().write(43);
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            try (Socket client = connect(relay, "never-resolve.invalid:443")) {
                assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
                client.getOutputStream().write(42);
                assertEquals(43, client.getInputStream().read());
            }
            upstream.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void socks5ResolvesRemotelyAndAuthenticates() throws Exception {
        try (ServerSocket proxy = server(); AndroidProxyRelay relay = new AndroidProxyRelay(
            policy("socks5", proxy.getLocalPort(), "alice", "secret"), null)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = proxy.accept()) {
                    InputStream input = socket.getInputStream();
                    OutputStream output = socket.getOutputStream();
                    assertArrayEquals(new byte[] {5, 1, 2}, input.readNBytes(3));
                    output.write(new byte[] {5, 2});
                    assertEquals(1, input.read());
                    assertEquals("alice", new String(input.readNBytes(input.read()), StandardCharsets.UTF_8));
                    assertEquals("secret", new String(input.readNBytes(input.read()), StandardCharsets.UTF_8));
                    output.write(new byte[] {1, 0});
                    assertArrayEquals(new byte[] {5, 1, 0, 3}, input.readNBytes(4));
                    assertEquals("never-resolve.invalid", new String(input.readNBytes(input.read()), StandardCharsets.US_ASCII));
                    assertArrayEquals(new byte[] {1, (byte) 187}, input.readNBytes(2));
                    output.write(new byte[] {5, 0, 0, 1, 0, 0, 0, 0, 0, 0});
                    output.write(42);
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            try (Socket client = connect(relay, "never-resolve.invalid:443")) {
                assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
                assertEquals(42, client.getInputStream().read());
            }
            upstream.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void socks4UsesRemoteDnsExtension() throws Exception {
        try (ServerSocket proxy = server(); AndroidProxyRelay relay = new AndroidProxyRelay(
            policy("socks4", proxy.getLocalPort(), "", ""), null)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = proxy.accept()) {
                    assertArrayEquals(new byte[] {4, 1, 1, (byte) 187, 0, 0, 0, 1, 0}, socket.getInputStream().readNBytes(9));
                    assertEquals("never-resolve.invalid\0", new String(socket.getInputStream().readNBytes(22), StandardCharsets.US_ASCII));
                    socket.getOutputStream().write(new byte[] {0, 90, 0, 0, 0, 0, 0, 0});
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            try (Socket client = connect(relay, "never-resolve.invalid:443")) {
                assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
            }
            upstream.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void unreachableProxyAndInvalidSettingsNeverConnectDirectly() throws Exception {
        try (ServerSocket destination = server(); ServerSocket proxy = server()) {
            int closedPort = proxy.getLocalPort();
            proxy.close();
            for (String protocol : new String[] {"http", "https", "socks4", "socks5", "invalid"}) {
                try (AndroidProxyRelay relay = new AndroidProxyRelay(policy(protocol, closedPort, "", ""), null);
                     Socket client = connect(relay, "destination.test:" + destination.getLocalPort())) {
                    assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 502"));
                }
            }
            destination.setSoTimeout(150);
            assertThrows(SocketTimeoutException.class, destination::accept);
        }
    }

    @Test public void rejectedAuthenticationDoesNotFallBack() throws Exception {
        try (ServerSocket proxy = server(); ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(policy("http", proxy.getLocalPort(), "alice", "wrong"), null)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = proxy.accept()) {
                    AndroidProxyRelay.readHeaders(socket.getInputStream());
                    socket.getOutputStream().write("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            try (Socket client = connect(relay, "destination.test:" + destination.getLocalPort())) {
                assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 502"));
            }
            upstream.get(5, TimeUnit.SECONDS);
            destination.setSoTimeout(150);
            assertThrows(SocketTimeoutException.class, destination::accept);
        }
    }

    @Test public void changingProxyClosesExistingDirectTunnel() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK);
             Socket client = connect(relay, "destination.test:" + destination.getLocalPort());
             Socket remote = destination.accept()) {
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
            relay.configure(policy("invalid", 1, "", ""));
            assertEquals(-1, client.getInputStream().read());
            remote.setSoTimeout(3000);
            assertEquals(-1, remote.getInputStream().read());
        }
    }

    @Test public void returningToTheAppClosesOnlyTunnelsIdleSinceItWasHidden() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK);
             Socket idle = connect(relay, "destination.test:" + destination.getLocalPort());
             Socket idleRemote = destination.accept();
             Socket active = connect(relay, "destination.test:" + destination.getLocalPort());
             Socket activeRemote = destination.accept()) {
            assertTrue(AndroidProxyRelay.readHeaders(idle.getInputStream()).startsWith("HTTP/1.1 200"));
            assertTrue(AndroidProxyRelay.readHeaders(active.getInputStream()).startsWith("HTTP/1.1 200"));
            long hidden = System.nanoTime();
            activeRemote.getOutputStream().write(1);
            assertEquals(1, active.getInputStream().read());
            relay.closeTunnelsIdleSince(hidden);
            idle.setSoTimeout(3000);
            assertEquals(-1, idle.getInputStream().read());
            idleRemote.setSoTimeout(3000);
            assertEquals(-1, idleRemote.getInputStream().read());
            activeRemote.getOutputStream().write(2);
            assertEquals(2, active.getInputStream().read());
            active.getOutputStream().write(3);
            activeRemote.setSoTimeout(3000);
            assertEquals(3, activeRemote.getInputStream().read());
        }
    }

    @Test public void activeDownloadOutlivesTheTimeoutWithoutClientWrites() throws Exception {
        AndroidProxyRelay.timeout = 1000;
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK);
             Socket client = connect(relay, "destination.test:" + destination.getLocalPort());
             Socket remote = destination.accept()) {
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
            CompletableFuture<Void> download = CompletableFuture.runAsync(() -> {
                try {
                    for (int i = 0; i < 33; i++) {
                        remote.getOutputStream().write(i);
                        if (i < 32) Thread.sleep(50);
                    }
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            for (int i = 0; i < 33; i++) {
                assertEquals("Download was interrupted at byte " + i, i, client.getInputStream().read());
            }
            download.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void reapplyingUnchangedSettingsKeepsBackgroundTunnelOpen() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "http", "localhost", "8080", "", ""), null, LOOPBACK);
             Socket client = connect(relay, "destination.test:" + destination.getLocalPort());
             Socket remote = destination.accept()) {
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
            relay.configure(new ProxyConfiguration(false, "http", "localhost", "8080", "", ""));
            remote.getOutputStream().write(42);
            assertEquals(42, client.getInputStream().read());
        }
    }

    @Test public void plainHttpStreamsRequestAndResponseWithoutLeakingProxyAuthorization() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = destination.accept()) {
                    String headers = AndroidProxyRelay.readHeaders(socket.getInputStream());
                    assertTrue(headers.startsWith("POST /test?q=1 HTTP/1.1"));
                    assertFalse(headers.toLowerCase().contains("proxy-authorization"));
                    assertEquals("payload", new String(socket.getInputStream().readNBytes(7), StandardCharsets.US_ASCII));
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes(StandardCharsets.US_ASCII));
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            HttpURLConnection connection = (HttpURLConnection) new URL("http://destination.test:" + destination.getLocalPort() + "/test?q=1")
                .openConnection(new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", relay.port())));
            connection.setReadTimeout(3000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Proxy-Authorization", relay.authorizationHeader());
            connection.getOutputStream().write("payload".getBytes(StandardCharsets.US_ASCII));
            assertEquals("ok", new String(connection.getInputStream().readAllBytes(), StandardCharsets.US_ASCII));
            connection.disconnect();
            upstream.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void plainHttpUsesAbsoluteFormAndProxyAuthenticationWithoutConnect() throws Exception {
        try (ServerSocket proxy = server(); AndroidProxyRelay relay = new AndroidProxyRelay(
            policy("http", proxy.getLocalPort(), "alice", "secret"), null)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = proxy.accept()) {
                    String headers = AndroidProxyRelay.readHeaders(socket.getInputStream());
                    assertTrue(headers, headers.startsWith("GET http://never-resolve.invalid/test?q=1 HTTP/1.1"));
                    assertTrue(headers.contains("Proxy-Authorization: Basic YWxpY2U6c2VjcmV0\r\n"));
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes(StandardCharsets.US_ASCII));
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            HttpURLConnection connection = (HttpURLConnection) new URL("http://never-resolve.invalid/test?q=1")
                .openConnection(new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", relay.port())));
            connection.setReadTimeout(3000);
            connection.setRequestProperty("Proxy-Authorization", relay.authorizationHeader());
            assertEquals("ok", new String(connection.getInputStream().readAllBytes(), StandardCharsets.US_ASCII));
            connection.disconnect();
            upstream.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void httpsProxyRequiresTlsBeforeSendingCredentials() throws Exception {
        try (ServerSocket proxy = server(); AndroidProxyRelay relay = new AndroidProxyRelay(
            policy("https", proxy.getLocalPort(), "alice", "secret"), null)) {
            CompletableFuture<Void> upstream = CompletableFuture.runAsync(() -> {
                try (Socket socket = proxy.accept()) {
                    // TLS handshake record, never a plaintext CONNECT with credentials.
                    assertEquals(22, socket.getInputStream().read());
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            try (Socket client = connect(relay, "never-resolve.invalid:443")) {
                assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 502"));
            }
            upstream.get(5, TimeUnit.SECONDS);
        }
    }

    @Test public void unauthenticatedClientsCannotUseTheRelay() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK);
             Socket client = new Socket("127.0.0.1", relay.port())) {
            client.setSoTimeout(3000);
            String target = "destination.test:" + destination.getLocalPort();
            OutputStream output = client.getOutputStream();
            output.write(("CONNECT " + target + " HTTP/1.1\r\nProxy-Authorization: Basic b3BlbnR1YmV4Ondyb25n\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            String challenge = AndroidProxyRelay.readHeaders(client.getInputStream());
            assertTrue(challenge, challenge.startsWith("HTTP/1.1 407"));
            assertTrue(challenge, challenge.contains("Proxy-Authenticate: Basic realm=\"OpenTubeX\"\r\n"));
            destination.setSoTimeout(150);
            assertThrows(SocketTimeoutException.class, destination::accept);
            // Clients answer the challenge on the same connection.
            output.write(("CONNECT " + target + " HTTP/1.1\r\nProxy-Authorization: " + relay.authorizationHeader() + "\r\n\r\n")
                .getBytes(StandardCharsets.US_ASCII));
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
        }
    }

    @Test public void challengedRequestBodiesKeepTheConnectionForTheAuthenticatedRetry() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK);
             Socket client = new Socket("127.0.0.1", relay.port())) {
            client.setSoTimeout(3000);
            CompletableFuture<String> upstream = CompletableFuture.supplyAsync(() -> {
                try (Socket socket = destination.accept()) {
                    String headers = AndroidProxyRelay.readHeaders(socket.getInputStream());
                    String body = new String(socket.getInputStream().readNBytes(7), StandardCharsets.US_ASCII);
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes(StandardCharsets.US_ASCII));
                    return headers.split("\r\n", 2)[0] + " " + body;
                } catch (Exception error) { throw new RuntimeException(error); }
            });
            String request = "POST http://destination.test:" + destination.getLocalPort() + "/sync HTTP/1.1\r\nContent-Length: 7\r\n";
            OutputStream output = client.getOutputStream();
            output.write((request + "\r\npayload").getBytes(StandardCharsets.US_ASCII));
            // Android 8's URLConnection loses the proxy route when the challenge closes the
            // connection, so the relay must discard the body and keep the connection open.
            String challenge = AndroidProxyRelay.readHeaders(client.getInputStream());
            assertTrue(challenge, challenge.startsWith("HTTP/1.1 407"));
            assertFalse(challenge, challenge.contains("Connection: close"));
            output.write((request + "Proxy-Authorization: " + relay.authorizationHeader() + "\r\n\r\npayload")
                .getBytes(StandardCharsets.US_ASCII));
            assertTrue(AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 200"));
            assertEquals("POST /sync HTTP/1.1 payload", upstream.get(5, TimeUnit.SECONDS));
        }
    }

    @Test public void challengedBodiesWithoutOneKnownLengthCloseTheConnection() throws Exception {
        for (String body : new String[] {
            "Transfer-Encoding: chunked\r\n\r\n7\r\npayload\r\n0\r\n\r\n",
            "Content-Length: 7\r\nContent-Length: 0\r\n\r\npayload",
            "Content-Length: 7\r\nExpect: 100-continue\r\n\r\n",
        }) {
            try (AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK);
                 Socket client = new Socket("127.0.0.1", relay.port())) {
                client.setSoTimeout(3000);
                client.getOutputStream().write(("POST http://destination.test/sync HTTP/1.1\r\n" + body).getBytes(StandardCharsets.US_ASCII));
                String challenge = AndroidProxyRelay.readHeaders(client.getInputStream());
                assertTrue(body + challenge, challenge.startsWith("HTTP/1.1 407"));
                assertTrue(body + challenge, challenge.contains("Connection: close\r\n"));
                assertEquals(body, -1, client.getInputStream().read());
            }
        }
    }

    @Test public void loopbackDestinationsAreNeverProxied() throws Exception {
        try (ServerSocket destination = server();
             AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK)) {
            for (String host : new String[] {"127.0.0.1", "[::1]", "localhost", "app.localhost.", "0.0.0.0", "[::ffff:127.0.0.1]"}) {
                try (Socket client = connect(relay, host + ":" + destination.getLocalPort())) {
                    assertTrue(host, AndroidProxyRelay.readHeaders(client.getInputStream()).startsWith("HTTP/1.1 502"));
                }
            }
            destination.setSoTimeout(150);
            assertThrows(SocketTimeoutException.class, destination::accept);
            assertFalse(AndroidProxyRelay.isLoopbackName("example.com"));
            assertFalse(AndroidProxyRelay.isLoopbackName("cafe"));
        }
    }

    @Test public void httpsOriginsCannotObtainTheSecretWithTheirOwnChallenge() throws Exception {
        try (AndroidProxyRelay relay = new AndroidProxyRelay(new ProxyConfiguration(false, "", "", "", "", ""), null, LOOPBACK)) {
            okhttp3.Authenticator authenticator = relay.okHttpAuthenticator();
            okhttp3.Request tunnel = new okhttp3.Request.Builder().url("https://origin.test/").method("CONNECT", null).build();
            okhttp3.Request origin = new okhttp3.Request.Builder().url("https://origin.test/artwork").build();
            okhttp3.Request plain = new okhttp3.Request.Builder().url("http://origin.test/artwork").build();
            assertEquals(relay.authorizationHeader(), authenticator.authenticate(null, challenge(tunnel)).header("Proxy-Authorization"));
            assertEquals(relay.authorizationHeader(), authenticator.authenticate(null, challenge(plain)).header("Proxy-Authorization"));
            assertNull(authenticator.authenticate(null, challenge(origin)));
        }
        StackTraceElement tunnel = new StackTraceElement("com.android.okhttp.internal.io.RealConnection", "createTunnel", null, 1);
        StackTraceElement request = new StackTraceElement("com.android.okhttp.internal.http.HttpEngine", "followUpRequest", null, 1);
        assertTrue(AndroidProxyRelay.isUrlConnectionTunnelChallenge(new StackTraceElement[] {tunnel}));
        assertFalse(AndroidProxyRelay.isUrlConnectionTunnelChallenge(new StackTraceElement[] {request}));
    }

    private static okhttp3.Response challenge(okhttp3.Request request) {
        return new okhttp3.Response.Builder().request(request).protocol(okhttp3.Protocol.HTTP_1_1).code(407).message("Proxy Authentication Required").build();
    }
}
