#import <Cordova/CDVPlugin.h>
#import <Cordova/CDVConfigParser.h>
#import <WebKit/WebKit.h>

@interface NativeFallback : CDVPlugin <WKNavigationDelegate>

@property (nonatomic, weak) id<WKNavigationDelegate> originalNavigationDelegate;
@property (nonatomic, strong) NSString *startUrl;
@property (nonatomic, strong) NSString *fallbackMode;
@property (nonatomic, strong) NSString *tenantErrorHtml;

@end

@implementation NativeFallback

- (void)pluginInitialize {
    WKWebView* webView = (WKWebView*)self.webView;
    self.originalNavigationDelegate = webView.navigationDelegate;
    webView.navigationDelegate = self;

    // Read the preference from config.xml (default: "alert")
    NSString *mode = [self.commandDelegate.settings objectForKey:@"nativefallbackmode"];
    self.fallbackMode = (mode && [mode caseInsensitiveCompare:@"html"] == NSOrderedSame) ? @"html" : @"alert";

    // Get the start URL from config.xml
    NSString* configPath = [[[NSBundle mainBundle] bundlePath] stringByAppendingPathComponent:@"config.xml"];
    NSURL* configUrl = [NSURL fileURLWithPath:configPath];

    CDVConfigParser* configParser = [[CDVConfigParser alloc] init];
    NSXMLParser* parser = [[NSXMLParser alloc] initWithContentsOfURL:configUrl];
    [parser setDelegate:configParser];
    [parser parse];

    self.startUrl = configParser.startPage;

    // If startUrl doesn't have a scheme, add file:// to it
    if (self.startUrl && ![self.startUrl hasPrefix:@"http://"] && ![self.startUrl hasPrefix:@"https://"] && ![self.startUrl hasPrefix:@"file://"]) {
        self.startUrl = [NSString stringWithFormat:@"file://%@/www/%@", [[NSBundle mainBundle] bundlePath], self.startUrl];
    }
}

#pragma mark - setErrorPageHtml Command

- (void)setErrorPageHtml:(CDVInvokedUrlCommand *)command {
    id param = [command.arguments objectAtIndex:0];

    if (param == nil || [param isKindOfClass:[NSNull class]]) {
        CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                    messageAsString:@"Parameter is required and must be a string"];
        [self.commandDelegate sendPluginResult:result callbackId:command.callbackId];
        return;
    }

    if (![param isKindOfClass:[NSString class]]) {
        CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                    messageAsString:@"Expected parameter of type string"];
        [self.commandDelegate sendPluginResult:result callbackId:command.callbackId];
        return;
    }

    NSString *html = (NSString *)param;

    if ([html length] == 0) {
        self.tenantErrorHtml = nil;
        CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:result callbackId:command.callbackId];
        return;
    }

    if ([html length] > 524288) {
        CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                    messageAsString:@"HTML content exceeds maximum size of 512 KB"];
        [self.commandDelegate sendPluginResult:result callbackId:command.callbackId];
        return;
    }

    self.tenantErrorHtml = html;
    CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
    [self.commandDelegate sendPluginResult:result callbackId:command.callbackId];
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSString *url = navigationAction.request.URL.absoluteString;

    if ([url isEqualToString:@"app://retry"]) {
        decisionHandler(WKNavigationActionPolicyCancel);
        NSString *targetUrl = self.startUrl ? self.startUrl : @"about:blank";
        NSURL *retryURL = [NSURL URLWithString:targetUrl];
        if (retryURL) {
            [webView loadRequest:[NSURLRequest requestWithURL:retryURL]];
        }
        return;
    }

    if ([self.originalNavigationDelegate respondsToSelector:@selector(webView:decidePolicyForNavigationAction:decisionHandler:)]) {
        [self.originalNavigationDelegate webView:webView decidePolicyForNavigationAction:navigationAction decisionHandler:decisionHandler];
    } else {
        decisionHandler(WKNavigationActionPolicyAllow);
    }
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if ([self.fallbackMode isEqualToString:@"html"]) {
        [self showErrorPage:webView];
    } else {
        [self showErrorAlert:error];
    }
}

#pragma mark - Alert Mode (default)

- (void)showErrorAlert:(NSError *)error {
    // Load blank page to hide the error
    [(WKWebView *)self.webView loadHTMLString:@"<html><body style='background:#12141c;'></body></html>" baseURL:nil];

    dispatch_async(dispatch_get_main_queue(), ^{
        UIAlertController* alert = [UIAlertController alertControllerWithTitle:@"Connection Error"
            message:@"Unable to load content. Please check your internet connection and try again."
            preferredStyle:UIAlertControllerStyleAlert];

        UIAlertAction* retry = [UIAlertAction actionWithTitle:@"Retry" style:UIAlertActionStyleDefault
            handler:^(UIAlertAction * action) {
                NSString *targetUrl = self.startUrl ? self.startUrl : @"about:blank";
                NSURL *url = [NSURL URLWithString:targetUrl];
                if (url) {
                    [(WKWebView *)self.webView loadRequest:[NSURLRequest requestWithURL:url]];
                }
            }];
        [alert addAction:retry];

        UIViewController* root = UIApplication.sharedApplication.delegate.window.rootViewController;
        if (root) {
            if (root.presentedViewController) {
                [root.presentedViewController dismissViewControllerAnimated:NO completion:^{
                    [root presentViewController:alert animated:YES completion:nil];
                }];
            } else {
                [root presentViewController:alert animated:YES completion:nil];
            }
        }
    });
}

#pragma mark - HTML Mode

- (void)showErrorPage:(WKWebView *)webView {
    // Task 3.2: If tenant HTML is stored, render it with the retry script
    if (self.tenantErrorHtml && [self.tenantErrorHtml length] > 0) {
        NSString *retryScript = @"<script>function retry(){window.location.href='app://retry';}window.NativeFallbackRetry=function(){window.location.href='app://retry';};</script>";
        NSString *renderedHtml = [self.tenantErrorHtml stringByAppendingString:retryScript];
        [webView loadHTMLString:renderedHtml baseURL:nil];
        return;
    }

    NSString *errorHtml =
        @"<!DOCTYPE html>"
        "<html lang=\"en\">"
        "<head>"
        "<meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, user-scalable=no\">"
        "<title>Network Error</title>"
        "<style>"
        "* { box-sizing: border-box; margin: 0; padding: 0; }"
        "body {"
        "  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;"
        "  background: #12141c;"
        "  color: #ffffff;"
        "  height: 100vh;"
        "  display: flex;"
        "  flex-direction: column;"
        "}"
        ".content {"
        "  flex: 1;"
        "  display: flex;"
        "  flex-direction: column;"
        "  align-items: center;"
        "  justify-content: center;"
        "  padding: 32px;"
        "  text-align: center;"
        "}"
        ".icon-wrap {"
        "  width: 76px;"
        "  height: 76px;"
        "  border-radius: 50%;"
        "  background: rgba(255, 82, 82, 0.12);"
        "  display: flex;"
        "  align-items: center;"
        "  justify-content: center;"
        "  margin-bottom: 24px;"
        "  position: relative;"
        "}"
        ".wifi-icon {"
        "  position: relative;"
        "  width: 36px;"
        "  height: 36px;"
        "}"
        ".wifi-icon .arc {"
        "  position: absolute;"
        "  border: 3px solid transparent;"
        "  border-top-color: #ff5252;"
        "  border-radius: 50%;"
        "  left: 50%;"
        "  transform: translateX(-50%);"
        "}"
        ".wifi-icon .arc1 {"
        "  width: 34px;"
        "  height: 34px;"
        "  top: 4px;"
        "}"
        ".wifi-icon .arc2 {"
        "  width: 22px;"
        "  height: 22px;"
        "  top: 10px;"
        "}"
        ".wifi-icon .arc3 {"
        "  width: 12px;"
        "  height: 12px;"
        "  top: 16px;"
        "}"
        ".wifi-icon .dot {"
        "  position: absolute;"
        "  width: 6px;"
        "  height: 6px;"
        "  background: #ff5252;"
        "  border-radius: 50%;"
        "  bottom: 4px;"
        "  left: 50%;"
        "  transform: translateX(-50%);"
        "}"
        ".wifi-icon .slash {"
        "  position: absolute;"
        "  width: 2px;"
        "  height: 38px;"
        "  background: #ff5252;"
        "  top: -1px;"
        "  left: 50%;"
        "  transform: translateX(-50%) rotate(45deg);"
        "  border-radius: 1px;"
        "}"
        "h1 {"
        "  font-size: 22px;"
        "  font-weight: 700;"
        "  margin-bottom: 10px;"
        "}"
        ".label {"
        "  display: inline-block;"
        "  font-size: 12px;"
        "  font-weight: 600;"
        "  letter-spacing: 0.5px;"
        "  text-transform: uppercase;"
        "  color: #ff8a8a;"
        "  background: rgba(255, 82, 82, 0.12);"
        "  border: 1px solid rgba(255, 82, 82, 0.3);"
        "  padding: 4px 12px;"
        "  border-radius: 20px;"
        "  margin-bottom: 16px;"
        "}"
        "p.desc {"
        "  font-size: 14.5px;"
        "  color: #a4a8b5;"
        "  line-height: 1.5;"
        "  max-width: 320px;"
        "  margin-bottom: 36px;"
        "}"
        ".btn {"
        "  width: 100%;"
        "  max-width: 320px;"
        "  padding: 16px;"
        "  border: none;"
        "  border-radius: 30px;"
        "  font-size: 16px;"
        "  font-weight: 700;"
        "  color: #fff;"
        "  background: linear-gradient(90deg, #2b5fd9, #1aa39a);"
        "  cursor: pointer;"
        "  -webkit-tap-highlight-color: transparent;"
        "}"
        ".btn:active {"
        "  opacity: 0.85;"
        "}"
        "</style>"
        "</head>"
        "<body>"
        "<div class=\"content\">"
        "  <div class=\"icon-wrap\">"
        "    <div class=\"wifi-icon\">"
        "      <div class=\"arc arc1\"></div>"
        "      <div class=\"arc arc2\"></div>"
        "      <div class=\"arc arc3\"></div>"
        "      <div class=\"dot\"></div>"
        "      <div class=\"slash\"></div>"
        "    </div>"
        "  </div>"
        "  <span class=\"label\">You're offline</span>"
        "  <h1>Unable to load content</h1>"
        "  <p class=\"desc\">It looks like you don't have an internet connection right now. Please check your Wi-Fi or mobile data and try again.</p>"
        "  <button class=\"btn\" onclick=\"retry()\">Retry</button>"
        "</div>"
        "<script>"
        "function retry() {"
        "  window.location.href = 'app://retry';"
        "}"
        "</script>"
        "</body>"
        "</html>";

    [webView loadHTMLString:errorHtml baseURL:nil];
}

#pragma mark - Helpers

- (id)forwardingTargetForSelector:(SEL)aSelector {
    if ([self.originalNavigationDelegate respondsToSelector:aSelector]) {
        return self.originalNavigationDelegate;
    }
    return [super forwardingTargetForSelector:aSelector];
}

- (BOOL)respondsToSelector:(SEL)aSelector {
    return [super respondsToSelector:aSelector] || [self.originalNavigationDelegate respondsToSelector:aSelector];
}

@end
