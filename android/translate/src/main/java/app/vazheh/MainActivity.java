package app.vazheh;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.*;
import java.io.*;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1, SAVE = 2, MIC = 3;
    private WebView web;
    private ValueCallback<Uri[]> picking;
    private PermissionRequest micRequest;
    private File pending;
    private OutputStream out;
    private TextToSpeech voice;
    private volatile boolean voiceReady;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        voice = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            public void onInit(int status) { voiceReady = status == TextToSpeech.SUCCESS; }
        });
        web = new WebView(this);
        web.setFitsSystemWindows(true);
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.addJavascriptInterface(new Bridge(), "Android");

        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) {
                return asset(q.getUrl());
            }
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) {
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
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");  // subtitle files have no reliable type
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
        web.evaluateJavascript("!!(window.vazhehBack && window.vazhehBack())", new ValueCallback<String>() {
            public void onReceiveValue(String handled) { if (!"true".equals(handled)) moveTaskToBack(true); }
        });
    }

    // recording is not supported in the background, so it is stopped cleanly
    @Override protected void onStop() {
        web.evaluateJavascript("window.vazhehStop && window.vazhehStop()", null);
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (voice != null) voice.shutdown();
        super.onDestroy();
    }

    private void saveFailed() {
        web.post(new Runnable() { public void run() { web.evaluateJavascript("window.vazhehSaveFailed && window.vazhehSaveFailed()", null); } });
    }

    // the web app is served from the APK's assets under an https address, so microphone and workers are allowed
    private WebResourceResponse asset(Uri url) {
        if (!"https".equals(url.getScheme()) || !HOST.equals(url.getHost())) return null;  // model downloads go to the network
        String path = url.getPath() == null ? "" : url.getPath().replaceFirst("^/+", "");
        if (path.isEmpty()) path = "index.html";
        String type = path.endsWith(".html") ? "text/html" : path.endsWith(".js") || path.endsWith(".mjs") ? "text/javascript"
            : path.endsWith(".css") ? "text/css" : path.endsWith(".wasm") ? "application/wasm" : path.endsWith(".webp") ? "image/webp"
            : path.endsWith(".png") ? "image/png" : path.endsWith(".woff2") ? "font/woff2"
            : path.endsWith(".json") || path.endsWith(".webmanifest") ? "application/json" : "application/octet-stream";
        try {
            if (path.contains("..")) throw new IOException();
            return new WebResourceResponse(type, null, getAssets().open("www/" + path));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", null, 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    // names and signatures match what js/app.js already calls
    private class Bridge {
        // the WebView has no speech output of its own: use the phone's voices
        @JavascriptInterface public boolean speak(String text, String lang) {
            if (!voiceReady) return false;
            Locale locale = Locale.forLanguageTag(lang);
            if (voice.isLanguageAvailable(locale) < TextToSpeech.LANG_AVAILABLE) return false;
            voice.setLanguage(locale);
            return voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, "vazheh") == TextToSpeech.SUCCESS;
        }
        @JavascriptInterface public void stopSpeaking() { if (voiceReady) voice.stop(); }

        @JavascriptInterface public boolean hasModels() { return false; }  // packs are downloaded on first run

        @JavascriptInterface public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() { public void run() {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } });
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
        @JavascriptInterface public void copy(final String text) {
            runOnUiThread(new Runnable() { public void run() {
                ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Vazheh Translate", text));
            } });
        }
        @JavascriptInterface public void share(String text) {
            startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null));
        }
    }
}
