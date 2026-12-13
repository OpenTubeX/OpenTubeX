package org.opentubex.app;

import java.io.IOException;

import okhttp3.Call;
import okhttp3.EventListener;

/**
 * Makes {@link Call#cancel()}, and the call timeouts that use it, stop a call
 * whose TCP connection has just opened. OkHttp stops tracking a connection
 * attempt between its TCP connect and its TLS handshake, so a cancel in that
 * gap closes nothing, and the handshake and request go on until they finish or
 * time out. This fails the handshake of a call canceled by then; a cancel that
 * comes later closes the socket. Plain HTTP calls check for a cancel before
 * they send their request.
 */
final class OkHttpCancellation extends EventListener {
    static final EventListener LISTENER = new OkHttpCancellation();

    private OkHttpCancellation() {}

    @Override
    public void secureConnectStart(Call call) {
        // OkHttp fails the attempt with an IOException and closes its socket
        if (call.isCanceled()) throw OkHttpCancellation.<RuntimeException>rethrow(new IOException("Canceled"));
    }

    /** Throws a checked exception through a listener method that declares none. */
    @SuppressWarnings("unchecked")
    private static <T extends Throwable> T rethrow(Throwable error) throws T {
        throw (T) error;
    }
}
