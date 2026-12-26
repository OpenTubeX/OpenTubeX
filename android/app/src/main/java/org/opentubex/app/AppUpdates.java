package org.opentubex.app;

import android.content.Context;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Downloads and verifies the APKs that update the app from its GitHub releases or F-Droid repository. */
final class AppUpdates {
    static final String RELEASE_DOWNLOADS = "https://github.com/OpenTubeX/OpenTubeX/releases/download/";
    // The F-Droid repository's stable releases rebuilt for Nightly installations
    static final String PROMOTED_DOWNLOADS = "https://fdroid.opentubex.org/repo/";
    // Above the 225 MiB budget of the largest APK in _scripts/android/apks.py
    static final long MAX_APK_SIZE = 256L * 1024 * 1024;
    // App stores and updaters that install the app keep it updated themselves.
    private static final Set<String> UPDATERS = new HashSet<>(Arrays.asList(
        "org.fdroid.fdroid", "org.fdroid.basic", "com.looker.droidify", "com.machiav3lli.fdroid",
        "dev.imranr.obtainium", "dev.imranr.obtainium.fdroid"));

    private AppUpdates() {}

    static final class VerificationException extends IOException {
        VerificationException(String message) { super(message); }
    }

    /**
     * Whether a URL names an APK of an OpenTubeX release, which redirects to
     * GitHub's storage, or of the OpenTubeX F-Droid repository.
     */
    static boolean isUpdateAsset(String url) {
        if (url == null || !url.endsWith(".apk")) return false;
        if (url.startsWith(RELEASE_DOWNLOADS)) return url.substring(RELEASE_DOWNLOADS.length()).matches("v[\\w.-]+/[\\w.-]+\\.apk");
        return url.startsWith(PROMOTED_DOWNLOADS) && url.substring(PROMOTED_DOWNLOADS.length()).matches("[\\w.-]+\\.apk");
    }

    /** The lowercase hex SHA-256 of a GitHub asset digest such as {@code sha256:ab12…}, or null. */
    static String sha256(String digest) {
        if (digest == null) return null;
        String value = digest.toLowerCase(Locale.ROOT);
        if (value.startsWith("sha256:")) value = value.substring("sha256:".length());
        return value.matches("[0-9a-f]{64}") ? value : null;
    }

    /**
     * Downloads {@code url} to {@code destination} and checks its size and SHA-256 digest.
     * {@code connections} receives the open connection so another thread can disconnect it to cancel.
     */
    static void download(URL url, String expectedSha256, long expectedSize, File destination,
                         Consumer<HttpURLConnection> connections, BooleanSupplier canceled,
                         ProgressListener progress) throws IOException {
        MessageDigest digest;
        try { digest = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException error) { throw new IOException(error); }
        HttpURLConnection connection = (HttpURLConnection) AndroidProxy.openConnection(url);
        connections.accept(connection);
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) throw new IOException("GitHub returned " + status);
            long total = expectedSize > 0 ? expectedSize : connection.getContentLengthLong();
            long downloaded = 0;
            try (InputStream input = connection.getInputStream(); OutputStream output = new FileOutputStream(destination)) {
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (canceled.getAsBoolean()) throw new CanceledException();
                    downloaded += count;
                    if (expectedSize > 0 && downloaded > expectedSize) {
                        throw new VerificationException("The download is larger than the release asset");
                    }
                    digest.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                    progress.onProgress(downloaded, total);
                }
            }
            if (canceled.getAsBoolean()) throw new CanceledException();
            if (expectedSize > 0 && downloaded != expectedSize) throw new IOException("The download ended early");
            if (!MessageDigest.isEqual(hex(digest.digest()).getBytes(StandardCharsets.US_ASCII), expectedSha256.getBytes(StandardCharsets.US_ASCII))) {
                throw new VerificationException("The download does not match the release asset's SHA-256 digest");
            }
        } catch (IOException error) {
            destination.delete();
            // Disconnecting to cancel makes the read fail with an unrelated error.
            if (canceled.getAsBoolean() && !(error instanceof CanceledException)) throw new CanceledException();
            throw error;
        } finally {
            connection.disconnect();
        }
    }

    interface ProgressListener {
        void onProgress(long downloaded, long total);
    }

    static final class StorageException extends IOException {
        StorageException() { super("Not enough free storage for the update"); }
    }

    static final class CanceledException extends IOException {
        CanceledException() { super("The update was canceled"); }
    }

    /**
     * Checks that an APK updates this app: same package, a newer version code,
     * and the signing certificate of the installed app.
     */
    static void verifyPackage(Context context, File apk) throws IOException {
        PackageManager packageManager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo update = packageManager.getPackageArchiveInfo(apk.getPath(), flags);
        PackageInfo installed;
        try { installed = packageManager.getPackageInfo(context.getPackageName(), flags); }
        catch (PackageManager.NameNotFoundException error) { throw new IOException(error); }
        if (update == null) throw new VerificationException("The download is not a valid APK");
        if (!context.getPackageName().equals(update.packageName)) {
            throw new VerificationException("The download is a different app: " + update.packageName);
        }
        if (versionCode(update) <= versionCode(installed)) {
            throw new VerificationException("The download is not newer than the installed version");
        }
        if (!signedLike(installed, update)) {
            throw new VerificationException("The download is not signed with the installed app's certificate");
        }
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }

    /** Whether the update carries every current signer of the installed app, also through key rotation. */
    @SuppressWarnings("deprecation")
    private static boolean signedLike(PackageInfo installed, PackageInfo update) {
        Signature[] current, accepted;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            SigningInfo installedSigning = installed.signingInfo, updateSigning = update.signingInfo;
            if (installedSigning == null || updateSigning == null) return false;
            current = installedSigning.getApkContentsSigners();
            accepted = updateSigning.hasMultipleSigners()
                ? updateSigning.getApkContentsSigners() : updateSigning.getSigningCertificateHistory();
        } else {
            current = installed.signatures;
            accepted = update.signatures;
        }
        if (current == null || current.length == 0 || current[0] == null || accepted == null) return false;
        List<Signature> acceptedSigners = Arrays.asList(accepted);
        for (Signature signer : current) if (!acceptedSigners.contains(signer)) return false;
        return true;
    }

    /**
     * The app store or updater that keeps this app updated, or null when the app
     * can update itself. Android 14 records an update owner, which must confirm
     * updates from other sources.
     */
    static String updater(Context context) {
        PackageManager packageManager = context.getPackageManager();
        String packageName = context.getPackageName();
        String installer;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                InstallSourceInfo source = packageManager.getInstallSourceInfo(packageName);
                String owner = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    ? source.getUpdateOwnerPackageName() : null;
                if (owner != null && !owner.equals(packageName) && launchable(packageManager, owner)) return owner;
                installer = source.getInstallingPackageName();
            } else {
                installer = legacyInstaller(packageManager, packageName);
            }
        } catch (PackageManager.NameNotFoundException error) {
            return null;
        }
        return installer != null && UPDATERS.contains(installer) && launchable(packageManager, installer) ? installer : null;
    }

    @SuppressWarnings("deprecation")
    private static String legacyInstaller(PackageManager packageManager, String packageName) {
        return packageManager.getInstallerPackageName(packageName);
    }

    private static boolean launchable(PackageManager packageManager, String packageName) {
        return packageManager.getLaunchIntentForPackage(packageName) != null ||
            packageManager.getLeanbackLaunchIntentForPackage(packageName) != null;
    }

    /** The lowercase hex SHA-256 of a file, or null when it cannot be read. */
    static String sha256(File file) {
        try (InputStream input = new FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
            return hex(digest.digest());
        } catch (IOException | NoSuchAlgorithmException error) {
            return null;
        }
    }

    static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) value.append(String.format(Locale.ROOT, "%02x", b));
        return value.toString();
    }
}
