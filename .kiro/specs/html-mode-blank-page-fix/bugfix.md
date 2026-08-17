# Bugfix Requirements Document

## Introduction

When `<preference name="NativeFallbackMode" value="html" />` is set in a Cordova project's config.xml, the app displays a blank white page instead of the plugin's built-in HTML error page (dark `#12141c` background, wifi icon, retry button) when a network error occurs. The user expects this mode to work purely through config.xml without calling `setErrorPageHtml()` from JavaScript.

The root cause is that on Android, the parent `SystemWebViewClient.onReceivedError()` is called via `super` after `showErrorPage()` loads the HTML content, which triggers the WebView's default error handling and overwrites the error page with a blank/white page. On iOS, forwarding the `didFailProvisionalNavigation` to the `originalNavigationDelegate` after loading the error page can similarly cause the displayed content to be overwritten.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN `NativeFallbackMode` is set to "html" in config.xml AND a network error occurs on Android THEN the system displays a blank white page instead of the built-in HTML error page because the parent `SystemWebViewClient` error handling (invoked via the superclass) overrides the loaded HTML content

1.2 WHEN `NativeFallbackMode` is set to "html" in config.xml AND a network error occurs on iOS THEN the system displays a blank white page instead of the built-in HTML error page because the `originalNavigationDelegate`'s `didFailProvisionalNavigation` callback is forwarded after the error page is loaded, which may trigger navigation that overwrites the displayed error page

### Expected Behavior (Correct)

2.1 WHEN `NativeFallbackMode` is set to "html" in config.xml AND a network error occurs on Android THEN the system SHALL display the built-in HTML error page (dark background, wifi icon, retry button) without the parent WebViewClient's default error handling overwriting the content

2.2 WHEN `NativeFallbackMode` is set to "html" in config.xml AND a network error occurs on iOS THEN the system SHALL display the built-in HTML error page (dark background, wifi icon, retry button) without the original navigation delegate's error callback overwriting the content

2.3 WHEN `NativeFallbackMode` is set to "html" in config.xml AND no custom HTML has been set via `setErrorPageHtml()` AND a network error occurs THEN the system SHALL display the built-in default HTML error page (dark `#12141c` background, wifi-off icon, "You're offline" label, "Unable to load content" heading, descriptive text, and gradient retry button)

2.4 WHEN the retry button on the HTML error page is tapped THEN the system SHALL navigate back to the app's start URL defined in config.xml

### Unchanged Behavior (Regression Prevention)

3.1 WHEN `NativeFallbackMode` is set to "alert" (or not set, defaulting to "alert") AND a network error occurs THEN the system SHALL CONTINUE TO display the native alert dialog with "Connection Error" title, descriptive message, and "Retry" button

3.2 WHEN `setErrorPageHtml()` has been called from JavaScript with valid HTML AND a network error occurs in "html" mode THEN the system SHALL CONTINUE TO display the tenant-provided HTML error page with the injected retry script

3.3 WHEN the retry button is tapped (in either alert or HTML mode) THEN the system SHALL CONTINUE TO navigate to the app's start URL via the `app://retry` scheme handling

3.4 WHEN the `NativeFallbackMode` preference is not present in config.xml THEN the system SHALL CONTINUE TO default to "alert" mode

3.5 WHEN `setErrorPageHtml()` is called with an empty string THEN the system SHALL CONTINUE TO reset to the built-in default error page on the next network error
