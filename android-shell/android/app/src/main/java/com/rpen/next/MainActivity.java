package com.rpen.next;

import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Android host for the Re:PhiEdit Next web editor.
 *
 * Additions over the plain Capacitor shell:
 *  - RpenNativeSave: writes exports (JSON / RPE / PEZ / video) that the web editor hands to a
 *    blob: download anchor, which a WebView cannot save on its own.
 *  - Window insets: Android 15 draws every app edge-to-edge when it targets API 35. Without
 *    padding the root view the editor's top bar (新建/保存/导出) sits under the status bar and
 *    taps there are swallowed by the system.
 *  - Back button: closes the topmost dialog, otherwise returns to the chart library, and only
 *    exits the app from the library screen.
 */
public class MainActivity extends BridgeActivity {

    private static final String TAG = "RpenNativeSave";
    private static final String DOWNLOAD_FOLDER = "RePhiEditNext";

    private final Map<String, PendingSave> saves = new HashMap<>();

    private static final class PendingSave {
        OutputStream stream;
        String name;
        Uri uri;
        File file;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Must happen before the WebView is configured: targetSdk 35 always draws edge-to-edge
        // on Android 15+, and setDecorFitsSystemWindows(false) makes older releases behave the
        // same way so the inset listener below is the single source of truth.
        configureWindow();
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            configureViewport(webView);
            webView.addJavascriptInterface(new FileBridge(), "RpenNativeSave");
            webView.setDownloadListener(new DownloadBridge(webView));
        }
    }

    /**
     * Keeps the editor below the status bar, navigation bar and display cutout, and above the
     * on-screen keyboard. Padding the content view (rather than the WebView) also paints the
     * reserved strips with the app background instead of leaving them transparent.
     */
    private void configureWindow() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, window.getDecorView());
        // The editor is a dark UI; keep light status/navigation icons even in DayNight mode.
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);

        View content = findViewById(android.R.id.content);
        if (content == null) return;
        content.setBackgroundColor(getColor(R.color.colorPrimaryDark));
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            int left = Math.max(bars.left, cutout.left);
            int top = Math.max(bars.top, cutout.top);
            int right = Math.max(bars.right, cutout.right);
            int bottom = Math.max(Math.max(bars.bottom, cutout.bottom), ime.bottom);
            view.setPadding(left, top, right, bottom);
            // The padding is the app's layout; children must not subtract the insets again.
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(content);
    }

    /**
     * The editor is a desktop UI and declares a 1280px layout width in its viewport meta.
     * Android WebView ignores that (and any other viewport meta) unless wide viewport support is
     * enabled, in which case it scales the page down to fit the screen instead of reflowing it.
     * Capacitor does not enable it, so without this the page lays out at device width and the
     * note timeline collapses to zero height on a phone.
     */
    private void configureViewport(WebView webView) {
        WebSettings settings = webView.getSettings();
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
    }

    @Override
    public void onBackPressed() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){"
                        + "var dialog=document.querySelector('dialog[open]');"
                        + "if(dialog){dialog.close();return 'dialog';}"
                        + "var home=document.getElementById('home');"
                        + "var library=document.getElementById('library');"
                        + "if(home&&library&&home.hidden){library.click();return 'library';}"
                        + "return 'exit';"
                        + "})()",
                value -> {
                    if (value != null && value.contains("exit")) {
                        MainActivity.this.finish();
                    }
                });
    }

    @Override
    public void onDestroy() {
        for (String token : new java.util.ArrayList<>(saves.keySet())) {
            abort(token);
        }
        super.onDestroy();
    }

    /** Fallback for blob:/data: downloads that never produced a clickable anchor. */
    private final class DownloadBridge implements DownloadListener {
        private final WebView webView;

        DownloadBridge(WebView webView) { this.webView = webView; }

        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
            if (url == null) return;
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                String name = URLUtil.guessFileName(url, contentDisposition, mimetype);
                String script = "window.__rpenAndroidDownload&&window.__rpenAndroidDownload("
                        + JSONObject.quote(url) + "," + JSONObject.quote(name) + ")";
                webView.evaluateJavascript(script, null);
                return;
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception error) {
                Log.w(TAG, "No activity for download " + url, error);
                toast("无法打开下载链接");
            }
        }
    }

    private PendingSave openPending(String safeName, String safeMime) throws Exception {
        PendingSave pending = new PendingSave();
        pending.name = safeName;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, safeMime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/" + DOWNLOAD_FOLDER);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    OutputStream raw = getContentResolver().openOutputStream(uri);
                    if (raw != null) {
                        pending.uri = uri;
                        pending.stream = new BufferedOutputStream(raw, 1 << 16);
                        return pending;
                    }
                    getContentResolver().delete(uri, null, null);
                }
                Log.w(TAG, "MediaStore rejected the download row; using the app download folder");
            } catch (Exception error) {
                // Some OEM builds deny RELATIVE_PATH or the Downloads collection; do not lose
                // the export because of it.
                Log.w(TAG, "MediaStore download failed; using the app download folder", error);
            }
        }
        File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), DOWNLOAD_FOLDER);
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建下载目录");
        pending.file = new File(dir, safeName);
        pending.stream = new BufferedOutputStream(new FileOutputStream(pending.file), 1 << 16);
        return pending;
    }

    private final class FileBridge {

        /** Opens a pending download and returns a token, or "!reason". */
        @JavascriptInterface
        public String begin(String name, String mime) {
            try {
                String safeName = sanitizeName(name);
                String safeMime = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
                PendingSave pending = openPending(safeName, safeMime);
                String token = UUID.randomUUID().toString();
                saves.put(token, pending);
                return token;
            } catch (Exception error) {
                Log.e(TAG, "begin failed", error);
                return "!" + describe(error);
            }
        }

        /** Appends one base64 chunk. Returns false when the stream is gone. */
        @JavascriptInterface
        public boolean append(String token, String base64) {
            PendingSave pending = saves.get(token);
            if (pending == null || pending.stream == null) return false;
            try {
                pending.stream.write(Base64.decode(base64, Base64.NO_WRAP));
                return true;
            } catch (Exception error) {
                Log.e(TAG, "append failed", error);
                return false;
            }
        }

        /** Closes the download and returns where it landed, or "!reason". */
        @JavascriptInterface
        public String finish(String token) {
            PendingSave pending = saves.remove(token);
            if (pending == null) return "!保存已取消";
            try {
                pending.stream.flush();
                pending.stream.close();
                String where;
                if (pending.uri != null) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    getContentResolver().update(pending.uri, done, null, null);
                    where = "下载/" + DOWNLOAD_FOLDER + "/" + displayName(pending);
                } else {
                    where = pending.file.getAbsolutePath();
                }
                Log.i(TAG, "saved " + where);
                toast("已保存到 " + where);
                return where;
            } catch (Exception error) {
                Log.e(TAG, "finish failed", error);
                discard(pending);
                return "!" + describe(error);
            }
        }

        /** Drops a pending download. */
        @JavascriptInterface
        public void abort(String token) {
            PendingSave pending = saves.remove(token);
            if (pending == null) return;
            discard(pending);
        }
    }

    /** MediaStore may append " (1)" to a duplicated name; report what actually landed. */
    private String displayName(PendingSave pending) {
        try (Cursor cursor = getContentResolver().query(pending.uri,
                new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception error) {
            Log.w(TAG, "could not read display name", error);
        }
        return pending.name;
    }

    private void abort(String token) {
        PendingSave pending = saves.remove(token);
        if (pending != null) discard(pending);
    }

    private void discard(PendingSave pending) {
        try {
            if (pending.stream != null) pending.stream.close();
        } catch (Exception ignored) {
        }
        try {
            if (pending.uri != null) getContentResolver().delete(pending.uri, null, null);
            else if (pending.file != null) pending.file.delete();
        } catch (Exception ignored) {
        }
    }

    private void toast(String message) {
        runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_LONG).show());
    }

    private static String describe(Exception error) {
        String message = error.getMessage();
        return message == null || message.isEmpty() ? error.getClass().getSimpleName() : message;
    }

    private static String sanitizeName(String name) {
        String value = name == null ? "" : name.trim();
        String extension = "";
        int dot = value.lastIndexOf('.');
        if (dot > 0 && value.length() - dot <= 8) {
            extension = value.substring(dot).replaceAll("[^A-Za-z0-9.]", "");
            value = value.substring(0, dot);
        }
        value = value.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        value = value.replaceAll("[. ]+$", "");
        if (value.isEmpty()) value = "rpe-next-export";
        if (value.length() > 100) value = value.substring(0, 100);
        return value + extension;
    }
}
