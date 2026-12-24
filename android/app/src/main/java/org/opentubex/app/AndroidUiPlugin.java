package org.opentubex.app;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.media.AudioAttributes;
import android.content.res.Configuration;
import android.hardware.input.InputManager;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.telephony.PhoneStateListener;
import android.telephony.ServiceState;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;
import android.util.Rational;
import android.view.HapticFeedbackConstants;
import android.view.InputDevice;
import android.view.OrientationEventListener;
import android.view.Surface;

import androidx.annotation.RequiresApi;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Collections;

@CapacitorPlugin(name = "AndroidUi")
public class AndroidUiPlugin extends Plugin {
    private static final int VIVO_DEFAULT_FONT_WEIGHT = 550;

    private boolean autoPictureInPictureEnabled = false;
    private Rational pictureInPictureAspectRatio = new Rational(16, 9);
    private PictureInPictureSurface pictureInPictureSurface;
    private Rect pictureInPictureSourceRect;
    private JSObject pictureInPictureLayout;
    private boolean alwaysShowScrollbars;
    private boolean pictureInPictureScrollbarsHidden;
    private boolean fullscreenScrollbarsHidden;
    private int pageScrollbarInsetTop;
    private boolean pageScrollbarsHidden;
    private boolean restoreVerticalScrollBar;
    private boolean restoreHorizontalScrollBar;
    private OrientationEventListener deviceRotationListener;
    private boolean deviceRotationEnabled;
    private Boolean deviceLandscape;
    private ConnectivityManager.NetworkCallback networkStateCallback;
    private Boolean networkMetered;
    private Boolean networkRoaming;
    private PhoneStateListener roamingListener;
    private TelephonyManager roamingTelephonyManager;
    private int roamingSubscriptionId = SubscriptionManager.INVALID_SUBSCRIPTION_ID;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private InputManager.InputDeviceListener gamepadListener;
    // Written on the main looper, read on the plugin thread.
    private volatile boolean gamepadConnected;
    private final Runnable applyPictureInPictureActions = this::applyPictureInPictureActions;

    @Override
    public void load() {
        PictureInPictureActions.setListener(applyPictureInPictureActions);

        // Settings start with lighter defaults on TVs, which the page needs to
        // know before its scripts run. Plugins load before the bridge loads the
        // page, and the bridge adds the script to its own, which every WebView runs first.
        if (Television.isTelevision(getContext())) getBridge().injectScriptBeforeLoad("android-television.js");
        // WebView ignores the system's font weight, so boot.js applies it to the page. Changing it
        // recreates the activity (it is not in configChanges), which loads the page again.
        int fontWeightAdjustment = fontWeightAdjustment(getContext().getResources().getConfiguration());
        if (fontWeightAdjustment > 0 && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(
                getBridge().getWebView(),
                "globalThis.opentubexFontWeightAdjustment = " + fontWeightAdjustment,
                Collections.singleton(getBridge().getLocalUrl())
            );
        }

        // Capability updates repeat for signal changes, so only report metered and roaming changes.
        networkStateCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                boolean metered = !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
                reportNetworkState(metered, isRoaming(network, capabilities));
            }

            @Override
            public void onAvailable(Network network) {
                // Switching the mobile data SIM changes the default network
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) mainHandler.post(AndroidUiPlugin.this::listenForRoaming);
            }
        };
        getContext().getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(networkStateCallback);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) listenForRoaming();

        // Listening for gamepads makes Chromium poll them 60 times a second, so
        // the page only listens while one is connected.
        gamepadListener = new InputManager.InputDeviceListener() {
            @Override
            public void onInputDeviceAdded(int deviceId) {
                updateGamepadConnected();
            }

            @Override
            public void onInputDeviceRemoved(int deviceId) {
                updateGamepadConnected();
            }

            @Override
            public void onInputDeviceChanged(int deviceId) {
                updateGamepadConnected();
            }
        };
        getContext().getSystemService(InputManager.class)
            .registerInputDeviceListener(gamepadListener, new Handler(Looper.getMainLooper()));
        // Read the state after registering, so no change falls between the two.
        gamepadConnected = hasGamepad();
    }

    /**
     * How much the system adds to the weight of normal text: 300 with Android's
     * Bold Text setting. OriginOS and Funtouch OS (vivo and iQOO) keep that at 0
     * for their own font weight setting, and scale weights by a property instead.
     */
    private static int fontWeightAdjustment(Configuration configuration) {
        int adjustment = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && configuration.fontWeightAdjustment != Configuration.FONT_WEIGHT_ADJUSTMENT_UNDEFINED) {
            adjustment = configuration.fontWeightAdjustment;
        }
        return Math.max(adjustment, 400 * vivoFontWeight() / VIVO_DEFAULT_FONT_WEIGHT - 400);
    }

    /** vivo's Typeface reads this in every app. Other systems don't have the property. */
    private static int vivoFontWeight() {
        try {
            Object weight = Class.forName("android.os.SystemProperties")
                .getMethod("getInt", String.class, int.class)
                .invoke(null, "persist.system.vivo.fontsize", VIVO_DEFAULT_FONT_WEIGHT);
            return (int) weight;
        } catch (ReflectiveOperationException | RuntimeException error) {
            return VIVO_DEFAULT_FONT_WEIGHT;
        }
    }

    private void updateGamepadConnected() {
        boolean connected = hasGamepad();
        if (connected == gamepadConnected) return;
        gamepadConnected = connected;
        notifyListeners("gamepadChange", new JSObject().put("connected", connected));
    }

    /** Also covers a remote first used after the page loaded, but before it listened. */
    @PluginMethod
    public void getTelevision(PluginCall call) {
        call.resolve(new JSObject().put("television", Television.isTelevision(getContext())));
    }

    /** Amazon's WebView, which Fire TV and Fire tablets use. */
    @PluginMethod
    public void getAmazonWebView(PluginCall call) {
        android.content.pm.PackageInfo provider = android.webkit.WebView.getCurrentWebViewPackage();
        call.resolve(new JSObject().put("amazon", provider != null && provider.packageName.startsWith("com.amazon.webview")));
    }

    @PluginMethod
    public void getGamepadConnected(PluginCall call) {
        // Answer with the reported state, so every later change arrives as an
        // event. A fresh scan could see a change whose event then nets out.
        call.resolve(new JSObject().put("connected", gamepadConnected));
    }

    private boolean hasGamepad() {
        InputManager inputManager = getContext().getSystemService(InputManager.class);
        for (int deviceId : inputManager.getInputDeviceIds()) {
            InputDevice device = inputManager.getInputDevice(deviceId);
            if (device != null && isGamepadDevice(device.getName(), device.getSources())) {
                return true;
            }
        }
        return false;
    }

    /** Matches the devices Chromium reports through the Gamepad API. */
    static boolean isGamepadDevice(String name, int sources) {
        // Some fingerprint sensors claim to be joysticks.
        return !"uinput-fpc".equals(name)
            && (sources & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    }

    @PluginMethod
    public void getNetworkState(PluginCall call) {
        ConnectivityManager connectivityManager = getContext().getSystemService(ConnectivityManager.class);
        boolean metered = connectivityManager.isActiveNetworkMetered();
        Network network = connectivityManager.getActiveNetwork();
        NetworkCapabilities capabilities = network == null ? null : connectivityManager.getNetworkCapabilities(network);
        boolean roaming = capabilities != null && isRoaming(network, capabilities);
        call.resolve(new JSObject().put("metered", metered).put("roaming", roaming));
    }

    private synchronized void reportNetworkState(boolean metered, boolean roaming) {
        if (Boolean.valueOf(metered).equals(networkMetered) && Boolean.valueOf(roaming).equals(networkRoaming)) return;
        networkMetered = metered;
        networkRoaming = roaming;
        notifyListeners("networkStateChange", new JSObject().put("metered", metered).put("roaming", roaming));
    }

    /**
     * Android 8 updates the roaming state of a connected network without a network callback,
     * so follow the service state of the mobile data SIM there.
     */
    @SuppressWarnings("deprecation")
    private void listenForRoaming() {
        int subscriptionId = SubscriptionManager.getDefaultDataSubscriptionId();
        if (roamingTelephonyManager != null) {
            if (subscriptionId == roamingSubscriptionId) return;
            roamingTelephonyManager.listen(roamingListener, PhoneStateListener.LISTEN_NONE);
        }
        roamingSubscriptionId = subscriptionId;
        roamingTelephonyManager = getContext().getSystemService(TelephonyManager.class).createForSubscriptionId(subscriptionId);
        // A listener belongs to the SIM of the telephony manager it first listens with
        roamingListener = new PhoneStateListener() {
            @Override
            public void onServiceStateChanged(ServiceState serviceState) {
                ConnectivityManager connectivityManager = getContext().getSystemService(ConnectivityManager.class);
                Network network = connectivityManager.getActiveNetwork();
                NetworkCapabilities capabilities = network == null ? null : connectivityManager.getNetworkCapabilities(network);
                if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return;
                reportNetworkState(!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED), serviceState.getRoaming());
            }
        };
        roamingTelephonyManager.listen(roamingListener, PhoneStateListener.LISTEN_SERVICE_STATE);
    }

    @SuppressWarnings("deprecation")
    private boolean isRoaming(Network network, NetworkCapabilities capabilities) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING);
        }
        // Android 8 has no roaming capability, only the deprecated network info.
        NetworkInfo info = getContext().getSystemService(ConnectivityManager.class).getNetworkInfo(network);
        return info != null && info.isRoaming();
    }

    @PluginMethod
    public void setDeviceRotationEnabled(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            deviceRotationEnabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
            if (deviceRotationEnabled) {
                if (deviceRotationListener == null) {
                    deviceRotationListener = new OrientationEventListener(getContext()) {
                        @Override
                        public void onOrientationChanged(int orientation) {
                            int rotation = getActivity().getWindowManager().getDefaultDisplay().getRotation();
                            boolean displayLandscape = getActivity().getResources().getConfiguration().orientation
                                == Configuration.ORIENTATION_LANDSCAPE;
                            // Refresh the natural basis when the activity's display changes.
                            boolean naturalLandscape = displayLandscape
                                ^ (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270);
                            Boolean landscape = landscapeForDeviceOrientation(orientation, naturalLandscape);
                            if (landscape == null || landscape.equals(deviceLandscape)) return;
                            deviceLandscape = landscape;
                            notifyListeners("deviceRotationChange", new JSObject().put("landscape", landscape));
                        }
                    };
                }
                if (!deviceRotationListener.canDetectOrientation()) {
                    deviceRotationEnabled = false;
                    call.reject("Device orientation sensing is unavailable");
                    return;
                }
                deviceLandscape = null;
                deviceRotationListener.enable();
            } else if (deviceRotationListener != null) {
                deviceRotationListener.disable();
            }
            call.resolve();
        });
    }

    // Leave a gap between portrait and landscape to avoid toggling near diagonals.
    static Boolean landscapeForDeviceOrientation(int orientation, boolean naturalLandscape) {
        if (orientation == OrientationEventListener.ORIENTATION_UNKNOWN) return null;
        int angle = orientation % 180;
        if (angle <= 20 || angle >= 160) return naturalLandscape;
        if (angle >= 70 && angle <= 110) return !naturalLandscape;
        return null;
    }

    @Override
    protected void handleOnPause() {
        if (deviceRotationListener != null) deviceRotationListener.disable();
    }

    @Override
    protected void handleOnResume() {
        if (deviceRotationEnabled && deviceRotationListener != null) {
            deviceLandscape = null;
            deviceRotationListener.enable();
        }
    }

    @PluginMethod
    public void setAlwaysShowScrollbars(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            android.webkit.WebView view = getBridge().getWebView();
            alwaysShowScrollbars = enabled;
            view.setScrollbarFadingEnabled(!enabled);
            view.removeCallbacks(keepScrollbarsShown);
            if (enabled) {
                // Disabling fading does not cancel a fade the view already scheduled, and once that
                // fade ends nothing shows the bars again. View.awakenScrollBars schedules it at most
                // this far ahead.
                view.postDelayed(keepScrollbarsShown, Math.max(750, view.getScrollBarDefaultDelayBeforeFade() * 4));
            }
            view.invalidate();
            call.resolve();
        });
    }

    private final Runnable keepScrollbarsShown = () -> {
        if (!alwaysShowScrollbars) return;
        android.webkit.WebView view = getBridge().getWebView();
        view.setScrollbarFadingEnabled(false);
        view.invalidate();
    };

    @PluginMethod
    public void prepareFullscreenRotation(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).prepareFullscreenRotation();
            call.resolve();
        });
    }

    @PluginMethod
    public void coverFullscreenEntry(PluginCall call) {
        getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).coverFullscreenEntry(call::resolve));
    }

    @PluginMethod
    public void uncoverFullscreenEntry(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).uncoverFullscreenEntry();
            call.resolve();
        });
    }

    @PluginMethod
    public void setTransientSystemBars(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).setTransientSystemBars(enabled);
            call.resolve();
        });
    }

    @PluginMethod
    public void setIdleRefreshRateEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).setIdleRefreshRateEnabled(enabled);
            call.resolve();
        });
    }

    @PluginMethod
    public void setPageScrollbarsHidden(PluginCall call) {
        boolean hidden = Boolean.TRUE.equals(call.getBoolean("hidden", false));
        getActivity().runOnUiThread(() -> {
            fullscreenScrollbarsHidden = hidden;
            updatePageScrollbars();
            call.resolve();
        });
    }

    // Android draws the page scrollbar inside the WebView's padding, which the page ignores.
    @PluginMethod
    public void setPageScrollbarInsetTop(PluginCall call) {
        int inset = Math.max(0, call.getInt("inset", 0));
        getActivity().runOnUiThread(() -> {
            pageScrollbarInsetTop = inset;
            updatePageScrollbarInset();
            call.resolve();
        });
    }

    // Amazon's WebView (Fire TV) lays out its video layer inside that padding too, then
    // moves it up to the video's place, so fullscreen video lost the padding's height at
    // the bottom of the screen. The padding only places the scrollbar, so it goes away
    // whenever the scrollbar is hidden, which covers fullscreen, full window and the TV layout.
    private void updatePageScrollbarInset() {
        android.webkit.WebView view = getBridge().getWebView();
        int top = pageScrollbarsHidden ? 0 : pageScrollbarInsetTop;
        if (view.getPaddingTop() != top) {
            view.setPadding(view.getPaddingLeft(), top, view.getPaddingRight(), view.getPaddingBottom());
        }
    }

    /** The device's language, which navigator.language stops reporting once the app has its own. */
    @PluginMethod
    public void getSystemLocale(PluginCall call) {
        JSObject result = new JSObject();
        result.put("locale", AppLocale.systemLocales(getContext()).get(0).toLanguageTag());
        call.resolve(result);
    }

    /** Native strings follow the app's language; an empty locale follows the device's. */
    @PluginMethod
    public void setAppLocale(PluginCall call) {
        String locale = call.getString("locale", "");
        getActivity().runOnUiThread(() -> {
            AppLocale.set(getContext(), locale);
            call.resolve();
        });
    }

    // Only called on WebViews older than the build targets, see OutdatedWebView.
    @PluginMethod
    public void reportOutdatedWebViewStarted(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            OutdatedWebView.markStarted(getContext(), getBridge().getWebView());
            call.resolve();
        });
    }

    @PluginMethod
    public void setSystemBarsBackground(PluginCall call) {
        final int color;
        try {
            color = com.getcapacitor.util.WebColor.parseColor(call.getString("color", "#000000"));
        } catch (IllegalArgumentException error) {
            call.reject("Invalid system bar background color", error);
            return;
        }
        getActivity().runOnUiThread(() -> {
            boolean followSystem = Boolean.TRUE.equals(call.getBoolean("followSystem"));
            StartupBackground.save(getContext(), color, followSystem);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // Android creates the splash window before onCreate can read our cache.
                // Persist the app's brightness without changing the phone's night mode.
                double brightness = 0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color);
                getContext().getSystemService(UiModeManager.class).setApplicationNightMode(followSystem
                    ? UiModeManager.MODE_NIGHT_AUTO
                    : brightness > 127.5 ? UiModeManager.MODE_NIGHT_NO : UiModeManager.MODE_NIGHT_YES);
            }
            StartupBackground.apply(getActivity().getWindow(), color);
            call.resolve();
        });
    }

    @PluginMethod
    public void getPictureInPictureSupport(PluginCall call) {
        JSObject result = new JSObject();
        result.put("supported", supportsPictureInPicture());
        result.put("automaticSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S);
        call.resolve(result);
    }

    @PluginMethod
    public void isLauncherReturnInProgress(PluginCall call) {
        call.resolve(new JSObject().put("inProgress", LauncherActivity.isReturningToApp()));
    }

    @PluginMethod
    public void enterPictureInPicture(PluginCall call) {
        updateAspectRatio(call);
        getActivity().runOnUiThread(() -> {
            if (!supportsPictureInPicture()) {
                call.reject("Picture-in-Picture is not supported on this device");
                return;
            }

            updateSourceRect(call);
            notifyPictureInPictureEntering();
            setPictureInPictureScrollbars(true);
            surface().prepare(pictureInPictureSourceRect);
            surface().showVideoOnly();
            if (getActivity().isFinishing() || getActivity().isDestroyed()) {
                cancelPictureInPictureEntry();
                call.reject("Activity closed before Picture-in-Picture entry");
                return;
            }
            if (getActivity().isInPictureInPictureMode()) {
                call.resolve();
                return;
            }
            try {
                boolean entered = PictureInPicture.enter(
                    getActivity(),
                    pictureInPictureAspectRatio,
                    false,
                    pictureInPictureSourceRect
                );
                if (entered) {
                    call.resolve();
                } else {
                    cancelPictureInPictureEntry();
                    call.reject("Android rejected the Picture-in-Picture request");
                }
            } catch (IllegalStateException error) {
                // The user can leave before the queued native request runs.
                cancelPictureInPictureEntry();
                call.reject("Activity is no longer resumed for Picture-in-Picture entry", error);
            }
        });
    }

    @PluginMethod
    public void setAutoPictureInPicture(PluginCall call) {
        autoPictureInPictureEnabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        updateAspectRatio(call);
        getActivity().runOnUiThread(() -> {
            if (supportsPictureInPicture()) {
                updateSourceRect(call);
                if (!PictureInPicture.configure(
                    getActivity(),
                    pictureInPictureAspectRatio,
                    autoPictureInPictureEnabled && pictureInPictureSourceRect != null,
                    pictureInPictureSourceRect
                )) {
                    call.reject("Android rejected the Picture-in-Picture settings");
                    return;
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void updatePictureInPictureSourceRect(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (supportsPictureInPicture() && !getActivity().isInPictureInPictureMode()) {
                updateSourceRect(call);
                if (!PictureInPicture.configure(getActivity(), pictureInPictureAspectRatio,
                    autoPictureInPictureEnabled && pictureInPictureSourceRect != null, pictureInPictureSourceRect)) {
                    call.reject("Android rejected the Picture-in-Picture settings");
                    return;
                }
            }
            call.resolve();
        });
    }

    private void updateSourceRect(PluginCall call) {
        // Preserve the in-app destination while PiP exits: its mode callback
        // precedes the full-size WebView layout and window focus returning.
        if (getActivity().isInPictureInPictureMode() ||
            (pictureInPictureSurface != null && pictureInPictureSurface.isPrepared())) return;
        JSObject source = call.getObject("sourceRect");
        if (source == null) {
            pictureInPictureSourceRect = null;
            pictureInPictureLayout = null;
            return;
        }
        if (!getActivity().hasWindowFocus()) return;
        double viewportWidth = source.optDouble("viewportWidth", 0);
        double x = source.optDouble("x", Double.NaN);
        double y = source.optDouble("y", Double.NaN);
        double width = source.optDouble("width", 0);
        double height = source.optDouble("height", 0);
        if (!Double.isFinite(viewportWidth) || viewportWidth <= 0 ||
            !Double.isFinite(x) || !Double.isFinite(y) ||
            !Double.isFinite(width) || width <= 0 || !Double.isFinite(height) || height <= 0) return;
        // CSS pixels include the app's UI scale; Android expects window pixels.
        android.webkit.WebView view = getBridge().getWebView();
        double scale = view.getWidth() / viewportWidth;
        int[] location = new int[2];
        view.getLocationInWindow(location);
        Rect rect = new Rect(
            location[0] + (int) Math.round(x * scale),
            location[1] + (int) Math.round(y * scale),
            location[0] + (int) Math.round((x + width) * scale),
            location[1] + (int) Math.round((y + height) * scale)
        );
        if (!rect.isEmpty()) {
            pictureInPictureSourceRect = rect;
            pictureInPictureLayout = call.getObject("layout");
        }
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            call.resolve();
            getActivity().finishAndRemoveTask();
        });
    }

    @PluginMethod
    public void restartApp(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Intent intent = new Intent(getContext(), RestartActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK)
                .putExtra(RestartActivity.EXTRA_PROCESS_ID, android.os.Process.myPid());
            try {
                getActivity().startActivity(intent);
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Unable to restart app", error);
            }
        });
    }

    @PluginMethod
    public void performHapticFeedback(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("ignoreSystemSetting", false))) {
            vibrateIgnoringTouchFeedbackSetting();
            call.resolve();
            return;
        }
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            call.resolve();
        });
    }

    // Android applies its touch feedback setting to short vibrations without a usage,
    // so mark this one as media to follow the media vibration setting instead.
    private void vibrateIgnoringTouchFeedbackSetting() {
        Vibrator vibrator = getContext().getSystemService(Vibrator.class);
        VibrationEffect effect = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            ? VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
            : VibrationEffect.createOneShot(20, VibrationEffect.DEFAULT_AMPLITUDE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_MEDIA));
        } else {
            vibrateWithAudioAttributes(vibrator, effect);
        }
    }

    @SuppressWarnings("deprecation")
    private static void vibrateWithAudioAttributes(Vibrator vibrator, VibrationEffect effect) {
        vibrator.vibrate(effect, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build());
    }

    // The WebView also vibrates on its own when a long press opens a menu.
    @PluginMethod
    public void setHapticFeedbackEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().setHapticFeedbackEnabled(enabled);
            call.resolve();
        });
    }

    @PluginMethod
    public void setIncognitoKeyboard(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            if (getBridge().getWebView() instanceof SubscriptionRefreshWebView) {
                ((SubscriptionRefreshWebView) getBridge().getWebView()).setIncognitoKeyboard(enabled);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getHardwareKeyboardState(PluginCall call) {
        JSObject result = new JSObject();
        result.put("attached", hasHardwareKeyboard());
        call.resolve(result);
    }

    @PluginMethod
    public void getDeviceArchitecture(PluginCall call) {
        JSObject result = new JSObject();
        result.put(
            "architecture",
            Build.SUPPORTED_ABIS.length == 0 ? "" : Build.SUPPORTED_ABIS[0]
        );
        call.resolve(result);
    }

    public boolean hasHardwareKeyboard() {
        InputManager inputManager = (InputManager) getContext()
            .getSystemService(Context.INPUT_SERVICE);
        for (int deviceId : inputManager.getInputDeviceIds()) {
            InputDevice device = inputManager.getInputDevice(deviceId);
            if (isHardwareKeyboardDevice(device)) {
                return true;
            }
        }
        return false;
    }

    static boolean isHardwareKeyboardDevice(InputDevice device) {
        return device != null && isHardwareKeyboardDevice(
            device.isVirtual(),
            device.getKeyboardType()
        );
    }

    static boolean isHardwareKeyboardDevice(boolean virtual, int keyboardType) {
        return !virtual && keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC;
    }

    public void enterAutomaticPictureInPictureIfEnabled() {
        if (
            !autoPictureInPictureEnabled ||
            pictureInPictureSourceRect == null ||
            !supportsPictureInPicture() ||
            getActivity().isInPictureInPictureMode()
        ) {
            return;
        }

        if (Build.VERSION.SDK_INT >= 35) {
            preparePictureInPictureSurface();
            return;
        }
        notifyPictureInPictureEntering();
        preparePictureInPictureSurface();
        // Android 12 to 14 decide after this hint whether automatic entry
        // starts, and the user can deny PiP for the app. Show only the video
        // once onPause confirms the entry, so an ordinary exit keeps the page.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return;
        surface().showVideoOnly();
        boolean entered = false;
        try {
            entered = PictureInPicture.enter(getActivity(), pictureInPictureAspectRatio, false,
                pictureInPictureSourceRect);
        } finally {
            if (!entered) {
                cancelPictureInPictureEntry();
            }
        }
    }

    private PictureInPictureSurface surface() {
        if (pictureInPictureSurface == null) {
            pictureInPictureSurface = new PictureInPictureSurface(getActivity(), getBridge().getWebView());
        }
        return pictureInPictureSurface;
    }

    /**
     * Shows only the video once Android has confirmed automatic entry.
     * onUserLeaveHint has usually notified the renderer and pinned the
     * viewport already, so notify the renderer only when it has not.
     */
    void showPictureInPictureVideoOnly() {
        if (!surface().isPrepared()) {
            notifyPictureInPictureEntering();
            preparePictureInPictureSurface();
        }
        surface().showVideoOnly();
    }

    void preparePictureInPictureSurface() {
        // Pin the live viewport before automatic entry starts resizing it.
        setPictureInPictureScrollbars(true);
        surface().prepare(pictureInPictureSourceRect);
    }

    void notifyPictureInPictureEntering() {
        // Return the renderer layout accepted with the crop. Animations can
        // move the video between that update and Android's entry callback.
        JSObject event = new JSObject().put("active", true).put("transitioning", true)
            .put("layout", pictureInPictureLayout);
        getBridge().triggerWindowJSEvent("opentubex:android-pip", event.toString());
    }

    private void cancelPictureInPictureEntry() {
        surface().clear();
        setPictureInPictureScrollbars(false);
        getBridge().triggerWindowJSEvent("opentubex:android-pip", "{\"active\":false}");
    }

    private void setPictureInPictureScrollbars(boolean active) {
        pictureInPictureScrollbarsHidden = active;
        updatePageScrollbars();
    }

    private void updatePageScrollbars() {
        android.webkit.WebView view = getBridge().getWebView();
        boolean hidden = fullscreenScrollbarsHidden || pictureInPictureScrollbarsHidden;
        if (hidden && !pageScrollbarsHidden) {
            restoreVerticalScrollBar = view.isVerticalScrollBarEnabled();
            restoreHorizontalScrollBar = view.isHorizontalScrollBarEnabled();
            view.setVerticalScrollBarEnabled(false);
            view.setHorizontalScrollBarEnabled(false);
            pageScrollbarsHidden = true;
        } else if (!hidden && pageScrollbarsHidden) {
            view.setVerticalScrollBarEnabled(restoreVerticalScrollBar);
            view.setHorizontalScrollBarEnabled(restoreHorizontalScrollBar);
            pageScrollbarsHidden = false;
        }
        updatePageScrollbarInset();
    }

    void onPictureInPictureModeChanged(boolean active, Runnable notifyRenderer) {
        Runnable complete = () -> {
            setPictureInPictureScrollbars(active);
            notifyRenderer.run();
        };
        if (pictureInPictureSurface != null) pictureInPictureSurface.onModeChanged(active, complete);
        else complete.run();
    }

    private void applyPictureInPictureActions() {
        if (!supportsPictureInPicture() || getActivity().isFinishing() || getActivity().isDestroyed()) return;
        // A rejected update keeps the previous controls until the next playback change.
        PictureInPicture.configure(getActivity(), pictureInPictureAspectRatio,
            autoPictureInPictureEnabled && pictureInPictureSourceRect != null, pictureInPictureSourceRect);
    }

    @Override
    protected void handleOnDestroy() {
        PictureInPictureActions.clearListener(applyPictureInPictureActions);
        if (deviceRotationListener != null) deviceRotationListener.disable();
        if (pictureInPictureSurface != null) pictureInPictureSurface.clear();
        getContext().getSystemService(ConnectivityManager.class).unregisterNetworkCallback(networkStateCallback);
        mainHandler.removeCallbacksAndMessages(null);
        if (roamingTelephonyManager != null) roamingTelephonyManager.listen(roamingListener, PhoneStateListener.LISTEN_NONE);
        getContext().getSystemService(InputManager.class).unregisterInputDeviceListener(gamepadListener);
        super.handleOnDestroy();
    }

    private boolean supportsPictureInPicture() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private void updateAspectRatio(PluginCall call) {
        int width = Math.max(1, call.getInt("width", 16));
        int height = Math.max(1, call.getInt("height", 9));
        double ratio = (double) width / height;

        // Android only accepts PiP aspect ratios between 1:2.39 and 2.39:1.
        if (ratio >= (1.0 / 2.39) && ratio <= 2.39) {
            pictureInPictureAspectRatio = new Rational(width, height);
        }
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private static final class PictureInPicture {
        private PictureInPicture() {}

        static boolean enter(Activity activity, Rational aspectRatio, boolean automatic, Rect sourceRect) {
            return activity.enterPictureInPictureMode(buildParams(aspectRatio, automatic, sourceRect));
        }

        /** @return false when Android rejects the settings, such as when it rate-limits aspect-ratio changes */
        static boolean configure(Activity activity, Rational aspectRatio, boolean automatic, Rect sourceRect) {
            try {
                activity.setPictureInPictureParams(buildParams(aspectRatio, automatic, sourceRect));
                return true;
            } catch (IllegalStateException error) {
                // The activity can close before a queued request runs. It has no
                // Picture-in-Picture settings left to update then.
                return activity.isFinishing() || activity.isDestroyed();
            }
        }

        private static PictureInPictureParams buildParams(
            Rational aspectRatio,
            boolean automatic,
            Rect sourceRect
        ) {
            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                .setAspectRatio(aspectRatio)
                .setSourceRectHint(sourceRect)
                .setActions(PictureInPictureActions.get());

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setAutoEnterEnabled(automatic);
                builder.setSeamlessResizeEnabled(true);
            }

            return builder.build();
        }
    }
}
