# Implementation Plan

## Overview

Fix the HTML mode blank page bug where the plugin's error page is overwritten by parent/delegate error handling after `handleError()` executes. The fix adds explicit `return` statements on Android and removes the `originalNavigationDelegate` forwarding on iOS.

## Tasks

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Error Page Overwritten After Plugin Handles Error
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the parent/delegate handler overwrites the error page
  - **Scoped PBT Approach**: Scope the property to main-frame error events in "html" or "alert" mode (the concrete failing case)
  - Add helpers to `plugin/tests/helpers.js` that simulate the error handling flow:
    - `simulateOnReceivedError(config)` - simulates Android `onReceivedError` behavior: calls `handleError()` then checks if parent `super.onReceivedError()` is also invoked (unfixed code: no explicit `return` after `handleError()`, so parent handler fires)
    - `simulateDidFailProvisionalNavigation(config)` - simulates iOS `didFailProvisionalNavigation` behavior: calls `showErrorPage`/`showErrorAlert` then checks if `originalNavigationDelegate` forwarding occurs (unfixed code: always forwards)
  - Create `plugin/tests/errorPageOverwrite.property.test.js` with fast-check property:
    - Generate inputs: `{ platform: "android"|"ios", fallbackMode: "html"|"alert", isMainFrame: true, errorCode: fc.integer(), failingUrl: fc.webUrl() }`
    - For all inputs where `isMainFrame === true` AND `fallbackMode` is "html" or "alert":
      - Assert that after `handleError()` executes, `parentHandlerCalled` is `false`
      - Assert that `webViewContent` equals the expected error page (not blank/overwritten)
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS because unfixed code allows parent/delegate to overwrite the error page (Android: no `return` after `handleError()`, iOS: unconditional forwarding to `originalNavigationDelegate`)
  - Document counterexamples found (e.g., "onReceivedError with isMainFrame=true in html mode: parentHandlerCalled=true, content overwritten")
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Non-Error Path Behaviors Unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Add helpers to `plugin/tests/helpers.js` that simulate preserved behaviors:
    - `simulateAlertMode(config)` - simulates alert mode dispatch returning alert dialog data
    - `simulateRetryNavigation(url)` - simulates `app://retry` interception and navigation to startUrl
    - `simulateSubResourceError(config)` - simulates non-main-frame error (should NOT trigger `handleError`)
  - Observe behavior on UNFIXED code for non-buggy inputs:
    - Observe: `resolveMode(undefined)` returns "alert" (default mode)
    - Observe: `resolveMode("alert")` returns "alert"
    - Observe: `shouldInterceptUrl("app://retry")` returns `true`
    - Observe: `shouldInterceptUrl("https://example.com")` returns `false`
    - Observe: Sub-resource errors (`isMainFrame=false`) do NOT trigger `handleError()`
    - Observe: `validateAndStoreHtml("")` resets to null (built-in default)
    - Observe: `renderErrorPage(tenantHtml)` appends retry script
  - Create `plugin/tests/preservation.property.test.js` with fast-check properties:
    - **Property 2a - Default Mode**: For all non-"html" preference values, `resolveMode(value)` returns "alert"
    - **Property 2b - Retry Interception**: For all URLs, `shouldInterceptUrl(url)` returns `true` only for exact "app://retry"
    - **Property 2c - Sub-resource Filtering**: For all error events where `isMainFrame === false`, `handleError` is NOT called
    - **Property 2d - setErrorPageHtml preservation**: For all valid HTML strings, `validateAndStoreHtml(html, current)` stores them; empty string resets to null; `renderErrorPage(storedHtml)` appends the retry script
    - **Property 2e - Alert mode preserved**: For all error events where `fallbackMode === "alert"`, the alert dialog is shown with correct title/message/retry
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 3. Fix for HTML mode blank page after network error

  - [x] 3.1 Implement the Android fix
    - In `plugin/src/android/NativeFallback.java`, `onReceivedError(WebView, WebResourceRequest, WebResourceError)` override:
      - Add explicit `return;` after `handleError(view, errorCode, errorMessage, failingUrl)` inside the `if (request.isForMainFrame())` block
      - This prevents execution from falling through to any implicit super behavior
    - In `plugin/src/android/NativeFallback.java`, deprecated `onReceivedError(WebView, int, String, String)` override:
      - Add explicit `return;` after `handleError(view, errorCode, description, failingUrl)` inside the `if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M)` block
      - This prevents the parent `SystemWebViewClient` from overwriting the loaded error page
    - _Bug_Condition: isBugCondition(input) where platform="android" AND isMainFrame=true AND fallbackMode IN ["html","alert"] AND parentHandlerOverwritesContent=true_
    - _Expected_Behavior: After handleError() executes, parent SystemWebViewClient.onReceivedError() is NOT invoked, error page remains displayed_
    - _Preservation: Sub-resource errors (isMainFrame=false) still pass through normally; shouldOverrideUrlLoading for app://retry unchanged_
    - _Requirements: 2.1, 2.3, 2.4, 3.3_

  - [x] 3.2 Implement the iOS fix
    - In `plugin/src/ios/NativeFallback.m`, `webView:didFailProvisionalNavigation:withError:` method:
      - Remove the `originalNavigationDelegate` forwarding block (the `if ([self.originalNavigationDelegate respondsToSelector:...])` check and call after `showErrorPage:`/`showErrorAlert:`)
      - Since the plugin always handles the error (either HTML page or alert), there is no case where we need to forward
    - _Bug_Condition: isBugCondition(input) where platform="ios" AND fallbackMode IN ["html","alert"] AND originalNavigationDelegate forwarding overwrites content_
    - _Expected_Behavior: After showErrorPage:/showErrorAlert: executes, originalNavigationDelegate.didFailProvisionalNavigation is NOT called, error page remains displayed_
    - _Preservation: decidePolicyForNavigationAction still forwards to originalNavigationDelegate for non-retry URLs; forwardingTargetForSelector still delegates other methods_
    - _Requirements: 2.2, 2.3, 2.4, 3.1_

  - [x] 3.3 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Error Page Remains Visible After Plugin Handles Error
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior: after `handleError()`, parent/delegate handler is NOT called
    - Run bug condition exploration test from step 1 (`plugin/tests/errorPageOverwrite.property.test.js`)
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed - parent/delegate no longer overwrites the error page)
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 3.4 Verify preservation tests still pass
    - **Property 2: Preservation** - Non-Error Path Behaviors Unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run preservation property tests from step 2 (`plugin/tests/preservation.property.test.js`)
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions - alert mode, retry, sub-resource errors, setErrorPageHtml all unchanged)
    - Confirm all tests still pass after fix (no regressions)

- [ ] 4. Checkpoint - Ensure all tests pass
  - Run full test suite: `npm test` in `plugin/` directory
  - Ensure all property tests pass (bug condition, preservation)
  - Ensure existing `setErrorPageHtml.property.test.js` still passes
  - Ensure no regressions introduced
  - Ask the user if questions arise

## Task Dependency Graph

```json
{
  "waves": [
    ["1", "2"],
    ["3.1", "3.2"],
    ["3.3", "3.4"],
    ["4"]
  ]
}
```

## Notes

- The test infrastructure uses **fast-check** for property-based testing and **jest** as the test runner
- Tests simulate native behavior in JavaScript via helper functions in `plugin/tests/helpers.js`
- The exploration test (task 1) is expected to FAIL on unfixed code — this confirms the bug exists and validates the fix when it passes later
- The preservation tests (task 2) are expected to PASS on unfixed code — they capture existing correct behavior that must remain unchanged
- Run tests with `npm test` from the `plugin/` directory (uses `jest` via package.json scripts)
