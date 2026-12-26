package org.opentubex.app;

import static org.junit.Assert.assertEquals;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Request;
import org.junit.Test;

public class OkHttpCancellationTest {
    /**
     * Cancels HTTPS calls as soon as their TCP connection opens. Without the
     * listener, about one in five lands in OkHttp's gap before the TLS handshake
     * and waits for a handshake the server never answers.
     */
    @Test public void callsCanceledRightAfterConnectingStop() throws Exception {
        int attempts = 200;
        int waiting = 0;
        try (ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            String url = "https://127.0.0.1:" + server.getLocalPort() + "/videoplayback";
            for (int attempt = 0; attempt < attempts; attempt++) {
                Call call = GoogleVideoHttp.sabrClient().newCall(new Request.Builder().url(url).build());
                CountDownLatch finished = new CountDownLatch(1);
                Thread caller = new Thread(() -> {
                    try {
                        call.execute().close();
                    } catch (Exception expected) {
                        // Canceled
                    }
                    finished.countDown();
                });
                caller.start();
                try (Socket accepted = server.accept()) {
                    call.cancel();
                    if (!finished.await(2, TimeUnit.SECONDS)) waiting++;
                }
                // Closing the server's side ends a call that kept waiting
                caller.join();
            }
        }
        assertEquals("Canceled calls that kept waiting for their TLS handshake", 0, waiting);
    }
}
