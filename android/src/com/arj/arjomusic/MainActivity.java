package com.arj.arjomusic;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.widget.Toast;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

/**
 * ARJO Music Android shell by A.R.J.
 *
 * Hardened shell: predictive back, WebView lifecycle teardown,
 * file-chooser callback closed exactly once, state-restore fallback,
 * runtime-only assets. No internet permission: playback is fully offline
 * from the user's own imported files.
 *
 * Background playback honesty: this shell deliberately does not forward
 * onPause() to the WebView, so audio can continue while the app is in the
 * background for as long as Android keeps the process alive. There is no
 * foreground media service or native MediaSession in this version, so the
 * system may still pause/stop playback and there are no lock-screen
 * controls. This limit is stated in the in-app guide and release notes.
 */
public class MainActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> fileCb;
    private OnBackInvokedCallback backCb;
    private String pendingSaveText;
    private static final int REQ_FILE = 42;
    private static final int REQ_SAVE = 43;
    private static final int MAX_SAVE_CHARS = 40 * 1024 * 1024;
    private static int rendererCrashes = 0;
    private static long rendererCrashWindowStart = 0;

    /**
     * Export bridge: Android WebView cannot download blob: URLs, so the
     * app's own page hands export text here and Android's system save
     * dialog (ACTION_CREATE_DOCUMENT) writes it where the user chooses.
     * Only the bundled asset page can run script in this WebView (external
     * links open in the browser), and every value is validated anyway.
     */
    public class SaveBridge {
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(new Runnable() {
                @Override public void run() { finish(); }
            });
        }
        @JavascriptInterface
        public void saveText(final String name, final String mime, final String text) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (text == null || text.length() > MAX_SAVE_CHARS) {
                        Toast.makeText(MainActivity.this, "Export is too large to save",
                                Toast.LENGTH_LONG).show();
                        return;
                    }
                    String safeName = (name == null ? "arjo-music-export.txt" : name)
                            .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
                    String ext = "";
                    int dot = safeName.lastIndexOf('.');
                    if (safeName.toLowerCase().endsWith(".arjo-playlist.json")) {
                        ext = ".arjo-playlist.json";
                    } else if (dot > 0 && dot < safeName.length() - 1) {
                        ext = safeName.substring(dot);
                    }
                    if (safeName.isEmpty() || dot == 0) {
                        safeName = "arjo-music-export" + (ext.isEmpty() ? ".txt" : ext);
                    }
                    /* Truncate the stem, never the extension, so a long
                       playlist name still re-imports as JSON/M3U. */
                    if (safeName.length() > 120) {
                        safeName = safeName.substring(0, Math.max(1, 120 - ext.length())) + ext;
                    }
                    String safeMime = "application/json".equals(mime) ? mime
                            : "audio/x-mpegurl".equals(mime) ? mime : "text/plain";
                    if (pendingSaveText != null) {
                        Toast.makeText(MainActivity.this,
                                "Finish the current save first",
                                Toast.LENGTH_LONG).show();
                        return;
                    }
                    pendingSaveText = text;
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType(safeMime);
                    intent.putExtra(Intent.EXTRA_TITLE, safeName);
                    try {
                        startActivityForResult(intent, REQ_SAVE);
                    } catch (Exception e) {
                        pendingSaveText = null;
                        Toast.makeText(MainActivity.this, "No app available to save the file",
                                Toast.LENGTH_LONG).show();
                    }
                }
            });
        }
    }

    private void closeFileCb(Uri[] value) {
        if (fileCb != null) {
            ValueCallback<Uri[]> cb = fileCb;
            fileCb = null;
            cb.onReceiveValue(value);
        }
    }

    private boolean backPending;
    private int backGeneration;
    private AlertDialog exitDialog;

    /* Back law (2026-12-17): ask the page first. It shows Stay/Exit at
       the root and Discard/Keep editing for a dirty form, and only
       returns "back" for an ordinary internal history step. If the page
       cannot answer, never exit silently: confirm natively. */
    private void handleBack() {
        if (web == null) { finish(); return; }
        if (backPending) return;
        backPending = true;
        final int generation = ++backGeneration;
        /* A hung WebView must never make Back permanently dead. */
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override public void run() {
                if (backPending && generation == backGeneration) {
                    backPending = false;
                    backGeneration++; /* C2: late JS callback is stale */
                    if (web != null) showExitDialog();
                }
            }
        }, 3000);
        web.evaluateJavascript(
            "window.__arjBack ? window.__arjBack() : null",
            new ValueCallback<String>() {
                @Override public void onReceiveValue(String value) {
                    if (generation != backGeneration) return;
                    backPending = false;
                    backGeneration++; /* C2: timeout must not fire after */
                    if (web == null) return;
                    if ("\"handled\"".equals(value)) return;
                    if (web.canGoBack()) { web.goBack(); return; }
                    if ("\"back\"".equals(value)) {
                        web.evaluateJavascript(
                            "window.__arjRootExit && window.__arjRootExit()", null);
                    } else {
                        showExitDialog();
                    }
                }
            });
    }

    private void showExitDialog() {
        /* A hung renderer can re-trigger Back: never stack exit dialogs. */
        if (exitDialog != null && exitDialog.isShowing()) return;
        exitDialog = new AlertDialog.Builder(this)
            .setTitle("Exit ARJO Music?")
            .setMessage("Exit ARJO Music?")
            .setNegativeButton("Stay", null)
            .setPositiveButton("Exit", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) { finish(); }
            })
            .setOnDismissListener(new DialogInterface.OnDismissListener() {
                @Override public void onDismiss(DialogInterface d) { exitDialog = null; }
            })
            .show();
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(10, 10, 14));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        // Bundled assets stay reachable; arbitrary file:// paths do not.
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(true);
        web.addJavascriptInterface(new SaveBridge(), "ArjoNativeSave");
        web.setDownloadListener(new DownloadListener() {
            @Override public void onDownloadStart(String url, String ua, String cd,
                                                  String mime, long len) {
                Toast.makeText(MainActivity.this,
                        "Use Export inside ARJO Music to save a file",
                        Toast.LENGTH_LONG).show();
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView v,
                    android.webkit.RenderProcessGoneDetail detail) {
                /* Recreate instead of letting the renderer crash kill us. */
                /* B5: a Back evaluation in flight against the dead
                   renderer must not leave backPending stuck or let its
                   late callback/timeout act on the recreated page. */
                backPending = false;
                backGeneration++;
                if (exitDialog != null) { exitDialog.dismiss(); exitDialog = null; }
                closeFileCb(null);
                pendingSaveText = null;
                if (web != null) {
                    ViewGroup parent = (ViewGroup) web.getParent();
                    if (parent != null) parent.removeView(web);
                    web.destroy();
                }
                web = null;
                long now = System.currentTimeMillis();
                if (now - rendererCrashWindowStart > 60000) {
                    rendererCrashWindowStart = now; rendererCrashes = 0;
                }
                if (++rendererCrashes > 3) {
                    Toast.makeText(MainActivity.this,
                            "ARJO Music stopped after repeated display errors. Please reopen it.",
                            Toast.LENGTH_LONG).show();
                    finish();
                    return true;
                }
                recreate();
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("file:///android_asset/")) return false;
                // Only ordinary web links leave the app (in the browser);
                // every other scheme (file:, data:, intent:, javascript:)
                // is blocked so imported content can never navigate away.
                if (u.startsWith("https://") || u.startsWith("http://")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u))); }
                    catch (Exception e) { /* no handler; stay in app */ }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb,
                                                       FileChooserParams p) {
                closeFileCb(null);
                fileCb = cb;
                try {
                    Intent intent = p.createIntent();
                    if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(intent, REQ_FILE);
                } catch (Exception e) {
                    closeFileCb(null);
                    return false;
                }
                return true;
            }
        });
        setContentView(web);
        if (Build.VERSION.SDK_INT >= 33) {
            backCb = new OnBackInvokedCallback() {
                @Override public void onBackInvoked() { handleBack(); }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCb);
        }
        WebBackForwardList restored = (b != null) ? web.restoreState(b) : null;
        if (restored == null || web.getUrl() == null) {
            web.loadUrl("file:///android_asset/index.html");
        }
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE) {
            closeFileCb(WebChromeClient.FileChooserParams.parseResult(res, data));
        } else if (req == REQ_SAVE) {
            final String text = pendingSaveText;
            pendingSaveText = null;
            if (res != RESULT_OK || data == null || data.getData() == null || text == null) {
                if (text != null) {
                    Toast.makeText(this, "Export cancelled", Toast.LENGTH_SHORT).show();
                } else if (res == RESULT_OK) {
                    Toast.makeText(this,
                            "Export was interrupted; please export again",
                            Toast.LENGTH_LONG).show();
                }
                return;
            }
            final Uri target = data.getData();
            /* Write off the UI thread: a full backup can be tens of MB
               and a slow provider must not jank or ANR the app. */
            new Thread(new Runnable() {
                @Override public void run() {
                    boolean ok = false;
                    OutputStream out = null;
                    try {
                        out = getContentResolver().openOutputStream(target, "wt");
                        if (out == null) throw new IllegalStateException("no output stream");
                        out.write(text.getBytes(StandardCharsets.UTF_8));
                        out.flush();
                        ok = true;
                    } catch (Exception e) {
                        ok = false;
                    } finally {
                        if (out != null) {
                            try { out.close(); } catch (Exception ignored) { }
                        }
                    }
                    final boolean saved = ok;
                    runOnUiThread(new Runnable() {
                        @Override public void run() {
                            Toast.makeText(MainActivity.this,
                                    saved ? "File saved" : "Could not save the file",
                                    saved ? Toast.LENGTH_SHORT : Toast.LENGTH_LONG).show();
                        }
                    });
                }
            }).start();
        }
    }

    @Override public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK && Build.VERSION.SDK_INT < 33) {
            handleBack();
            return true;
        }
        return super.onKeyDown(code, e);
    }

    @Override protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        if (web != null) web.saveState(b);
    }

    @Override protected void onPause() {
        // Deliberately not forwarded to the WebView: forwarding onPause()
        // would halt media playback whenever the app leaves the foreground.
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onDestroy() {
        if (exitDialog != null) { exitDialog.dismiss(); exitDialog = null; }
        closeFileCb(null);
        if (backCb != null && Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCb);
            backCb = null;
        }
        pendingSaveText = null;
        if (web != null) {
            web.removeJavascriptInterface("ArjoNativeSave");
            web.setDownloadListener(null);
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) parent.removeView(web);
            web.stopLoading();
            web.setWebChromeClient(null);
            web.setWebViewClient(null);
            web.clearHistory();
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
