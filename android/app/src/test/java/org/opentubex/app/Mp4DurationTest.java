package org.opentubex.app;

import static org.junit.Assert.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class Mp4DurationTest {
    private static byte[] box(String type, byte[]... children) {
        int size = 8;
        for (byte[] child : children) size += child.length;
        ByteBuffer bytes = ByteBuffer.allocate(size).putInt(size).put(type.getBytes(StandardCharsets.US_ASCII));
        for (byte[] child : children) bytes.put(child);
        return bytes.array();
    }

    /** A version 0 full box with its timescale at offset 20 and duration at 24, like FFmpeg's mvhd and mdhd. */
    private static byte[] header(int timescale, int size) {
        return ByteBuffer.allocate(size - 8).putInt(0).putInt(0).putInt(0).putInt(timescale).array();
    }

    private static int find(byte[] bytes, String type) {
        return new String(bytes, StandardCharsets.ISO_8859_1).indexOf(type) - 4;
    }

    @Test public void writesTheDurationIntoFfmpegsStreamedHeader() {
        byte[] mvhd = box("mvhd", header(1000, 108));
        byte[] tkhd = box("tkhd", new byte[84]);
        byte[] mdhd = box("mdhd", header(15360, 32));
        byte[] trex = box("trex", new byte[24]);
        byte[] ftyp = box("ftyp", "isom".getBytes(StandardCharsets.US_ASCII));
        byte[] moov = box("moov", mvhd, box("trak", tkhd, box("mdia", mdhd)), box("mvex", trex));
        byte[] input = ByteBuffer.allocate(ftyp.length + moov.length).put(ftyp).put(moov).array();

        assertEquals("More bytes are needed for the whole header", -1, Mp4Duration.headerEnd(input, input.length - 1));
        assertEquals(input.length, Mp4Duration.headerEnd(input, input.length));
        assertEquals("Other output is passed through unchanged", 0, Mp4Duration.headerEnd(box("moof"), 8));

        ByteBuffer output = ByteBuffer.wrap(Mp4Duration.set(input, 600));
        byte[] bytes = output.array();
        // FFmpeg-based renderers, such as Kodi, read the track headers.
        assertEquals(600_000, output.getInt(find(bytes, "mvhd") + 24));
        assertEquals(600_000, output.getInt(find(bytes, "tkhd") + 28));
        assertEquals(600 * 15360, output.getInt(find(bytes, "mdhd") + 24));
        // GStreamer-based renderers read a fragmented movie's length from mehd.
        int mehd = find(bytes, "mehd");
        assertEquals(find(bytes, "mvex") + 8, mehd);
        assertEquals(1, bytes[mehd + 8]);
        assertEquals(600_000, output.getLong(mehd + 12));
        assertEquals(moov.length + 20, output.getInt(find(bytes, "moov")));
        assertEquals(bytes.length, Mp4Duration.headerEnd(bytes, bytes.length));
        assertEquals(24 + 8, output.getInt(find(bytes, "trex")));
    }
}
