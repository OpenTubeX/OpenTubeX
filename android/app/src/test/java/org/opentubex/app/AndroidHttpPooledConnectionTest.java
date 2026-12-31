package org.opentubex.app;

import static org.junit.Assert.assertEquals;

import com.getcapacitor.JSObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class AndroidHttpPooledConnectionTest {
    /** The sync server ends idle connections after five seconds, sooner than OkHttp checks them. */
    @Test public void aPostUsesAnotherConnectionWhenTheServerEndedTheIdleOne() throws Exception {
        List<String> requests = new CopyOnWriteArrayList<>();
        CountDownLatch ended = new CountDownLatch(1);
        try (ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            Thread acceptor = new Thread(() -> {
                try {
                    while (true) {
                        try (Socket socket = server.accept()) {
                            var reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                            requests.add(reader.readLine());
                            while (!reader.readLine().isEmpty()) { /* Headers */ }
                            socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes(StandardCharsets.US_ASCII));
                        }
                        ended.countDown();
                    }
                } catch (IOException closed) { /* The test finished */ }
            });
            acceptor.start();
            String url = "http://127.0.0.1:" + server.getLocalPort() + "/events";
            assertEquals("ok", request("GET", url));
            ended.await(5, TimeUnit.SECONDS);
            assertEquals("ok", request("POST", url));
        }
        assertEquals(List.of("GET /events HTTP/1.1", "POST /events HTTP/1.1"), requests);
    }

    private static String request(String method, String url) throws Exception {
        JSObject data = new JSObject();
        data.put("url", url);
        data.put("method", method);
        return AndroidHttpPlugin.executeRequest(new AndroidHttpPlugin.RequestOptions(data)).getString("data");
    }
}
