/**
 * Preservation Property Tests
 *
 * Property 2: Non-Error Path Behaviors Unchanged
 *
 * These tests verify that existing behaviors are preserved on the UNFIXED code.
 * They should PASS on the current codebase, capturing baseline behavior that
 * must remain unchanged after the bug fix is applied.
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5
 */

const fc = require('fast-check');
const {
  resolveMode,
  validateAndStoreHtml,
  renderErrorPage,
  shouldInterceptUrl,
  simulateOnReceivedError,
  simulateAlertMode,
  simulateSubResourceError,
  RETRY_SCRIPT,
  MAX_HTML_SIZE
} = require('./helpers');

describe('Property 2: Preservation - Non-Error Path Behaviors Unchanged', () => {
  /**
   * Property 2a - Default Mode
   * For all non-"html" preference values, resolveMode(value) returns "alert"
   *
   * Validates: Requirements 3.4
   */
  describe('Property 2a - Default Mode', () => {
    it('resolveMode returns "alert" for all non-"html" preference values', () => {
      const nonHtmlArbitrary = fc.oneof(
        fc.constant(undefined),
        fc.constant(null),
        fc.constant(''),
        fc.constant('alert'),
        fc.constant('ALERT'),
        fc.constant('Alert'),
        fc.integer(),
        fc.boolean(),
        // Any string that is NOT case-insensitive "html"
        fc.string().filter(s => s.trim().toLowerCase() !== 'html')
      );

      fc.assert(
        fc.property(nonHtmlArbitrary, (value) => {
          const result = resolveMode(value);
          expect(result).toBe('alert');
        }),
        { numRuns: 200 }
      );
    });

    it('resolveMode returns "html" only for case-insensitive "html" values', () => {
      const htmlVariants = fc.constantFrom('html', 'HTML', 'Html', 'hTmL', ' html ', ' HTML ');

      fc.assert(
        fc.property(htmlVariants, (value) => {
          const result = resolveMode(value);
          expect(result).toBe('html');
        }),
        { numRuns: 50 }
      );
    });
  });

  /**
   * Property 2b - Retry Interception
   * For all URLs, shouldInterceptUrl(url) returns true only for exact "app://retry"
   *
   * Validates: Requirements 3.3
   */
  describe('Property 2b - Retry Interception', () => {
    it('shouldInterceptUrl returns true only for exact "app://retry"', () => {
      fc.assert(
        fc.property(fc.string(), (url) => {
          const result = shouldInterceptUrl(url);
          if (url === 'app://retry') {
            expect(result).toBe(true);
          } else {
            expect(result).toBe(false);
          }
        }),
        { numRuns: 200 }
      );
    });

    it('shouldInterceptUrl returns true for "app://retry"', () => {
      expect(shouldInterceptUrl('app://retry')).toBe(true);
    });

    it('shouldInterceptUrl returns false for similar but non-matching URLs', () => {
      const nonRetryUrls = fc.oneof(
        fc.webUrl(),
        fc.constant('app://retry/'),
        fc.constant('app://Retry'),
        fc.constant('APP://retry'),
        fc.constant('app://retry?foo=bar'),
        fc.constant(''),
        fc.constant('https://example.com')
      );

      fc.assert(
        fc.property(nonRetryUrls, (url) => {
          expect(shouldInterceptUrl(url)).toBe(false);
        }),
        { numRuns: 100 }
      );
    });
  });

  /**
   * Property 2c - Sub-resource Filtering
   * For all error events where isMainFrame === false, handleError is NOT called
   *
   * Validates: Requirements 3.1 (indirectly - sub-resource errors don't affect alert mode)
   */
  describe('Property 2c - Sub-resource Filtering', () => {
    it('sub-resource errors (isMainFrame=false) do NOT trigger handleError', () => {
      fc.assert(
        fc.property(
          fc.record({
            fallbackMode: fc.constantFrom('html', 'alert'),
            isMainFrame: fc.constant(false),
            errorCode: fc.integer(),
            failingUrl: fc.webUrl(),
            tenantErrorHtml: fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 200 }))
          }),
          (config) => {
            const result = simulateOnReceivedError(config);
            // For sub-resource errors, handleError should NOT be called
            expect(result.handleErrorCalled).toBe(false);
            // Parent handler still fires for sub-resource errors (normal behavior)
            expect(result.parentHandlerCalled).toBe(true);
          }
        ),
        { numRuns: 200 }
      );
    });

    it('simulateSubResourceError confirms handleError is not called', () => {
      fc.assert(
        fc.property(
          fc.record({
            fallbackMode: fc.constantFrom('html', 'alert'),
            errorCode: fc.integer(),
            failingUrl: fc.webUrl()
          }),
          (config) => {
            const result = simulateSubResourceError(config);
            expect(result.handleErrorCalled).toBe(false);
            expect(result.parentHandlerCalled).toBe(true);
          }
        ),
        { numRuns: 100 }
      );
    });
  });

  /**
   * Property 2d - setErrorPageHtml preservation
   * For all valid HTML strings, validateAndStoreHtml(html, current) stores them;
   * empty string resets to null; renderErrorPage(storedHtml) appends the retry script
   *
   * Validates: Requirements 3.2, 3.5
   */
  describe('Property 2d - setErrorPageHtml preservation', () => {
    it('valid HTML strings are stored successfully', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: MAX_HTML_SIZE }),
          fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 100 })),
          (html, currentStored) => {
            const result = validateAndStoreHtml(html, currentStored);
            expect(result.success).toBe(true);
            expect(result.storedHtml).toBe(html);
          }
        ),
        { numRuns: 200 }
      );
    });

    it('empty string resets stored HTML to null', () => {
      fc.assert(
        fc.property(
          fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 200 })),
          (currentStored) => {
            const result = validateAndStoreHtml('', currentStored);
            expect(result.success).toBe(true);
            expect(result.storedHtml).toBeNull();
          }
        ),
        { numRuns: 50 }
      );
    });

    it('renderErrorPage appends retry script to stored tenant HTML', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 1000 }),
          (tenantHtml) => {
            const rendered = renderErrorPage(tenantHtml);
            expect(rendered).toBe(tenantHtml + RETRY_SCRIPT);
          }
        ),
        { numRuns: 200 }
      );
    });

    it('renderErrorPage returns null when no tenant HTML is stored', () => {
      expect(renderErrorPage(null)).toBeNull();
      expect(renderErrorPage('')).toBeNull();
    });
  });

  /**
   * Property 2e - Alert mode preserved
   * For all error events where fallbackMode === "alert", the alert dialog is shown
   * with correct title/message/retry
   *
   * Validates: Requirements 3.1
   */
  describe('Property 2e - Alert mode preserved', () => {
    it('alert mode shows dialog with correct title, message, and retry button', () => {
      fc.assert(
        fc.property(
          fc.record({
            errorCode: fc.integer(),
            failingUrl: fc.webUrl()
          }),
          (config) => {
            const result = simulateAlertMode(config);
            expect(result.dialogShown).toBe(true);
            expect(result.title).toBe('Connection Error');
            expect(typeof result.message).toBe('string');
            expect(result.message.length).toBeGreaterThan(0);
            expect(result.retryButton).toBe(true);
          }
        ),
        { numRuns: 200 }
      );
    });

    it('alert mode on Android: handleError is called for main-frame errors', () => {
      fc.assert(
        fc.property(
          fc.record({
            fallbackMode: fc.constant('alert'),
            isMainFrame: fc.constant(true),
            errorCode: fc.integer(),
            failingUrl: fc.webUrl(),
            tenantErrorHtml: fc.constant(null)
          }),
          (config) => {
            const result = simulateOnReceivedError(config);
            // handleError IS called for main-frame errors in alert mode
            expect(result.handleErrorCalled).toBe(true);
          }
        ),
        { numRuns: 100 }
      );
    });
  });
});
