/**
 * Bug Condition Exploration Property Test
 *
 * Property 1: Error Page Overwritten After Plugin Handles Error
 *
 * This test asserts the EXPECTED (fixed) behavior:
 * - After handleError() executes for a main-frame error in "html" or "alert" mode,
 *   the parent/delegate handler should NOT be called, and the error page content
 *   should remain intact (not overwritten).
 *
 * On UNFIXED code, this test WILL FAIL because the helpers model the current
 * (buggy) behavior where the parent handler fires and overwrites the content.
 *
 * Validates: Requirements 1.1, 1.2
 */

const fc = require('fast-check');
const {
  simulateOnReceivedError,
  simulateDidFailProvisionalNavigation,
  RETRY_SCRIPT
} = require('./helpers');

describe('Property 1: Bug Condition - Error Page Overwritten After Plugin Handles Error', () => {
  it('Android: after handleError() executes for a main-frame error, parent handler should NOT be called and content should remain', () => {
    fc.assert(
      fc.property(
        fc.record({
          fallbackMode: fc.constantFrom('html', 'alert'),
          isMainFrame: fc.constant(true),
          errorCode: fc.integer(),
          failingUrl: fc.webUrl(),
          tenantErrorHtml: fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 200 }))
        }),
        (input) => {
          const result = simulateOnReceivedError(input);

          // EXPECTED behavior (fixed code):
          // After handleError() is called, the parent SystemWebViewClient.onReceivedError()
          // should NOT be invoked (explicit return prevents it)
          expect(result.parentHandlerCalled).toBe(false);

          // The error page content should still be present (not overwritten)
          expect(result.webViewContent).not.toBeNull();
        }
      ),
      { numRuns: 100 }
    );
  });

  it('iOS: after showErrorPage/showErrorAlert executes, originalNavigationDelegate should NOT be forwarded to and content should remain', () => {
    fc.assert(
      fc.property(
        fc.record({
          fallbackMode: fc.constantFrom('html', 'alert'),
          errorCode: fc.integer(),
          failingUrl: fc.webUrl(),
          tenantErrorHtml: fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 200 }))
        }),
        (input) => {
          const result = simulateDidFailProvisionalNavigation(input);

          // EXPECTED behavior (fixed code):
          // After showErrorPage/showErrorAlert executes, the originalNavigationDelegate
          // should NOT be forwarded to (forwarding block removed)
          expect(result.parentHandlerCalled).toBe(false);

          // The error page content should still be present (not overwritten)
          expect(result.webViewContent).not.toBeNull();
        }
      ),
      { numRuns: 100 }
    );
  });
});
