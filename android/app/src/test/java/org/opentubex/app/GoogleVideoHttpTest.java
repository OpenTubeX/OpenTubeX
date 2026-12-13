package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import okhttp3.Response;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.junit.Test;

public class GoogleVideoHttpTest {
    @Test public void segmentsReuseOneConnection() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.start();
            for (int index = 0; index < 3; index++) server.enqueue(new MockResponse().setBody("segment" + index));
            Map<String, String> headers = new LinkedHashMap<>();
            headers.put("Range", "bytes=0-99");
            // WebView can report a header that HTTP cannot carry
            headers.put("X-Bad\nName", "value");
            for (int index = 0; index < 3; index++) {
                String url = server.url("/videoplayback?range=" + index).toString();
                try (Response response = GoogleVideoHttp.mediaClient().newCall(GoogleVideoHttp.request(url, "GET", headers, null)).execute()) {
                    assertEquals("segment" + index, response.body().string());
                }
            }
            for (int index = 0; index < 3; index++) {
                RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
                // Every segment after the first reuses the first one's connection
                assertEquals(index, request.getSequenceNumber());
                assertEquals("bytes=0-99", request.getHeader("Range"));
                assertNull(request.getHeader("X-Bad\nName"));
            }
        }
    }

    @Test public void sabrRequestsPostTheirBody() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.start();
            server.enqueue(new MockResponse().setBody("ump"));
            byte[] body = { 0x78, 0x00, 0x01 };
            try (Response response = GoogleVideoHttp.sabrClient().newCall(GoogleVideoHttp.request(
                server.url("/videoplayback").toString(), "POST", Map.of("Content-Type", "application/x-protobuf"), body)).execute()) {
                assertEquals("ump", response.body().string());
            }
            RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
            assertEquals("POST", request.getMethod());
            assertEquals(3, request.getBodySize());
            assertEquals("application/x-protobuf", request.getHeader("Content-Type"));
        }
    }

    @Test public void mediaFollowsRedirectsToAnotherServerButSabrDoesNot() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.start();
            String target = server.url("/videoplayback?server=2").toString();
            server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location", target));
            server.enqueue(new MockResponse().setBody("segment"));
            server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location", target));
            String url = server.url("/videoplayback").toString();
            try (Response response = GoogleVideoHttp.mediaClient().newCall(GoogleVideoHttp.request(url, "GET", Map.of(), null)).execute()) {
                assertEquals("segment", response.body().string());
            }
            try (Response response = GoogleVideoHttp.sabrClient().newCall(GoogleVideoHttp.request(url, "POST", Map.of(), new byte[] { 1 })).execute()) {
                assertEquals(302, response.code());
            }
        }
    }
}
