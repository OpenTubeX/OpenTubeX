package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.Test;

public class AndroidHttpPluginTest {
    private static final int TIMEOUT_MS = 15_000;

    @Test
    public void abortBeforeTheConnectionIsAttachedFailsTheRequest() throws Exception {
        List<Socket> accepted = new CopyOnWriteArrayList<>();
        try (ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            Thread acceptor = new Thread(() -> {
                try {
                    while (true) {
                        Socket socket = server.accept();
                        accepted.add(socket);
                        OutputStream output = socket.getOutputStream();
                        output.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"
                            .getBytes(StandardCharsets.US_ASCII));
                        output.flush();
                    }
                } catch (IOException closed) {
                    // The test finished
                }
            });
            acceptor.start();

            JSObject data = new JSObject();
            data.put("url", "http://127.0.0.1:" + server.getLocalPort() + "/youtubei/v1/browse");
            data.put("method", "GET");
            data.put("headers", new JSObject().put("User-Agent", "test"));
            AndroidHttpPlugin.RequestOptions options = new AndroidHttpPlugin.RequestOptions(data);
            // The abort arrives after the worker checked for one, before the
            // request attaches the call it then executes.
            options.abort();

            try {
                AndroidHttpPlugin.executeRequest(options);
                fail("Aborted request completed");
            } catch (CancellationException expected) {
                // Rejected before connecting
            }
            assertEquals("Aborted request connected", 0, accepted.size());
        } finally {
            for (Socket socket : accepted) socket.close();
        }
    }

    @Test
    public void aPostIsNotSentAgainWhenTheServerAsksForAnImmediateRetry() throws Exception {
        List<Socket> accepted = new CopyOnWriteArrayList<>();
        java.util.concurrent.atomic.AtomicInteger posts = new java.util.concurrent.atomic.AtomicInteger();
        try (ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            Thread acceptor = new Thread(() -> {
                try {
                    while (true) {
                        Socket socket = server.accept();
                        accepted.add(socket);
                        java.io.BufferedReader reader = new java.io.BufferedReader(
                            new java.io.InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                        int contentLength = 0;
                        for (String line = reader.readLine(); line != null && !line.isEmpty(); line = reader.readLine()) {
                            if (line.toLowerCase(java.util.Locale.ROOT).startsWith("content-length:")) {
                                contentLength = Integer.parseInt(line.substring(15).trim());
                            }
                        }
                        reader.skip(contentLength);
                        posts.incrementAndGet();
                        OutputStream output = socket.getOutputStream();
                        output.write(("HTTP/1.1 503 Service Unavailable\r\nRetry-After: 0\r\n"
                            + "Content-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                        output.flush();
                    }
                } catch (IOException closed) {
                    // The test finished
                }
            });
            acceptor.start();

            JSObject data = new JSObject();
            data.put("url", "http://127.0.0.1:" + server.getLocalPort() + "/sync");
            data.put("method", "POST");
            data.put("headers", new JSObject().put("User-Agent", "test").put("Content-Type", "application/json"));
            data.put("data", "{}");
            data.put("disableRedirects", true);
            try {
                AndroidHttpPlugin.executeRequest(new AndroidHttpPlugin.RequestOptions(data));
            } catch (IOException refused) {
                // Failing instead of sending it again is fine
            }
            assertEquals("The POST reached the server more than once", 1, posts.get());
        } finally {
            for (Socket socket : accepted) socket.close();
        }
    }

    @Test
    public void abortDuringTheRequestBodyConnectionClosesIt() throws Exception {
        AndroidHttpPlugin plugin = new AndroidHttpPlugin();
        List<Socket> accepted = new CopyOnWriteArrayList<>();
        CountDownLatch handshaking = new CountDownLatch(1);
        try (ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            // Accept the connection and never answer its TLS handshake.
            Thread acceptor = new Thread(() -> {
                try {
                    while (true) {
                        accepted.add(server.accept());
                        handshaking.countDown();
                    }
                } catch (IOException closed) {
                    // The test finished
                }
            });
            acceptor.start();

            JSObject options = new JSObject();
            options.put("requestId", "pending-connect");
            options.put("url", "https://127.0.0.1:" + server.getLocalPort() + "/youtubei/v1/browse");
            options.put("method", "POST");
            options.put("headers", new JSObject().put("User-Agent", "test").put("Content-Type", "application/json"));
            options.put("data", "{}");
            options.put("connectTimeout", TIMEOUT_MS);
            options.put("readTimeout", TIMEOUT_MS);
            CountDownLatch finished = new CountDownLatch(1);
            AtomicReference<String> outcome = new AtomicReference<>();
            plugin.request(new PluginCall(null, "AndroidHttp", "1", "request", options) {
                @Override
                public void resolve(JSObject data) {
                    outcome.set("resolved");
                    finished.countDown();
                }

                @Override
                public void reject(String msg, String code, Exception ex) {
                    outcome.set("rejected");
                    finished.countDown();
                }
            });

            assertTrue("Request never connected", handshaking.await(5, TimeUnit.SECONDS));
            abort(plugin);

            assertTrue("Aborted request kept waiting for its handshake", finished.await(5, TimeUnit.SECONDS));
            assertEquals("rejected", outcome.get());
        } finally {
            for (Socket socket : accepted) socket.close();
            abort(plugin);
        }
    }

    private static void abort(AndroidHttpPlugin plugin) {
        plugin.abort(new PluginCall(null, "AndroidHttp", "2", "abort", new JSObject().put("requestId", "pending-connect")) {
            @Override
            public void resolve() {}
        });
    }
}
