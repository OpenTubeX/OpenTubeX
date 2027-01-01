package org.opentubex.app;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class AndroidHttpUtils {
    private AndroidHttpUtils() {}

    static Map<String, String> flattenHeaders(Map<String, List<String>> source) {
        Map<String, String> headers = new HashMap<>();
        for (Map.Entry<String, List<String>> header : source.entrySet()) {
            if (header.getKey() != null && header.getValue() != null) {
                headers.put(header.getKey(), String.join(", ", header.getValue()));
            }
        }
        return headers;
    }

    static String mimeType(String contentType, String fallback) {
        return contentType == null ? fallback : contentType.split(";", 2)[0];
    }

    static InputStream alreadyRangedStream(InputStream stream, long start, long end) {
        if (start < 0 || end < start || end == Long.MAX_VALUE) return stream;
        // WebView treats intercepted streams as whole resources: it checks
        // available() for range bounds and calls skip(start) before reading.
        // The upstream 206 body is already sliced, so account for that prefix
        // without downloading or discarding the same bytes again. It fails
        // when one call skips more than an int can hold.
        return new FilterInputStream(stream) {
            private long prefix = start;
            private long remaining = end - start + 1;

            @Override public int available() {
                long size = prefix + remaining;
                return size > Integer.MAX_VALUE ? 0 : (int) size;
            }

            @Override public long skip(long count) throws IOException {
                if (count <= 0) return 0;
                count = Math.min(count, Integer.MAX_VALUE);
                long virtual = Math.min(count, prefix);
                prefix -= virtual;
                long actual = count == virtual ? 0 : in.skip(count - virtual);
                remaining = Math.max(0, remaining - actual);
                return virtual + actual;
            }

            @Override public int read() throws IOException {
                int value = in.read();
                if (value >= 0) remaining = Math.max(0, remaining - 1);
                return value;
            }

            @Override public int read(byte[] bytes, int offset, int length) throws IOException {
                int count = in.read(bytes, offset, length);
                if (count > 0) remaining = Math.max(0, remaining - count);
                return count;
            }
        };
    }

    /**
     * The start of a file up to {@code end}. WebView skips to the start of a range
     * itself, in steps like alreadyRangedStream, but reads on until the stream ends.
     * It checks ranges against available() unless that is 0, which can't hold the
     * size of files over 2 GB.
     */
    static InputStream fileStreamUntil(InputStream stream, long end) {
        return new FilterInputStream(stream) {
            private long left = end;

            @Override public int available() { return left > Integer.MAX_VALUE ? 0 : (int) left; }

            @Override public int read() throws IOException {
                int value = left > 0 ? in.read() : -1;
                if (value >= 0) left--;
                return value;
            }

            @Override public int read(byte[] buffer, int offset, int length) throws IOException {
                if (left <= 0 && length > 0) return -1;
                int count = in.read(buffer, offset, (int) Math.min(length, left));
                if (count > 0) left -= count;
                return count;
            }

            @Override public long skip(long count) throws IOException {
                long skipped = in.skip(Math.min(Math.min(count, left), Integer.MAX_VALUE));
                left -= skipped;
                return skipped;
            }
        };
    }

    /** Runs {@code hook} once the stream is closed. */
    static InputStream onClose(InputStream stream, Runnable hook) {
        return new FilterInputStream(stream) {
            @Override public void close() throws IOException {
                try { super.close(); } finally { hook.run(); }
            }
        };
    }
}
