package org.opentubex.app;

import static org.junit.Assert.*;
import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import okhttp3.HttpUrl;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.Arrays;
import java.util.List;

@RunWith(AndroidJUnit4.class)
public class DlnaCastingTest {
    @Before public void allowCastNotifications() {
        // Android 13+ hides the cast service's foreground notification without this
        // permission, and startup may otherwise cover the activity with its request.
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
            InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(context.getPackageName(),
                android.Manifest.permission.POST_NOTIFICATIONS);
        }
    }

    @Test public void nativeDiscoveryControlAndRangedMediaWorkThroughTheBridge() throws Exception {
        verifyCastMenu(false);
    }

    @Test public void castsMergedTracksThroughTheWatchMenu() throws Exception {
        verifyCastMenu(true);
    }

    @Test public void privateInstanceCredentialsSurviveMuxFallbackWithoutReachingTheReceiver() throws Exception {
        verifyCastMenu(true, true);
    }

    private void verifyCastMenu(boolean merged) throws Exception { verifyCastMenu(merged, false); }

    @Test public void notificationStopDoesNotRecoverOrRestartMergedCasting() throws Exception {
        verifyCastMenu(true, false, true);
    }

    private void verifyCastMenu(boolean merged, boolean privateInstance) throws Exception { verifyCastMenu(merged, privateInstance, false); }

    @Test public void nativeMuxStartupFailureUsesTheCompleteSourceFromTheWatchMenu() throws Exception {
        verifyCastMenu(true, false, false, true);
    }

    private void verifyCastMenu(boolean merged, boolean privateInstance, boolean notificationStop) throws Exception { verifyCastMenu(merged, privateInstance, notificationStop, false); }

    private void verifyCastMenu(boolean merged, boolean privateInstance, boolean notificationStop, boolean startupFailure) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        InetAddress local = wifiAddress(context);
        String host = local.getHostAddress();
        byte[] video;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("hls-1080.mp4")) {
            video = readBody(input);
        }
        byte[] audio;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("post-live-audio.m4a.b64")) {
            audio = java.util.Base64.getMimeDecoder().decode(readBody(input));
        }
        List<String> actions = new CopyOnWriteArrayList<>();
        AtomicReference<String> castUri = new AtomicReference<>();
        AtomicReference<byte[]> receivedVideo = new AtomicReference<>();
        AtomicReference<Throwable> rendererError = new AtomicReference<>();
        CountDownLatch descriptionsStarted = new CountDownLatch(2);
        ExecutorService clients = Executors.newCachedThreadPool();
        try (ServerSocket fixture = new ServerSocket(0, 8, local);
             MulticastSocket ssdp = new MulticastSocket(1900);
             DatagramSocket replies = new DatagramSocket(0, local);
             ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            ssdp.joinGroup(new InetSocketAddress("239.255.255.250", 1900), NetworkInterface.getByInetAddress(local));
            String descriptionUrl = "http://" + host + ":" + fixture.getLocalPort() + "/otx-dlna-test.xml";
            Thread responder = new Thread(() -> {
                try {
                    while (!ssdp.isClosed()) {
                        DatagramPacket packet = new DatagramPacket(new byte[8192], 8192);
                        ssdp.receive(packet);
                        if (!new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8).contains("M-SEARCH")) continue;
                        byte[] response = ("HTTP/1.1 200 OK\r\nLOCATION: " + descriptionUrl + "\r\n\r\n")
                            .getBytes(StandardCharsets.US_ASCII);
                        replies.send(new DatagramPacket(response, response.length, packet.getAddress(), packet.getPort()));
                    }
                } catch (IOException ignored) {}
            });
            responder.start();
            Thread server = new Thread(() -> {
                try {
                    while (!fixture.isClosed()) {
                        Socket incoming = fixture.accept();
                        clients.execute(() -> {
                          try (Socket socket = incoming) {
                            BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                            String request = reader.readLine();
                            boolean range = false;
                            int contentLength = 0;
                            String action = null;
                            String authorization = null;
                            for (String line; (line = reader.readLine()) != null && !line.isEmpty();) {
                                if (line.toLowerCase(java.util.Locale.ROOT).startsWith("authorization:")) authorization = line.substring(14).trim();
                                if (line.equalsIgnoreCase("Range: bytes=2-5")) range = true;
                                if (line.toLowerCase(java.util.Locale.ROOT).startsWith("content-length:")) contentLength = Integer.parseInt(line.substring(15).trim());
                                if (line.toLowerCase(java.util.Locale.ROOT).startsWith("soapaction:")) action = line.substring(line.indexOf('#') + 1).replace("\"", "").trim();
                            }
                            char[] payload = new char[contentLength];
                            for (int offset = 0; offset < payload.length;) {
                                int count = reader.read(payload, offset, payload.length - offset);
                                if (count < 0) throw new EOFException();
                                offset += count;
                            }
                            if (request.startsWith("POST ")) {
                                actions.add(action);
                                if ("SetAVTransportURI".equals(action)) {
                                    castUri.set(new String(payload).split("<CurrentURI>")[1].split("</CurrentURI>")[0].replace("&amp;", "&"));
                                } else if ("Play".equals(action) && castUri.get() != null) {
                                    HttpURLConnection stream = (HttpURLConnection) new URL(castUri.get()).openConnection(Proxy.NO_PROXY);
                                    try {
                                        stream.setConnectTimeout(5000);
                                        stream.setReadTimeout(5000);
                                        stream.setRequestProperty("Range", "bytes=0-");
                                        int status = stream.getResponseCode();
                                        if (!(privateInstance && status == 502)) {
                                            assertEquals(200, status);
                                            receivedVideo.set(readBody(stream.getInputStream()));
                                        }
                                    } finally { stream.disconnect(); }
                                }
                            }
                            if (request.contains("/otx-dlna-concurrent-")) {
                                descriptionsStarted.countDown();
                                if (!descriptionsStarted.await(3, TimeUnit.SECONDS)) {
                                    rendererError.compareAndSet(null, new AssertionError("DLNA device description requests ran serially"));
                                }
                            }
                            String body = request.contains("/otx-dlna-")
                                ? "<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>Android test TV</friendlyName><serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/control</controlURL></service></serviceList></device></root>"
                                : "GetPositionInfo".equals(action) ? "<GetPositionInfoResponse><RelTime>00:00:08</RelTime></GetPositionInfoResponse>" : request.startsWith("POST ") ? "<ok/>" : range ? "cdef" : "abcdefghij";
                            boolean isMedia = request.contains("/real.mp4") || request.contains("/audio.m4a");
                            if (!isMedia) assertNull("Receiver control must not receive instance credentials", authorization);
                            if (privateInstance && isMedia && !"Basic Zml4dHVyZTpzZWNyZXQ=".equals(authorization)) {
                                socket.getOutputStream().write("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                                return;
                            }
                            byte[] bytes = request.contains("/audio.m4a") ? (privateInstance ? new byte[]{0} : audio) : request.contains("/real.mp4") ? video : body.getBytes(StandardCharsets.US_ASCII);
                            String headers = "HTTP/1.1 " + (range ? "206 Partial Content" : "200 OK") +
                                "\r\nContent-Length: " + bytes.length + "\r\nContent-Type: " + (request.contains("/real.mp4") ? "video/mp4" : "text/xml") + "\r\nAccess-Control-Allow-Origin: *\r\n" +
                                (range ? "Content-Range: bytes 2-5/10\r\nAccept-Ranges: bytes\r\n" : "") +
                                "Connection: close\r\n\r\n";
                            socket.getOutputStream().write(headers.getBytes(StandardCharsets.US_ASCII));
                            if (!request.startsWith("HEAD ")) socket.getOutputStream().write(bytes);
                          } catch (Throwable error) { rendererError.set(error); }
                        });
                    }
                } catch (IOException ignored) {}
            });
            server.start();
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            await(webView, "!!document.querySelector('.app')");
            evaluate(webView, """
                window.__dlnaSetting = false;
                window.dlnaMessages = [];
                for (const level of ['warn', 'error']) {
                    const original = console[level];
                    console[level] = (...args) => { dlnaMessages.push(args.map(String).join(' ')); original(...args); };
                }
                (async () => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    store.commit('setSettingsWindowSection', 'player');
                    await store.dispatch('showSettingsWindow');
                    window.__dlnaSetting = true;
                })();
                """);
            await(webView, "window.__dlnaSetting && document.querySelector('.settingsWindow [data-setting-key=\"castProtocols\"]') !== null");
            evaluate(webView, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('hideSettingsWindow');true");
            evaluate(webView, String.format(java.util.Locale.ROOT, """
                window.__dlnaTest = null;
                (async () => {
                    const native = (method, options = {}) => window.Capacitor.nativePromise('Dlna', method, options);
                    try {
                        // The emulator's virtual Wi-Fi can drop for a moment, failing the multicast send.
                        const discover = async attempt => {
                            try { return await native('discover'); }
                            catch (error) {
                                if (attempt === 2) throw error;
                                await new Promise(resolve => setTimeout(resolve, 1000));
                                return discover(attempt + 1);
                            }
                        };
                        const discovery = await discover(0);
                        const device = discovery.responses.find(item => item.message.includes('/otx-dlna-test.xml'));
                        if (!device) throw new Error('Fixture not discovered: ' + JSON.stringify(discovery));
                        const description = await native('request', {url: '%s'});
                        const controlUrl = 'http://%s:%d/control';
                        const control = await native('request', {url: controlUrl,method:'POST',body:'<Play/>',headers:{SOAPACTION:'"urn:schemas-upnp-org:service:AVTransport:1#Play"'}});
                        const position = await native('request', {url:controlUrl,method:'POST',body:'<GetPositionInfo/>',headers:{SOAPACTION:'"urn:schemas-upnp-org:service:AVTransport:1#GetPositionInfo"'}});
                        const relay = await native('startMediaServer', {address:device.address, mediaUrl:'http://%s:%d/video.mp4'});
                        let rejected = false;
                        try { await native('startMediaServer', {address:device.address, mediaUrl:'http://%s:%d/video.mp4'}); }
                        catch { rejected = true; }
                        window.__dlnaTest = {description, control, position, relay, rejected};
                    } catch (error) { window.__dlnaTest = {error:String(error)}; }
                })();
                """, descriptionUrl, host, fixture.getLocalPort(), host, fixture.getLocalPort(), host, fixture.getLocalPort()));
            await(webView, "window.__dlnaTest !== null");
            JSONObject result = new JSONObject(evaluate(webView, "window.__dlnaTest"));
            // A failed multicast send depends on the network routes, so report them.
            if (result.has("error")) {
                StringBuilder network = new StringBuilder(result.toString());
                for (String command : new String[] {"ip -4 addr show wlan0", "ip -4 rule", "ip -4 route show table all"}) {
                    try (InputStream output = new android.os.ParcelFileDescriptor.AutoCloseInputStream(
                        InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command))) {
                        network.append("\n$ ").append(command).append('\n').append(new String(readBody(output), StandardCharsets.UTF_8));
                    }
                }
                fail(network.toString());
            }
            assertTrue(result.getJSONObject("description").getString("body").contains("Android test TV"));
            assertEquals(200, result.getJSONObject("control").getInt("status"));
            assertTrue(result.getJSONObject("position").getString("body").contains("<RelTime>00:00:08</RelTime>"));
            assertTrue(result.getBoolean("rejected"));
            evaluate(webView, String.format(java.util.Locale.ROOT, """
                window.__dlnaConcurrent = null;
                Promise.all([1, 2].map(index => window.Capacitor.nativePromise('Dlna', 'request', {
                    url: 'http://%s:%d/otx-dlna-concurrent-' + index + '.xml'
                }))).then(results => window.__dlnaConcurrent = results.map(result => result.status))
                  .catch(error => window.__dlnaConcurrent = {error: String(error)}); true;
                """, host, fixture.getLocalPort()));
            await(webView, "window.__dlnaConcurrent !== null");
            assertEquals("[200,200]", evaluate(webView, "window.__dlnaConcurrent"));
            assertNull("Device descriptions must load concurrently", rendererError.get());
            JSONObject relay = result.getJSONObject("relay");
            String media = relay.getString("mediaUrl");
            HttpURLConnection request = (HttpURLConnection) new URL(media).openConnection(Proxy.NO_PROXY);
            try {
                request.setRequestProperty("Range", "bytes=2-5");
                assertEquals(206, request.getResponseCode());
                assertEquals("bytes 2-5/10", request.getHeaderField("Content-Range"));
                assertEquals("cdef", new String(readBody(request.getInputStream()), StandardCharsets.US_ASCII));
            } finally { request.disconnect(); }
            HttpURLConnection head = (HttpURLConnection) new URL(media).openConnection(Proxy.NO_PROXY);
            try {
                head.setRequestMethod("HEAD");
                assertEquals(200, head.getResponseCode());
                assertEquals("10", head.getHeaderField("Content-Length"));
                assertEquals(0, readBody(head.getInputStream()).length);
            } finally { head.disconnect(); }
            HttpURLConnection denied = (HttpURLConnection) new URL(media.replace(relay.getString("castId"), "wrong-token")).openConnection(Proxy.NO_PROXY);
            try { assertEquals(404, denied.getResponseCode()); } finally { denied.disconnect(); }
            evaluate(webView, "window.__dlnaDiscoveryFinished=false;window.Capacitor.nativePromise('Dlna','discover',{}).finally(()=>window.__dlnaDiscoveryFinished=true);window.__dlnaStopped=false;window.Capacitor.nativePromise('Dlna','stopMediaServer',{castId:'" + relay.getString("castId") + "'}).then(()=>{window.__dlnaStopBlocked=window.__dlnaDiscoveryFinished;window.__dlnaStopped=true})");
            await(webView, "window.__dlnaStopped");
            assertEquals("Stop must not wait for rediscovery", "false", evaluate(webView, "window.__dlnaStopBlocked"));
            await(webView, "window.__dlnaDiscoveryFinished");
            HttpURLConnection stopped = (HttpURLConnection) new URL(media).openConnection(Proxy.NO_PROXY);
            stopped.setConnectTimeout(1000);
            try { stopped.getResponseCode(); fail("Stopped relay still listening"); }
            catch (IOException expected) {} finally { stopped.disconnect(); }

            // Supply a local video to the normal Watch view, then use its real cast menu.
            actions.clear();
            org.json.JSONArray formats = new org.json.JSONArray();
            if (merged) {
                formats.put(new JSONObject().put("url", "http://" + host + ":" + fixture.getLocalPort() + "/real.mp4")
                    .put("format_id", "299").put("protocol", "http").put("ext", "mp4").put("vcodec", "avc1.640028").put("acodec", "none").put("height", 1080));
                formats.put(new JSONObject().put("url", "http://" + host + ":" + fixture.getLocalPort() + "/audio.m4a")
                    .put("format_id", "140").put("protocol", "http").put("ext", "m4a").put("vcodec", "none").put("acodec", "mp4a.40.2"));
            }
            evaluate(webView, "window.dlnaExtractionFormats=" + formats + ";window.dlnaMergedUi=" + merged + ";window.dlnaStartupFailure=" + startupFailure + ";true");
            evaluate(webView, """
                window.testStore = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                window.testRouter = document.querySelector('#app').__vue_app__.config.globalProperties.$router;
                window.originalCastSetting = testStore.getters.getCastProtocols;
                window.originalInstance = testStore.getters.getCurrentInvidiousInstance;
                window.findWatch = vnode => {
                    if (vnode?.component?.type?.name === 'Watch') return vnode.component.proxy;
                    const inner = vnode?.component?.subTree && findWatch(vnode.component.subTree);
                    if (inner) return inner;
                    for (const child of Array.isArray(vnode?.children) ? vnode.children : []) {
                        const found = findWatch(child); if (found) return found;
                    }
                };
                window.dlnaOriginalNativePromise = window.Capacitor.nativePromise;
                window.Capacitor.nativePromise = function(plugin, method, options) {
                    if (plugin === 'Dlna' && method === 'startMediaServer') {
                        window.dlnaStartedOptions=options;
                        (window.dlnaStartAttempts ??= []).push(options);
                        if (window.dlnaStartupFailure && options.audioUrl) return Promise.reject(new Error('Fixture native mux startup failure'));
                    }
                    if (plugin === 'YtDlp' && method === 'extract' && options.args?.some(arg => arg.includes('DlnaTest001'))) {
                        return Promise.resolve({stdout: JSON.stringify({id:'DlnaTest001', formats:window.dlnaExtractionFormats, is_live:false})});
                    }
                    return dlnaOriginalNativePromise.call(this, plugin, method, options);
                };
                testRouter.push('/watch/DlnaTest001'); true;
                """);
            await(webView, "!!findWatch(document.querySelector('#app').__vue_app__._container._vnode)");
            try {
                evaluate(webView, String.format(java.util.Locale.ROOT, """
                    window.watchFixture = findWatch(document.querySelector('#app').__vue_app__._container._vnode);
                    watchFixture.videoLoadGeneration++;
                    window.dlnaLocalUrl = URL.createObjectURL(new Blob([Uint8Array.from(atob('%s'), char=>char.charCodeAt(0))], {type:'video/mp4'}));
                    Object.assign(watchFixture, {isLoading:false, ytDlpStreamsPending:false, errorMessage:null,
                        isUpcoming:false, videoTitle:'Local DLNA MP4', videoLengthSeconds:2, activeFormat:'legacy',
                        legacyFormats:[{itag:18,url:dlnaLocalUrl,mimeType:'video/mp4',width:1920,height:dlnaMergedUi?360:1080,qualityLabel:'1080p'}]});
                    testStore.dispatch('updateCastProtocols', [...new Set([...originalCastSetting, 'dlna'])]); true;
                    """, java.util.Base64.getEncoder().encodeToString(video)));
                await(webView, "!!document.querySelector('.dlnaCastControl button') && !!document.querySelector('video') && watchFixture.$refs.player?.hasLoaded");
                // Local playback uses the same bytes without WebView HTTP restrictions;
                // casting reads the actual HTTP source through the native relay.
                evaluate(webView, String.format(java.util.Locale.ROOT, "watchFixture.legacyFormats=watchFixture.legacyFormats.map(format=>({...format,url:'http://%s:%d/real.mp4'}));true", host, fixture.getLocalPort()));
                if (privateInstance) {
                    // The credentials are their own setting, which only the instance they belong to receives
                    String instance = "http://" + host + ":" + fixture.getLocalPort();
                    evaluate(webView, "testStore.commit('setInvidiousInstanceCredentials',{instance:'" + instance + "',username:'fixture',password:'secret'});" +
                        "testStore.commit('setCurrentInvidiousInstance','" + instance + "');true");
                }
                evaluate(webView, "document.querySelector('video').loop=true;document.querySelector('video').play();document.querySelector('.dlnaCastControl button').click();true");
                await(webView, "!!document.querySelector('.mobileLinkActions button[aria-label=\"Android test TV\"]:not(:disabled)')");
                evaluate(webView, "document.querySelector('video').currentTime=dlnaMergedUi?0:0.5;document.querySelector('.mobileLinkActions button[aria-label=\"Android test TV\"]:not(:disabled)').click();true");
                await(webView, "document.querySelector('.dlnaCastControl button')?.getAttribute('aria-pressed')==='true'");
                if (privateInstance) await(webView, "window.dlnaStartedOptions && !window.dlnaStartedOptions.audioUrl && document.querySelector('.dlnaCastControl button')?.getAttribute('aria-pressed')==='true'");
                if (privateInstance) {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
                    while (receivedVideo.get() == null && System.nanoTime() < deadline) Thread.sleep(50);
                    assertArrayEquals("Private MP4 fallback reaches the receiver", video, receivedVideo.get());
                }
                assertNull("Local renderer failed", rendererError.get());
                if (!merged || startupFailure) assertArrayEquals("Renderer received the complete MP4 through the phone relay", video, receivedVideo.get());
                if (startupFailure) {
                    assertEquals("Native mux startup falls back in the same cast", "2", evaluate(webView, "window.dlnaStartAttempts.length"));
                    assertEquals("true", evaluate(webView, "!!dlnaStartAttempts[0].audioUrl && !dlnaStartAttempts[1].audioUrl"));
                }
                List<String> expectedActions = privateInstance ? Arrays.asList("SetAVTransportURI", "Play", "GetPositionInfo", "Stop", "SetAVTransportURI", "Play", "Seek") : merged ? Arrays.asList("SetAVTransportURI", "Play") : Arrays.asList("SetAVTransportURI", "Play", "Seek");
                // The fixture receives the fallback video while handling Play; recovery seeks after Play returns.
                long actionsDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
                while (actions.size() < expectedActions.size() && System.nanoTime() < actionsDeadline) Thread.sleep(50);
                assertEquals(expectedActions, actions);
                assertEquals("true", evaluate(webView, "document.querySelector('video').paused"));
                awaitScreenOffAllowed(scenario);
                try (android.os.ParcelFileDescriptor state = InstrumentationRegistry.getInstrumentation().getUiAutomation(android.app.UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES).executeShellCommand("dumpsys power")) {
                    String power = new String(readBody(new android.os.ParcelFileDescriptor.AutoCloseInputStream(state)), StandardCharsets.UTF_8);
                    assertTrue("Paused local playback must leave a cast-owned CPU wake lock", power.contains(context.getPackageName() + ":dlna-cast"));
                }
                if (privateInstance) {
                    scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
                    assertEquals("The page keeps running to control the cast", "\"visible\"", evaluate(webView, "document.visibilityState"));
                    Thread.sleep(16_000);
                    try (android.os.ParcelFileDescriptor state = InstrumentationRegistry.getInstrumentation().getUiAutomation(android.app.UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES).executeShellCommand("dumpsys power")) {
                        String power = new String(readBody(new android.os.ParcelFileDescriptor.AutoCloseInputStream(state)), StandardCharsets.UTF_8);
                        assertTrue("Background cast retains CPU wake after the local playback grace expires", power.contains(context.getPackageName() + ":dlna-cast"));
                    }
                    HttpURLConnection background = (HttpURLConnection) new URL(castUri.get()).openConnection(Proxy.NO_PROXY);
                    try { assertEquals(200, background.getResponseCode()); assertArrayEquals(video, readBody(background.getInputStream())); }
                    finally { background.disconnect(); }
                    scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
                }
                File received = File.createTempFile("dlna-received-", ".mp4", context.getCacheDir());
                try {
                    try (OutputStream output = new FileOutputStream(received)) { output.write(receivedVideo.get()); }
                    if (merged && !privateInstance && !startupFailure) {
                        MediaExtractor extractor = new MediaExtractor();
                        try { extractor.setDataSource(received.getAbsolutePath()); assertEquals(2, extractor.getTrackCount()); }
                        finally { extractor.release(); }
                    }
                    MediaMetadataRetriever decoder = new MediaMetadataRetriever();
                    try {
                        decoder.setDataSource(received.getAbsolutePath());
                        assertNotNull("Received MP4 decodes to a video frame", decoder.getFrameAtTime());
                    } finally { decoder.release(); }
                } finally { received.delete(); }
                if (notificationStop) {
                    android.app.NotificationManager notifications = context.getSystemService(android.app.NotificationManager.class);
                    android.app.PendingIntent stop = null;
                    for (android.service.notification.StatusBarNotification notification : notifications.getActiveNotifications()) {
                        if (notification.getId() != 0x444c4e41) continue;
                        for (android.app.Notification.Action action : notification.getNotification().actions) {
                            if (context.getString(R.string.media_stop).contentEquals(action.title)) stop = action.actionIntent;
                        }
                    }
                    assertNotNull("Cast foreground notification exposes Stop", stop);
                    int starts = java.util.Collections.frequency(actions, "SetAVTransportURI");
                    stop.send();
                    Thread.sleep(3000);
                    assertEquals("Notification Stop must not restart casting through fallback", starts, java.util.Collections.frequency(actions, "SetAVTransportURI"));
                    await(webView, "document.querySelector('.dlnaCastControl button')?.getAttribute('aria-pressed')==='false'");
                    assertEquals("Notification Stop must leave local playback paused", "true", evaluate(webView, "document.querySelector('video').paused"));
                } else {
                    evaluate(webView, "document.querySelector('.dlnaCastControl button').click();true");
                    await(webView, "!!document.querySelector('.mobileLinkActions button[aria-label=\"Stop casting\"]:not(:disabled)')");
                    evaluate(webView, "document.querySelector('.mobileLinkActions button[aria-label=\"Stop casting\"]:not(:disabled)').click();true");
                    await(webView, "document.querySelector('.dlnaCastControl button')?.getAttribute('aria-pressed')==='false' && !document.querySelector('video').paused");
                }
                assertEquals("Stop", actions.get(actions.size() - 1));
                HttpURLConnection finished = (HttpURLConnection) new URL(castUri.get()).openConnection(Proxy.NO_PROXY);
                finished.setConnectTimeout(1000);
                try { finished.getResponseCode(); fail("Cast relay still listening after Stop casting"); }
                catch (IOException expected) {} finally { finished.disconnect(); }
                evaluate(webView, "document.querySelector('video').pause();true");
                awaitScreenOffAllowed(scenario);
                try (android.os.ParcelFileDescriptor state = InstrumentationRegistry.getInstrumentation().getUiAutomation(android.app.UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES).executeShellCommand("dumpsys power")) {
                    String power = new String(readBody(new android.os.ParcelFileDescriptor.AutoCloseInputStream(state)), StandardCharsets.UTF_8);
                    // The wake-lock history also contains locks that were released.
                    boolean castWakeHeld = Arrays.stream(power.split("\n"))
                        .anyMatch(line -> line.trim().startsWith("PARTIAL_WAKE_LOCK") &&
                            line.contains(context.getPackageName() + ":dlna-cast"));
                    assertFalse("Stop casting releases CPU wake", castWakeHeld);
                }
                System.out.println("DLNA UI " + (merged ? "streaming merge" : "complete MP4") + ": discovered renderer, Play/Stop, received " + receivedVideo.get().length + " MP4 bytes, decoded frame, resumed local playback, closed relay");
            } finally {
                try { evaluate(webView, "document.querySelector('video')?.pause();testStore.commit('setCurrentInvidiousInstance',originalInstance);testRouter.push('/subscriptions');testStore.dispatch('updateCastProtocols', originalCastSetting);URL.revokeObjectURL(window.dlnaLocalUrl);window.Capacitor.nativePromise=dlnaOriginalNativePromise;true"); }
                catch (AssertionError cleanupError) { System.err.println("DLNA fixture cleanup: " + cleanupError.getMessage()); }
            }
        } finally {
            clients.shutdownNow();
        }
    }

    @Test public void reportsFailedMergeForCompleteSourceRecovery() throws Exception {
        verifyMergedRelay(true);
    }

    @Test public void mergesSeparateTracksWithoutPreparingACompleteFile() throws Exception {
        verifyMergedRelay(false);
    }

    private void verifyMergedRelay(boolean invalid) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        byte[] video;
        byte[] audio;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("hls-1080.mp4")) {
            video = readBody(input);
        }
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("post-live-audio.m4a.b64")) {
            audio = java.util.Base64.getMimeDecoder().decode(readBody(input));
        }
        ExecutorService clients = Executors.newCachedThreadPool();
        // The source relays fetch through the app proxy, which refuses loopback destinations.
        InetAddress local = wifiAddress(context);
        try (ServerSocket source = new ServerSocket(0, 8, local)) {
            Thread listener = new Thread(() -> {
                while (!source.isClosed()) {
                    try {
                        Socket incoming = source.accept();
                        clients.execute(() -> {
                            try (Socket socket = incoming) {
                                BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                                String first = reader.readLine();
                                for (String line; (line = reader.readLine()) != null && !line.isEmpty();) {}
                                byte[] bytes = invalid ? new byte[]{0} : first.contains("/audio") ? audio : video;
                                socket.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Length: " + bytes.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                                if (!first.startsWith("HEAD")) socket.getOutputStream().write(bytes);
                            } catch (IOException ignored) {}
                        });
                    } catch (IOException ignored) {}
                }
            });
            listener.start();
            String base = "http://" + local.getHostAddress() + ":" + source.getLocalPort();
            HttpUrl videoUrl = HttpUrl.get(base + "/video");
            HttpUrl audioUrl = HttpUrl.get(base + "/audio");
            String liveSources = InstrumentationRegistry.getArguments().getString("youtubeSources");
            if (liveSources != null) {
                JSONObject metadata;
                try (InputStream input = new FileInputStream(liveSources)) {
                    metadata = new JSONObject(new String(readBody(input), StandardCharsets.UTF_8));
                }
                ExternalStreamRequestRegistry.shared().register(metadata.getJSONArray("formats"), "");
                videoUrl = HttpUrl.get(metadata.getString("videoUrl"));
                audioUrl = HttpUrl.get(metadata.getString("audioUrl"));

            }
            try (DlnaMediaServer relay = new DlnaMediaServer(context, videoUrl, audioUrl, "127.0.0.1", InetAddress.getByName("127.0.0.1"), 0, liveSources == null ? 600 : 0, null)) {
                HttpURLConnection range = (HttpURLConnection) new URL(relay.mediaUrl()).openConnection(Proxy.NO_PROXY);
                try {
                    range.setRequestProperty("Range", "bytes=100-");
                    assertEquals(416, range.getResponseCode());
                } finally { range.disconnect(); }
                HttpURLConnection request = (HttpURLConnection) new URL(relay.mediaUrl()).openConnection(Proxy.NO_PROXY);
                request.setConnectTimeout(5000);
                request.setReadTimeout(30000);
                File received = File.createTempFile("dlna-merged-", ".mp4", context.getCacheDir());
                long started = System.nanoTime();
                try {
                    if (invalid) {
                        assertEquals(502, request.getResponseCode());
                        assertTrue("Failed merge is exposed for renderer recovery", relay.muxFailed);
                        return;
                    }
                    assertEquals(200, request.getResponseCode());
                    assertEquals("none", request.getHeaderField("Accept-Ranges"));
                    long firstBytesMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
                    int total = 0;
                    try (InputStream input = request.getInputStream(); OutputStream output = new FileOutputStream(received)) {
                        byte[] bytes = new byte[32 * 1024];
                        for (int count; (count = input.read(bytes)) != -1;) {
                            output.write(bytes, 0, count); total += count;
                            if (liveSources != null && total >= 2 * 1024 * 1024) break;
                        }
                    }
                    MediaExtractor extractor = new MediaExtractor();
                    try {
                        extractor.setDataSource(received.getAbsolutePath());
                        assertEquals(2, extractor.getTrackCount());
                        java.util.Set<String> types = new java.util.HashSet<>();
                        for (int track = 0; track < extractor.getTrackCount(); track++) types.add(extractor.getTrackFormat(track).getString(MediaFormat.KEY_MIME));
                        assertTrue(types.toString(), types.contains("video/avc"));
                        assertTrue(types.toString(), types.contains("audio/mp4a-latm"));
                    } finally { extractor.release(); }
                    MediaMetadataRetriever decoder = new MediaMetadataRetriever();
                    try {
                        decoder.setDataSource(received.getAbsolutePath());
                        assertNotNull("Merged video frame decodes", decoder.getFrameAtTime());
                        assertEquals("1080", decoder.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                        // Renderers show the video's length from the header instead of the fragments streamed so far.
                        if (liveSources == null) assertEquals("600000", decoder.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                    } finally { decoder.release(); }
                    System.out.println("DLNA merged " + (liveSources == null ? "fixture" : "live YouTube 1080p60") + ": H.264 + AAC, first bytes in " + firstBytesMs + "ms, decoded frame from " + total + " bytes");
                } finally { request.disconnect(); received.delete(); }
            }
        } finally { clients.shutdownNow(); }
    }

    private static InetAddress wifiAddress(Context context) throws Exception {
        ensureEmulatorWifiRoute();
        ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
            for (LinkAddress link : manager.getLinkProperties(network).getLinkAddresses()) {
                if (link.getAddress() instanceof Inet4Address) return link.getAddress();
            }
        }
        fail("Wi-Fi IPv4 address");
        return null;
    }

    /**
     * A busy emulator can drop virtual Wi-Fi beacons mid-shard and rejoin
     * without wlan0's routing table, which causes bound multicast sends to fail
     * with ENETUNREACH. Reconnect AndroidWifi before starting a DLNA test when
     * wlan0's default route is missing.
     */
    private static void ensureEmulatorWifiRoute() throws Exception {
        java.util.regex.Pattern route = java.util.regex.Pattern.compile("default via .* dev wlan0 table");
        if (route.matcher(FailureDiagnostics.shell("ip -4 route show table all")).find()) return;
        if (!FailureDiagnostics.shell("cmd wifi list-networks").contains("AndroidWifi")) return;
        FailureDiagnostics.shell("cmd wifi set-wifi-enabled disabled");
        long disableDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (!FailureDiagnostics.shell("cmd wifi status").contains("Wifi is disabled") && System.nanoTime() < disableDeadline) {
            Thread.sleep(500);
        }
        FailureDiagnostics.shell("cmd wifi set-wifi-enabled enabled");
        long enableDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (!FailureDiagnostics.shell("cmd wifi status").contains("Wifi is enabled") && System.nanoTime() < enableDeadline) {
            Thread.sleep(500);
        }
        FailureDiagnostics.shell("cmd wifi connect-network AndroidWifi open");
        long routeDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
        while (!route.matcher(FailureDiagnostics.shell("ip -4 route show table all")).find() && System.nanoTime() < routeDeadline) {
            Thread.sleep(500);
        }
    }

    private static byte[] readBody(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
        return output.toByteArray();
    }

    /** The cast's own service keeps it going, so the screen may turn off during and after it. */
    private static void awaitScreenOffAllowed(ActivityScenario<MainActivity> scenario) throws Exception {
        AtomicReference<Boolean> awake = new AtomicReference<>();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        do {
            scenario.onActivity(activity -> awake.set((activity.getWindow().getAttributes().flags &
                android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0));
            if (!awake.get()) return;
            Thread.sleep(100);
        } while (System.nanoTime() < deadline);
        fail("The screen must be able to turn off while the local video is paused");
    }

    private static String evaluate(WebView view, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> view.evaluateJavascript(script, value -> {
            result.set(value); done.countDown();
        }));
        assertTrue("WebView evaluation timed out", done.await(15, TimeUnit.SECONDS));
        return result.get();
    }
    private static void await(WebView view, String condition) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (System.nanoTime() < deadline) {
            if ("true".equals(evaluate(view, condition))) return;
            Thread.sleep(100);
        }
        fail("Timed out: " + condition + "\n" + evaluate(view, "JSON.stringify({messages:window.dlnaMessages,watch:window.watchFixture && {loading:watchFixture.isLoading,pending:watchFixture.ytDlpStreamsPending,error:watchFixture.errorMessage,formats:watchFixture.legacyFormats,ready:watchFixture.playerReady,loaded:watchFixture.$refs.player?.hasLoaded},video:document.querySelector('video') && {ready:document.querySelector('video').readyState,error:document.querySelector('video').error,src:document.querySelector('video').currentSrc},castButton:!!document.querySelector('.dlnaCastControl button')})"));
    }
}
