package com.example.nativefallback;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaInterface;
import org.apache.cordova.CordovaPlugin;
import org.apache.cordova.CordovaWebView;
import org.apache.cordova.engine.SystemWebViewClient;
import org.apache.cordova.engine.SystemWebViewEngine;
import org.apache.cordova.ConfigXmlParser;

import org.json.JSONArray;
import org.json.JSONException;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.os.Build;
import android.util.Base64;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;

public class NativeFallback extends CordovaPlugin {

    private String startUrl;
    private String fallbackMode = "alert"; // default: "alert", configurable to "html"
    private String tenantErrorHtml = null;
    private static final int MAX_HTML_SIZE = 524288; // 512 KB

    @Override
    public boolean execute(String action, JSONArray args, CallbackContext callbackContext) throws JSONException {
        if ("setErrorPageHtml".equals(action)) {
            if (args.isNull(0)) {
                callbackContext.error("Parameter is required and must be a string");
                return true;
            }

            Object param = args.get(0);
            if (!(param instanceof String)) {
                callbackContext.error("Expected parameter of type string");
                return true;
            }

            String html = (String) param;

            if (html.isEmpty()) {
                tenantErrorHtml = null;
                callbackContext.success();
                return true;
            }

            if (html.length() > MAX_HTML_SIZE) {
                callbackContext.error("HTML content exceeds maximum size of 512 KB");
                return true;
            }

            tenantErrorHtml = html;
            callbackContext.success();
            return true;
        }

        return false;
    }

    @Override
    public void initialize(CordovaInterface cordova, CordovaWebView webView) {
        super.initialize(cordova, webView);

        // Get the start URL from config.xml
        ConfigXmlParser parser = new ConfigXmlParser();
        parser.parse(cordova.getActivity());
        startUrl = parser.getLaunchUrl();

        // Read the preference from config.xml
        String mode = preferences.getString("NativeFallbackMode", "alert");
        if (mode != null && mode.equalsIgnoreCase("html")) {
            fallbackMode = "html";
        }

        if (webView.getEngine() instanceof SystemWebViewEngine) {
            SystemWebViewEngine engine = (SystemWebViewEngine) webView.getEngine();

            WebView androidWebView = (WebView) engine.getView();

            androidWebView.setWebViewClient(new SystemWebViewClient(engine) {

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        String url = request.getUrl().toString();
                        if (url.equals("app://retry")) {
                            String targetUrl = startUrl != null ? startUrl : "about:blank";
                            view.loadUrl(targetUrl);
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @Override
                @SuppressWarnings("deprecation")
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (url.equals("app://retry")) {
                        String targetUrl = startUrl != null ? startUrl : "about:blank";
                        view.loadUrl(targetUrl);
                        return true;
                    }
                    return super.shouldOverrideUrlLoading(view, url);
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        if (request.isForMainFrame()) {
                            String errorMessage = error.getDescription().toString();
                            int errorCode = error.getErrorCode();
                            String failingUrl = request.getUrl().toString();

                            handleError(view, errorCode, errorMessage, failingUrl);
                            return;
                        }
                    }
                }

                @Override
                @SuppressWarnings("deprecation")
                public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                        handleError(view, errorCode, description, failingUrl);
                        return;
                    }
                }
            });
        }
    }

    private void handleError(WebView view, int errorCode, String errorMessage, String failingUrl) {
        if ("html".equals(fallbackMode)) {
            showErrorPage(view, errorCode, errorMessage, failingUrl);
        } else {
            showErrorAlert(view, errorCode, errorMessage, failingUrl);
        }
    }

    private void showErrorAlert(final WebView view, int errorCode, String errorMessage, String failingUrl) {
        // Load blank page to hide the underlying error
        view.loadDataWithBaseURL("about:blank", "<html><body style='background:#12141c;'></body></html>", "text/html", "UTF-8", null);

        final String retryUrl = startUrl != null ? startUrl : failingUrl;

        cordova.getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                new AlertDialog.Builder(cordova.getActivity())
                    .setTitle("Connection Error")
                    .setMessage("Unable to load content. Please check your internet connection and try again.")
                    .setCancelable(false)
                    .setPositiveButton("Retry", new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            view.loadUrl(retryUrl);
                        }
                    })
                    .show();
            }
        });
    }

    private void showErrorPage(WebView view, int errorCode, String errorMessage, String failingUrl) {
        // Task 2.2: If tenant HTML is stored, render it with the retry script
        if (tenantErrorHtml != null && !tenantErrorHtml.isEmpty()) {
            String retryScript = "<script>function retry(){window.location.href='app://retry';}window.NativeFallbackRetry=function(){window.location.href='app://retry';};</script>";
            String renderedHtml = tenantErrorHtml + retryScript;
            view.loadDataWithBaseURL("about:blank", renderedHtml, "text/html", "UTF-8", null);
            return;
        }
        String errorHtml = "<!DOCTYPE html>"
                + "<html lang=\"en\">"
                + "<head>"
                + "<meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, user-scalable=no\">"
                + "<title>Network Error</title>"
                + "<style>"
                + "* { box-sizing: border-box; margin: 0; padding: 0; }"
                + "body {"
                + "  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;"
                + "  background: #12141c;"
                + "  color: #ffffff;"
                + "  height: 100vh;"
                + "  display: flex;"
                + "  flex-direction: column;"
                + "}"
                + ".content {"
                + "  flex: 1;"
                + "  display: flex;"
                + "  flex-direction: column;"
                + "  align-items: center;"
                + "  justify-content: center;"
                + "  padding: 32px;"
                + "  text-align: center;"
                + "}"
                + ".icon-wrap {"
                + "  width: 76px;"
                + "  height: 76px;"
                + "  border-radius: 50%;"
                + "  background: rgba(255, 82, 82, 0.12);"
                + "  display: flex;"
                + "  align-items: center;"
                + "  justify-content: center;"
                + "  margin-bottom: 24px;"
                + "  position: relative;"
                + "}"
                + ".wifi-icon {"
                + "  position: relative;"
                + "  width: 36px;"
                + "  height: 36px;"
                + "}"
                + ".wifi-icon .arc {"
                + "  position: absolute;"
                + "  border: 3px solid transparent;"
                + "  border-top-color: #ff5252;"
                + "  border-radius: 50%;"
                + "  left: 50%;"
                + "  transform: translateX(-50%);"
                + "}"
                + ".wifi-icon .arc1 {"
                + "  width: 34px;"
                + "  height: 34px;"
                + "  top: 4px;"
                + "}"
                + ".wifi-icon .arc2 {"
                + "  width: 22px;"
                + "  height: 22px;"
                + "  top: 10px;"
                + "}"
                + ".wifi-icon .arc3 {"
                + "  width: 12px;"
                + "  height: 12px;"
                + "  top: 16px;"
                + "}"
                + ".wifi-icon .dot {"
                + "  position: absolute;"
                + "  width: 6px;"
                + "  height: 6px;"
                + "  background: #ff5252;"
                + "  border-radius: 50%;"
                + "  bottom: 4px;"
                + "  left: 50%;"
                + "  transform: translateX(-50%);"
                + "}"
                + ".wifi-icon .slash {"
                + "  position: absolute;"
                + "  width: 2px;"
                + "  height: 38px;"
                + "  background: #ff5252;"
                + "  top: -1px;"
                + "  left: 50%;"
                + "  transform: translateX(-50%) rotate(45deg);"
                + "  border-radius: 1px;"
                + "}"
                + "h1 {"
                + "  font-size: 22px;"
                + "  font-weight: 700;"
                + "  margin-bottom: 10px;"
                + "}"
                + ".label {"
                + "  display: inline-block;"
                + "  font-size: 12px;"
                + "  font-weight: 600;"
                + "  letter-spacing: 0.5px;"
                + "  text-transform: uppercase;"
                + "  color: #ff8a8a;"
                + "  background: rgba(255, 82, 82, 0.12);"
                + "  border: 1px solid rgba(255, 82, 82, 0.3);"
                + "  padding: 4px 12px;"
                + "  border-radius: 20px;"
                + "  margin-bottom: 16px;"
                + "}"
                + "p.desc {"
                + "  font-size: 14.5px;"
                + "  color: #a4a8b5;"
                + "  line-height: 1.5;"
                + "  max-width: 320px;"
                + "  margin-bottom: 36px;"
                + "}"
                + ".btn {"
                + "  width: 100%;"
                + "  max-width: 320px;"
                + "  padding: 16px;"
                + "  border: none;"
                + "  border-radius: 30px;"
                + "  font-size: 16px;"
                + "  font-weight: 700;"
                + "  color: #fff;"
                + "  background: linear-gradient(90deg, #2b5fd9, #1aa39a);"
                + "  cursor: pointer;"
                + "  -webkit-tap-highlight-color: transparent;"
                + "}"
                + ".btn:active {"
                + "  opacity: 0.85;"
                + "}"
                + "</style>"
                + "</head>"
                + "<body>"
                + "<div class=\"content\">"
                + "  <div class=\"icon-wrap\">"
                + "    <div class=\"wifi-icon\">"
                + "      <div class=\"arc arc1\"></div>"
                + "      <div class=\"arc arc2\"></div>"
                + "      <div class=\"arc arc3\"></div>"
                + "      <div class=\"dot\"></div>"
                + "      <div class=\"slash\"></div>"
                + "    </div>"
                + "  </div>"
                + "  <span class=\"label\">You're offline</span>"
                + "  <h1>Unable to load content</h1>"
                + "  <p class=\"desc\">It looks like you don't have an internet connection right now. Please check your Wi-Fi or mobile data and try again.</p>"
                + "  <button class=\"btn\" onclick=\"retry()\">Retry</button>"
                + "</div>"
                + "<script>"
                + "function retry() {"
                + "  window.location.href = 'app://retry';"
                + "}"
                + "</script>"
                + "</body>"
                + "</html>";

        view.loadDataWithBaseURL("about:blank", errorHtml, "text/html", "UTF-8", null);
    }
}
