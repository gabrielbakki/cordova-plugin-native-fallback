/**
 * Helper functions that simulate the plugin's validation and rendering logic
 * in JavaScript for property-based testability.
 *
 * These functions replicate the native-layer behavior described in the design
 * document so that correctness properties can be verified via fast-check without
 * requiring the Cordova bridge or native runtimes.
 */

const MAX_HTML_SIZE = 524288; // 512 KB

const RETRY_SCRIPT =
  '<script>function retry(){window.location.href=\'app://retry\';}' +
  'window.NativeFallbackRetry=function(){window.location.href=\'app://retry\';};</script>';

/**
 * Resolves the fallback mode from a NativeFallbackMode preference value.
 * Returns "html" only for case-insensitive "html"; all other inputs return "alert".
 *
 * @param {*} preferenceValue - The raw preference value from config.xml
 * @returns {"html"|"alert"}
 */
function resolveMode(preferenceValue) {
  if (typeof preferenceValue === 'string' && preferenceValue.trim().toLowerCase() === 'html') {
    return 'html';
  }
  return 'alert';
}

/**
 * Simulates the setErrorPageHtml validation and storage logic.
 *
 * @param {*} html - The parameter passed to setErrorPageHtml
 * @param {string|null} currentStoredHtml - The currently stored tenant HTML (or null)
 * @returns {{ success: boolean, error?: string, storedHtml: string|null }}
 */
function validateAndStoreHtml(html, currentStoredHtml) {
  // null or undefined
  if (html === null || html === undefined) {
    return {
      success: false,
      error: 'Parameter is required and must be a string',
      storedHtml: currentStoredHtml
    };
  }

  // Non-string type
  if (typeof html !== 'string') {
    return {
      success: false,
      error: 'Expected parameter of type string',
      storedHtml: currentStoredHtml
    };
  }

  // Empty string clears storage
  if (html === '') {
    return {
      success: true,
      storedHtml: null
    };
  }

  // Oversized string
  if (html.length > MAX_HTML_SIZE) {
    return {
      success: false,
      error: 'HTML content exceeds maximum size of 512 KB',
      storedHtml: currentStoredHtml
    };
  }

  // Valid string - store it
  return {
    success: true,
    storedHtml: html
  };
}

/**
 * Simulates the error page rendering logic.
 * When tenant HTML is stored and non-empty, returns the HTML with the retry script appended.
 * When no tenant HTML is stored, returns null to indicate default page should be used.
 *
 * @param {string|null} tenantHtml - The stored tenant HTML (or null if none stored)
 * @returns {string|null} The rendered HTML with retry script, or null for default page
 */
function renderErrorPage(tenantHtml) {
  if (tenantHtml && tenantHtml.length > 0) {
    return tenantHtml + RETRY_SCRIPT;
  }
  return null;
}

/**
 * Determines whether a URL should be intercepted as a retry request.
 * Returns true only for the exact URL "app://retry".
 *
 * @param {string} url - The URL to check
 * @returns {boolean}
 */
function shouldInterceptUrl(url) {
  return url === 'app://retry';
}

/**
 * Simulates Android's `onReceivedError` behavior on FIXED code.
 *
 * In the fixed code, when `isMainFrame === true` and the fallbackMode is "html" or "alert",
 * `handleError()` is called which loads error content into the webView. An explicit `return`
 * statement after `handleError()` prevents execution from continuing, so the parent
 * `SystemWebViewClient.onReceivedError()` is NOT invoked and content remains intact.
 *
 * This helper models the fixed behavior:
 * - If isMainFrame is true: calls handleError (sets webViewContent), then returns immediately.
 *   Parent handler is NOT called, content is NOT overwritten.
 * - If isMainFrame is false: handleError is NOT called, parent handler fires normally
 *
 * @param {object} config
 * @param {string} config.fallbackMode - "html" or "alert"
 * @param {boolean} config.isMainFrame - Whether the error is for the main frame
 * @param {number} config.errorCode - The error code
 * @param {string} config.failingUrl - The failing URL
 * @param {string|null} config.tenantErrorHtml - Stored tenant HTML (or null)
 * @returns {{ webViewContent: string|null, parentHandlerCalled: boolean, handleErrorCalled: boolean }}
 */
function simulateOnReceivedError(config) {
  const { fallbackMode, isMainFrame, errorCode, failingUrl, tenantErrorHtml } = config;

  let webViewContent = null;
  let parentHandlerCalled = false;
  let handleErrorCalled = false;

  if (isMainFrame) {
    // handleError() is called
    handleErrorCalled = true;

    if (fallbackMode === 'html') {
      // showErrorPage loads the error HTML content
      if (tenantErrorHtml && tenantErrorHtml.length > 0) {
        webViewContent = tenantErrorHtml + RETRY_SCRIPT;
      } else {
        webViewContent = 'BUILT_IN_ERROR_PAGE'; // placeholder for the default HTML error page
      }
    } else {
      // showErrorAlert loads a blank dark page + shows dialog
      webViewContent = 'ALERT_BLANK_PAGE';
    }

    // FIX: Explicit `return` after handleError() prevents parent handler from firing.
    // parentHandlerCalled remains false, webViewContent is NOT overwritten.
    parentHandlerCalled = false;
  } else {
    // isMainFrame === false: handleError is NOT called, parent handles sub-resource error
    parentHandlerCalled = true;
  }

  return { webViewContent, parentHandlerCalled, handleErrorCalled };
}

/**
 * Simulates iOS's `didFailProvisionalNavigation` behavior on FIXED code.
 *
 * In the fixed code, after calling `showErrorPage:` or `showErrorAlert:`, the method
 * does NOT forward the error to `originalNavigationDelegate`. The forwarding block
 * has been removed because the plugin always handles the error (either HTML page or alert).
 *
 * This helper models the fixed behavior:
 * - Always calls showErrorPage or showErrorAlert (sets webViewContent)
 * - Does NOT forward to originalNavigationDelegate (content remains intact)
 *
 * Note: iOS `didFailProvisionalNavigation` only fires for main-frame navigation failures,
 * so there is no isMainFrame check needed here.
 *
 * @param {object} config
 * @param {string} config.fallbackMode - "html" or "alert"
 * @param {number} config.errorCode - The error code
 * @param {string} config.failingUrl - The failing URL
 * @param {string|null} config.tenantErrorHtml - Stored tenant HTML (or null)
 * @returns {{ webViewContent: string|null, parentHandlerCalled: boolean, handleErrorCalled: boolean }}
 */
function simulateDidFailProvisionalNavigation(config) {
  const { fallbackMode, errorCode, failingUrl, tenantErrorHtml } = config;

  let webViewContent = null;
  let handleErrorCalled = true; // iOS always handles the error in this delegate method

  if (fallbackMode === 'html') {
    // showErrorPage loads the error HTML content
    if (tenantErrorHtml && tenantErrorHtml.length > 0) {
      webViewContent = tenantErrorHtml + RETRY_SCRIPT;
    } else {
      webViewContent = 'BUILT_IN_ERROR_PAGE';
    }
  } else {
    // showErrorAlert loads blank dark page + shows dialog
    webViewContent = 'ALERT_BLANK_PAGE';
  }

  // FIXED: The forwarding block to originalNavigationDelegate has been removed.
  // The plugin always handles the error, so no forwarding is needed.
  let parentHandlerCalled = false;
  // webViewContent remains intact (not overwritten)

  return { webViewContent, parentHandlerCalled, handleErrorCalled };
}

/**
 * Simulates alert mode dispatch: when fallbackMode is "alert" and an error occurs,
 * the plugin shows a native alert dialog with Connection Error title, a descriptive
 * message, and a Retry button.
 *
 * @param {object} config
 * @param {number} config.errorCode - The error code
 * @param {string} config.failingUrl - The URL that failed
 * @returns {{ dialogShown: boolean, title: string, message: string, retryButton: boolean }}
 */
function simulateAlertMode(config) {
  const { errorCode, failingUrl } = config;
  return {
    dialogShown: true,
    title: 'Connection Error',
    message: `Unable to load the page. Please check your internet connection and try again.`,
    retryButton: true
  };
}

/**
 * Simulates the `app://retry` URL interception and navigation to startUrl.
 * Returns true if the URL was intercepted (i.e., equals "app://retry") and
 * provides the navigation target.
 *
 * @param {string} url - The URL to check
 * @param {string} [startUrl="https://app.example.com"] - The app's start URL
 * @returns {{ intercepted: boolean, navigatedTo: string|null }}
 */
function simulateRetryNavigation(url, startUrl) {
  const target = startUrl || 'https://app.example.com';
  if (url === 'app://retry') {
    return { intercepted: true, navigatedTo: target };
  }
  return { intercepted: false, navigatedTo: null };
}

/**
 * Simulates a non-main-frame (sub-resource) error event.
 * Sub-resource errors should NOT trigger handleError(); they pass through normally.
 *
 * @param {object} config
 * @param {string} config.fallbackMode - "html" or "alert"
 * @param {number} config.errorCode - The error code
 * @param {string} config.failingUrl - The failing URL
 * @returns {{ handleErrorCalled: boolean, parentHandlerCalled: boolean }}
 */
function simulateSubResourceError(config) {
  // Sub-resource errors have isMainFrame = false
  // handleError is NOT called, parent handler takes care of it normally
  return {
    handleErrorCalled: false,
    parentHandlerCalled: true
  };
}

module.exports = {
  MAX_HTML_SIZE,
  RETRY_SCRIPT,
  resolveMode,
  validateAndStoreHtml,
  renderErrorPage,
  shouldInterceptUrl,
  simulateOnReceivedError,
  simulateDidFailProvisionalNavigation,
  simulateAlertMode,
  simulateRetryNavigation,
  simulateSubResourceError
};
