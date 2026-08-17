# HTML Mode Blank Page Fix - Bugfix Design

## Overview

When `NativeFallbackMode` is set to "html" and a network error occurs, the plugin correctly calls `showErrorPage()` to load error HTML into the WebView. However, the error page is immediately overwritten by subsequent error handling in the platform's parent/delegate layer — on Android by `super.onReceivedError()` triggering WebView's default error handling, and on iOS by forwarding `didFailProvisionalNavigation` to the `originalNavigationDelegate`. The fix suppresses these downstream handlers when the plugin has already handled the error in "html" or "alert" mode.

## Glossary

- **Bug_Condition (C)**: A network error occurs while the plugin is configured in "html" mode (or "alert" mode), and the parent/delegate error handling overwrites the plugin's displayed content
- **Property (P)**: After `handleError()` executes, the displayed error page (HTML or alert) remains visible without being overwritten by platform default error handling
- **Preservation**: All existing behaviors for sub-resource errors, `shouldOverrideUrlLoading`, `decidePolicyForNavigationAction`, `setErrorPageHtml()`, retry via `app://retry`, and default "alert" mode must remain unchanged
- **handleError()**: The method in `NativeFallback.java` that dispatches to `showErrorPage()` or `showErrorAlert()` based on `fallbackMode`
- **showErrorPage()**: The method that loads the built-in (or tenant-provided) HTML error page into the WebView
- **originalNavigationDelegate**: The iOS WKNavigationDelegate (Cordova's CDVWebViewEngine delegate) that the plugin intercepts and forwards to for unhandled events
- **SystemWebViewClient**: Android's Cordova WebView client whose `onReceivedError()` triggers default WebView error page behavior

## Bug Details

### Bug Condition

The bug manifests when a main-frame navigation error occurs while the plugin is active and `NativeFallbackMode` is "html" (or "alert"). The plugin calls `handleError()` which loads content into the WebView, but then the error callback continues to propagate to the parent class (Android) or original delegate (iOS), which overwrites the just-loaded content.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type { platform: "android" | "ios", errorEvent: NavigationError, fallbackMode: string }
  OUTPUT: boolean
  
  RETURN input.errorEvent.isMainFrame == true
         AND input.fallbackMode IN ["html", "alert"]
         AND pluginHandledError(input.errorEvent) == true
         AND parentHandlerOverwritesContent(input.platform) == true
END FUNCTION
```

On Android, `parentHandlerOverwritesContent` is true because `super.onReceivedError()` is implicitly called (current code does not explicitly call it, but inheriting from `SystemWebViewClient` means the parent's behavior may still fire through the callback chain). On iOS, it is true because `didFailProvisionalNavigation` is explicitly forwarded to `originalNavigationDelegate` after `showErrorPage`/`showErrorAlert` has already loaded content.

### Examples

- **Android, HTML mode**: User is offline, navigates to app → `onReceivedError` fires → `handleError()` calls `showErrorPage()` which loads HTML → parent `SystemWebViewClient.onReceivedError()` fires WebView's default "webpage not available" behavior → **blank white page shown**
- **Android, Alert mode**: User is offline → `handleError()` calls `showErrorAlert()` which loads blank page + shows dialog → parent handler may interfere with the blank page background → **potential flicker or overwrite**
- **iOS, HTML mode**: User is offline → `didFailProvisionalNavigation` fires → `showErrorPage` loads HTML into WKWebView → `originalNavigationDelegate.didFailProvisionalNavigation` is forwarded → Cordova's default delegate may trigger navigation or clear the webview → **blank white page shown**
- **iOS, Alert mode**: Same as above but with `showErrorAlert` → forwarding to original delegate may dismiss or overwrite the blank background page
- **Sub-resource error (non-main-frame)**: An image fails to load → `request.isForMainFrame()` is false → `handleError()` is NOT called → no bug (Android only; iOS `didFailProvisionalNavigation` only fires for main frame)

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Alert mode native dialog display must continue to work when `NativeFallbackMode` is "alert" or unset
- `setErrorPageHtml()` API must continue to accept and store tenant HTML, and display it on next error
- Retry button navigation via `app://retry` scheme must continue to reload the start URL
- `shouldOverrideUrlLoading` / `decidePolicyForNavigationAction` interception of `app://retry` must remain
- Sub-resource error handling (non-main-frame) on Android must remain unaffected (already filtered by `isForMainFrame()`)
- Default fallback mode must remain "alert" when preference is not set
- `setErrorPageHtml("")` must reset to built-in default error page

**Scope:**
All inputs that do NOT involve the plugin's `onReceivedError` (Android) or `didFailProvisionalNavigation` (iOS) error handling path should be completely unaffected by this fix. This includes:
- Normal page loads that succeed
- Sub-resource load failures
- URL override/interception logic
- Plugin JavaScript API calls (`setErrorPageHtml`)
- Any other WKNavigationDelegate methods forwarded to the original delegate

## Hypothesized Root Cause

Based on the bug description and code analysis, the confirmed root causes are:

1. **Android - Implicit super call propagation**: The `onReceivedError(WebView, WebResourceRequest, WebResourceError)` override in the anonymous `SystemWebViewClient` subclass does not call `super.onReceivedError()` explicitly in the current code. However, the deprecated `onReceivedError(WebView, int, String, String)` override also does not call super. The issue may be that `SystemWebViewClient` itself has behavior in its `onReceivedError` that gets triggered through the WebView's internal callback mechanism. Since the class extends `SystemWebViewClient`, the parent class's error handling logic (which may call `clearView()` or load its own error page) could be invoked. The fix is to ensure `super.onReceivedError()` is definitively NOT called when the plugin handles the error.

2. **iOS - Explicit forwarding after content load**: In `didFailProvisionalNavigation`, after calling `showErrorPage:` or `showErrorAlert:`, the code unconditionally forwards the event to `originalNavigationDelegate`:
   ```objc
   if ([self.originalNavigationDelegate respondsToSelector:@selector(webView:didFailProvisionalNavigation:withError:)]) {
       [self.originalNavigationDelegate webView:webView didFailProvisionalNavigation:navigation withError:error];
   }
   ```
   Cordova's original navigation delegate (`CDVWebViewEngine`) may respond by attempting its own error recovery or navigation, overwriting the just-loaded error page.

3. **Timing**: Both platforms load HTML content asynchronously. The parent/delegate handler fires after the load is initiated but before it completes rendering, making the overwrite race condition nearly deterministic (parent always wins because it fires synchronously after the plugin's async load call).

## Correctness Properties

Property 1: Bug Condition - Error Page Remains Visible After Plugin Handles Error

_For any_ main-frame navigation error where the plugin is configured in "html" mode and `handleError()` (Android) or `showErrorPage:`/`showErrorAlert:` (iOS) has been called, the fixed code SHALL NOT propagate the error event to the parent class (Android `super.onReceivedError()`) or original delegate (iOS `originalNavigationDelegate.didFailProvisionalNavigation`), ensuring the plugin's loaded error content remains displayed without being overwritten.

**Validates: Requirements 2.1, 2.2, 2.3**

Property 2: Preservation - Non-Error Handling Behaviors Unchanged

_For any_ input that does NOT trigger the plugin's main-frame error handling path (successful navigations, sub-resource errors, URL overrides, JavaScript API calls, alert mode dialog display, retry navigation), the fixed code SHALL produce exactly the same behavior as the original code, preserving all existing functionality including alert dialogs, retry navigation, tenant HTML rendering, and delegate forwarding for non-error events.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

## Fix Implementation

### Changes Required

Assuming our root cause analysis is correct:

**File**: `plugin/src/android/NativeFallback.java`

**Function**: `onReceivedError(WebView, WebResourceRequest, WebResourceError)` (API 23+)

**Specific Changes**:
1. **Remove implicit super propagation**: After `handleError()` is called for a main-frame error, explicitly `return` without calling `super.onReceivedError(view, request, error)`. This prevents `SystemWebViewClient`'s parent implementation from triggering default error page behavior.
2. **Guard with early return**: After the `if (request.isForMainFrame())` block calls `handleError()`, add a `return` statement so execution does not fall through to any implicit super call.

**Function**: `onReceivedError(WebView, int, String, String)` (deprecated, pre-API 23)

**Specific Changes**:
3. **Same pattern for deprecated callback**: After `handleError()` is called, add `return` to prevent any super call. Add explicit `super.onReceivedError(view, errorCode, description, failingUrl)` only in the `else` branch (when API >= M, meaning this deprecated callback should delegate to parent for non-main-frame handling).

---

**File**: `plugin/src/ios/NativeFallback.m`

**Function**: `webView:didFailProvisionalNavigation:withError:`

**Specific Changes**:
4. **Do NOT forward to originalNavigationDelegate after handling**: Remove or conditionally skip the forwarding block that calls `[self.originalNavigationDelegate webView:webView didFailProvisionalNavigation:navigation withError:error]`. Since the plugin always handles the error (either via HTML page or alert), the forwarding should be suppressed entirely in this method.
5. **Alternative - conditional forwarding**: If there are cases where the plugin might NOT handle the error (future extensibility), wrap the forwarding in a condition: only forward if the plugin did not handle the error. For the current implementation where the plugin always handles it, simply remove the forwarding.

### Summary of Changes

| Platform | File | Change |
|----------|------|--------|
| Android | `NativeFallback.java` | Add explicit `return` after `handleError()` in both `onReceivedError` overrides to prevent super call |
| iOS | `NativeFallback.m` | Remove the `originalNavigationDelegate` forwarding in `didFailProvisionalNavigation` since the plugin always handles the error |

## Testing Strategy

### Validation Approach

The testing strategy follows a two-phase approach: first, surface counterexamples that demonstrate the bug on unfixed code, then verify the fix works correctly and preserves existing behavior.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Write tests that simulate network error callbacks and verify the WebView content is not overwritten after the plugin handles the error. Run these tests on the UNFIXED code to observe failures.

**Test Cases**:
1. **Android HTML Mode Test**: Simulate `onReceivedError` with a main-frame request in HTML mode → verify `showErrorPage` content persists (will fail on unfixed code because super overwrites it)
2. **Android Alert Mode Test**: Simulate `onReceivedError` with a main-frame request in alert mode → verify blank background page persists (will fail on unfixed code)
3. **iOS HTML Mode Test**: Simulate `didFailProvisionalNavigation` in HTML mode → verify `showErrorPage` content persists after delegate method returns (will fail on unfixed code because originalNavigationDelegate is forwarded to)
4. **iOS Alert Mode Test**: Simulate `didFailProvisionalNavigation` in alert mode → verify blank background + alert persists (will fail on unfixed code)

**Expected Counterexamples**:
- WebView content is blank/white after error handling completes
- Possible causes: super call overwriting content (Android), delegate forwarding triggering Cordova's own error handling (iOS)

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := handleErrorFixed(input)
  ASSERT webViewContent(result) == expectedErrorPage(input.fallbackMode, input.tenantHtml)
  ASSERT parentHandlerNotCalled(result) == true
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT originalBehavior(input) == fixedBehavior(input)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many test cases automatically across the input domain (different error codes, URLs, modes)
- It catches edge cases that manual unit tests might miss (e.g., unusual error code + mode combinations)
- It provides strong guarantees that behavior is unchanged for all non-buggy inputs

**Test Plan**: Observe behavior on UNFIXED code first for alert mode, sub-resource errors, retry navigation, and `setErrorPageHtml` API, then write property-based tests capturing that behavior.

**Test Cases**:
1. **Alert Mode Preservation**: Verify that alert mode continues to show native dialog with correct title/message/retry on unfixed code, then ensure same behavior after fix
2. **Retry Navigation Preservation**: Verify that `app://retry` URL interception loads the start URL on both platforms
3. **setErrorPageHtml Preservation**: Verify that calling `setErrorPageHtml()` stores HTML and renders it with retry script on next error
4. **Sub-resource Error Preservation (Android)**: Verify that non-main-frame errors do not trigger `handleError()` and pass through to parent normally

### Unit Tests

- Test that `onReceivedError` (Android) does not call super when `isForMainFrame()` is true
- Test that `didFailProvisionalNavigation` (iOS) does not forward to `originalNavigationDelegate`
- Test that `handleError()` correctly dispatches to `showErrorPage` vs `showErrorAlert` based on mode
- Test edge cases: null `startUrl`, empty `tenantErrorHtml`, error codes at boundary values

### Property-Based Tests

- Generate random error scenarios (varying error codes, URLs, modes) and verify the correct error page is displayed without overwrite
- Generate random non-error inputs (successful navigations, API calls) and verify behavior is identical pre- and post-fix
- Generate random `setErrorPageHtml` inputs and verify tenant HTML rendering with retry script injection remains correct

### Integration Tests

- Test full error flow on Android: network error → error page displayed → retry button works → app reloads
- Test full error flow on iOS: network error → error page displayed → retry button works → app reloads
- Test mode switching: verify "alert" mode still works correctly after fix is applied
- Test tenant HTML flow: `setErrorPageHtml()` → network error → tenant page shown with retry functionality
