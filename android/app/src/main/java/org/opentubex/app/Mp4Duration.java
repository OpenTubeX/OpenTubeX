package org.opentubex.app;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/**
 * Writes the presentation's duration into the header of FFmpeg's streamed
 * fragmented MP4, which leaves it at 0. Renderers otherwise show the length of
 * the fragments they have received as the video's length: FFmpeg-based ones,
 * such as Kodi, read it from the track headers, and GStreamer-based ones from `mehd`.
 */
final class Mp4Duration {
    private Mp4Duration() {}

    /** The end of the `moov` box after `ftyp`, -1 while more bytes are needed, or 0 without that header. */
    static int headerEnd(byte[] bytes, int length) {
        for (int offset = 0; offset + 8 <= length;) {
            long size = uint32(bytes, offset);
            String type = type(bytes, offset);
            if (size < 8 || (!type.equals("ftyp") && !type.equals("moov"))) return 0;
            if (offset + size > length) return -1;
            if (type.equals("moov")) return (int) (offset + size);
            offset += (int) size;
        }
        return -1;
    }

    /** @param header a complete `ftyp` and `moov` */
    static byte[] set(byte[] header, double seconds) {
        ByteBuffer bytes = ByteBuffer.wrap(header.clone());
        int moov = find(bytes, 0, header.length, "moov");
        if (moov < 0 || !(seconds > 0)) return bytes.array();
        int moovEnd = moov + (int) uint32(bytes.array(), moov);
        long movieScale = 0;
        int mvex = -1;
        for (int box = moov + 8; box >= 0 && box + 8 <= moovEnd; box = next(bytes, box, moovEnd)) {
            String type = type(bytes.array(), box);
            if (type.equals("mvhd") && (movieScale = timescale(bytes, box)) > 0) write(bytes, box, seconds, movieScale, 24, 32);
            if (type.equals("mvex")) mvex = box;
            if (!type.equals("trak")) continue;
            int trakEnd = end(bytes, box);
            for (int part = box + 8; part >= 0 && part + 8 <= trakEnd; part = next(bytes, part, trakEnd)) {
                String partType = type(bytes.array(), part);
                if (partType.equals("tkhd") && movieScale > 0) write(bytes, part, seconds, movieScale, 28, 36);
                if (!partType.equals("mdia")) continue;
                int mdhd = find(bytes, part + 8, end(bytes, part), "mdhd");
                if (mdhd >= 0 && timescale(bytes, mdhd) > 0) write(bytes, mdhd, seconds, timescale(bytes, mdhd), 24, 32);
            }
        }
        if (mvex < 0 || movieScale <= 0 || !fits(seconds * movieScale)) return bytes.array();
        int mehd = find(bytes, mvex + 8, end(bytes, mvex), "mehd");
        if (mehd >= 0) {
            write(bytes, mehd, seconds, movieScale, 12, 12);
            return bytes.array();
        }
        ByteBuffer result = ByteBuffer.allocate(header.length + 20);
        result.put(bytes.array(), 0, mvex + 8)
            .putInt(20).put("mehd".getBytes(StandardCharsets.US_ASCII)).putInt(0x01000000)
            .putLong(Math.round(seconds * movieScale))
            .put(bytes.array(), mvex + 8, header.length - mvex - 8);
        for (int box : new int[]{moov, mvex}) result.putInt(box, (int) uint32(header, box) + 20);
        return result.array();
    }

    private static int find(ByteBuffer bytes, int start, int end, String type) {
        for (int box = start; box >= 0 && box + 8 <= end; box = next(bytes, box, end)) {
            if (type(bytes.array(), box).equals(type)) return box;
        }
        return -1;
    }

    /** The next box, or -1 when the current one does not fit in its parent. */
    private static int next(ByteBuffer bytes, int box, int end) {
        long size = uint32(bytes.array(), box);
        return size < 8 || box + size > end ? -1 : (int) (box + size);
    }

    private static int end(ByteBuffer bytes, int box) {
        return box + (int) uint32(bytes.array(), box);
    }

    private static int version(ByteBuffer bytes, int box) {
        return box + 9 <= end(bytes, box) ? bytes.get(box + 8) & 0xff : -1;
    }

    private static long timescale(ByteBuffer bytes, int box) {
        int version = version(bytes, box);
        int offset = box + (version == 1 ? 28 : 20);
        return (version == 0 || version == 1) && offset + 4 <= end(bytes, box) ? uint32(bytes.array(), offset) : 0;
    }

    private static void write(ByteBuffer bytes, int box, double seconds, long scale, int offset, int longOffset) {
        // A duration that does not fit stays unknown.
        if (!fits(seconds * scale)) return;
        long value = Math.round(seconds * scale);
        int version = version(bytes, box);
        if (version == 1 && box + longOffset + 8 <= end(bytes, box)) bytes.putLong(box + longOffset, value);
        // 0xffffffff means an unknown duration.
        else if (version == 0 && value < 0xffffffffL && box + offset + 4 <= end(bytes, box)) bytes.putInt(box + offset, (int) value);
    }

    private static boolean fits(double value) {
        return value >= 0 && value < 0x1p63;
    }

    private static long uint32(byte[] bytes, int offset) {
        return ByteBuffer.wrap(bytes, offset, 4).getInt() & 0xffffffffL;
    }

    private static String type(byte[] bytes, int offset) {
        return new String(bytes, offset + 4, 4, StandardCharsets.US_ASCII);
    }
}
