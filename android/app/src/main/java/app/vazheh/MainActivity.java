package app.vazheh;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.*;
import androidx.webkit.WebViewAssetLoader;
import java.io.*;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1, SAVE = 2, MIC = 3;
    private WebView web;
    private ValueCallback<Uri[]> picking;
    private PermissionRequest micRequest;
    private File pending;
    private OutputStream out;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setFitsSystemWindows(true);
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.addJavascriptInterface(new Bridge(), "Android");

        WebViewAssetLoader.AssetsPathHandler assets = new WebViewAssetLoader.AssetsPathHandler(this);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder().addPathHandler("/", path -> {
            if (path.isEmpty()) path = "index.html";
            WebResourceResponse r = assets.handle("www/" + path);
            if (r == null) return null;
            if (path.endsWith(".js") || path.endsWith(".mjs")) r.setMimeType("text/javascript");
            else if (path.endsWith(".wasm")) r.setMimeType("application/wasm");
            return r;
        }).build();

        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) {
                return loader.shouldInterceptRequest(q.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) {
                if (HOST.equals(q.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, q.getUrl())); } catch (ActivityNotFoundException ignored) {}
                return true;  // other sites never run inside the app, where the bridge is
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                boolean audioOnly = request.getResources().length == 1
                    && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(request.getResources()[0]);
                if (!HOST.equals(request.getOrigin().getHost()) || !audioOnly) { request.deny(); return; }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.getResources()); return;
                }
                micRequest = request;
                requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC);
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picking != null) picking.onReceiveValue(null);
                picking = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "audio/*", "video/*" });
                try { startActivityForResult(i, PICK); }
                catch (ActivityNotFoundException e) { picking = null; return false; }
                return true;
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code != MIC || micRequest == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) micRequest.grant(micRequest.getResources());
        else micRequest.deny();
        micRequest = null;
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == PICK && picking != null) {
            picking.onReceiveValue(uri == null ? null : new Uri[] { uri });
            picking = null;
        } else if (code == SAVE && pending != null) {
            if (uri != null) {
                try (InputStream in = new FileInputStream(pending); OutputStream to = getContentResolver().openOutputStream(uri)) {
                    byte[] buffer = new byte[65536];
                    for (int n; (n = in.read(buffer)) > 0; ) to.write(buffer, 0, n);
                } catch (Exception e) { saveFailed(); }
            }
            pending.delete();
        }
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.vazhehBack && window.vazhehBack())", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    // recording is not supported in the background, so it is stopped cleanly
    @Override protected void onStop() {
        web.evaluateJavascript("window.vazhehStop && window.vazhehStop()", null);
        super.onStop();
    }

    private void saveFailed() { web.post(() -> web.evaluateJavascript("window.vazhehSaveFailed && window.vazhehSaveFailed()", null)); }

    // names and signatures match what js/app.js already calls
    private class Bridge {
        @JavascriptInterface public boolean hasModels() { return false; }  // packs are downloaded on first run

        @JavascriptInterface public void keepAwake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        @JavascriptInterface public void saveBegin() {
            try { pending = File.createTempFile("export", null, getCacheDir()); out = new FileOutputStream(pending); }
            catch (IOException e) { out = null; }
        }
        @JavascriptInterface public void saveChunk(String base64) {
            try { if (out != null) out.write(Base64.decode(base64, Base64.DEFAULT)); }
            catch (IOException e) { out = null; }
        }
        @JavascriptInterface public void saveEnd(String name, String mime) {
            try {
                if (out == null) { saveFailed(); return; }
                out.close();
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime.isEmpty() ? "application/octet-stream" : mime).putExtra(Intent.EXTRA_TITLE, name), SAVE);
            } catch (Exception e) { saveFailed(); }
        }
        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE))
                .setPrimaryClip(ClipData.newPlainText("Vazheh", text)));
        }
        @JavascriptInterface public void share(String text) {
            startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null));
        }
    }
}
