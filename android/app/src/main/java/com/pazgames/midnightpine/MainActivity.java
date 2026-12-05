package com.pazgames.midnightpine;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowInsetsController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String OFFLINE_HOST = "appassets.androidplatform.net";
    private WebView game;
    private String allowedHost;
    private int allowedPort = -1;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        game = new WebView(this);
        game.setBackgroundColor(Color.rgb(7, 16, 24));
        WebSettings settings = game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        game.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                final Uri target = request.getUrl();
                return !"https".equals(target.getScheme())
                    || target.getHost() == null || !target.getHost().equalsIgnoreCase(allowedHost)
                    || target.getPort() != allowedPort;
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame() || OFFLINE_HOST.equals(allowedHost) || isFinishing()) return;
                new AlertDialog.Builder(MainActivity.this).setTitle("Servidor indisponível")
                    .setMessage("Verifique a conexão ou inicie a versão local.")
                    .setPositiveButton("Tentar novamente", (dialog, which) -> view.reload())
                    .setNegativeButton("Jogar localmente", (dialog, which) -> playOffline()).show();
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                final Uri url = request.getUrl();
                if (!OFFLINE_HOST.equals(url.getHost())) return null;
                try {
                    if ("/index.html".equals(url.getPath())) {
                        return new WebResourceResponse("text/html", "UTF-8", getAssets().open("index.html"));
                    }
                    if ("/three.min.js".equals(url.getPath()) || "/infinite.js".equals(url.getPath())) {
                        return new WebResourceResponse("application/javascript", "UTF-8",
                            getAssets().open(url.getPath().substring(1)));
                    }
                } catch (IOException ignored) {
                    // Fall through to the offline response.
                }
                byte[] body = "{\"error\":\"Serviço online indisponível no modo local.\"}".getBytes(StandardCharsets.UTF_8);
                return new WebResourceResponse("application/json", "UTF-8", 404, "Offline",
                    Collections.emptyMap(), new ByteArrayInputStream(body));
            }
        });
        setContentView(game);
        fullscreen();
        chooseMode();
    }

    private void playOffline() {
        allowedHost = OFFLINE_HOST;
        allowedPort = -1;
        game.loadUrl("https://" + OFFLINE_HOST + "/index.html");
    }

    private void chooseMode() {
        new AlertDialog.Builder(this).setTitle("Midnight Pine 1998 · Infinite World 4.0")
            .setItems(new String[]{"Jogar localmente", "Conectar ao servidor web"}, (dialog, item) -> {
                if (item == 0) {
                    playOffline();
                } else {
                    chooseServer();
                }
            }).setOnCancelListener(dialog -> finish()).show();
    }

    private void chooseServer() {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://seu-servico.onrender.com");
        input.setText(getPreferences(MODE_PRIVATE).getString("server", ""));
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Servidor multiplayer")
            .setView(input).setNegativeButton("Voltar", (d, which) -> chooseMode())
            .setPositiveButton("Abrir", null).setOnCancelListener(d -> chooseMode()).create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
            try {
                URI server = URI.create(input.getText().toString().trim());
                if (!"https".equals(server.getScheme()) || server.getHost() == null || server.getUserInfo() != null
                        || server.getQuery() != null || server.getFragment() != null
                        || (server.getPath() != null && !server.getPath().isEmpty() && !"/".equals(server.getPath()))
                        || OFFLINE_HOST.equalsIgnoreCase(server.getHost())) {
                    throw new IllegalArgumentException();
                }
                allowedHost = server.getHost();
                allowedPort = server.getPort();
                String origin = "https://" + allowedHost + (allowedPort < 0 ? "" : ":" + allowedPort);
                getPreferences(MODE_PRIVATE).edit().putString("server", origin).apply();
                game.loadUrl(origin + "/");
                dialog.dismiss();
            } catch (IllegalArgumentException error) {
                input.setError("Informe a origem HTTPS do servidor.");
            }
        }));
        dialog.show();
    }

    private void fullscreen() {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.systemBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        }
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) fullscreen();
    }

    @Override public void onBackPressed() {
        if (allowedHost == null) finish();
        else chooseMode();
    }

    @Override protected void onPause() {
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        game.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        game.onResume();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        fullscreen();
    }
    @Override protected void onDestroy() { game.destroy(); super.onDestroy(); }
}
