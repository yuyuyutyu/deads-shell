// DeAds shell v3 — Objective-C, cross-compiled without Xcode
// 关键改动：网页容器整体让出顶部安全区，状态栏那块用原生色块填充。
// 这样站点的顶栏（含右上角搜索按钮）永远落在状态栏下方，不会和电量图标打架。
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <Foundation/Foundation.h>

static NSString *const kDefaultTarget = @"https://myzys.cc/";
static NSString *const kConfigURL = @"https://cdn.jsdelivr.net/gh/yuyuyutyu/deads-shell@main/deads-myzys.json";
static NSString *const kUA = @"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

@interface ShellVC : UIViewController <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property (nonatomic, strong) WKWebView *web;
@property (nonatomic, strong) UIView *topBar;
@property (nonatomic, strong) UITextView *debugView;
@property (nonatomic, copy) NSArray *targets;
@property (nonatomic) NSInteger targetIndex;
@property (nonatomic) BOOL autoRetried;
@property (nonatomic) BOOL darkBar;
@property (nonatomic, copy) NSString *configPrefix;
@end

@implementation ShellVC

- (BOOL)prefersStatusBarHidden { return NO; }

- (UIStatusBarStyle)preferredStatusBarStyle {
    if (self.darkBar) { return UIStatusBarStyleLightContent; }
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 130000
    return UIStatusBarStyleDarkContent;
#else
    return UIStatusBarStyleDefault;
#endif
}

- (UIStatusBarAnimation)preferredStatusBarUpdateAnimation { return UIStatusBarAnimationFade; }

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor whiteColor];
    self.topBar = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 0, 0)];
    self.topBar.backgroundColor = [UIColor whiteColor];
    [self.view addSubview:self.topBar];
    self.targets = @[ kDefaultTarget ];
    self.targetIndex = 0;
    self.configPrefix = @"window.__deadsConfig = {};\n";
    [self fetchConfig];
}

#pragma mark - 安全区

// 顶部安全区：网页下移，原生色块补上状态栏那一条
- (void)layoutChrome {
    if (!self.web) { return; }
    UIEdgeInsets sa = UIEdgeInsetsMake(0, 0, 0, 0);
    if (@available(iOS 11.0, *)) { sa = self.view.safeAreaInsets; }
    CGFloat top = MAX(0.0, sa.top);
    CGRect bounds = self.view.bounds;
    self.topBar.frame = CGRectMake(0, 0, bounds.size.width, top);
    self.topBar.hidden = (top < 1.0);
    self.web.frame = CGRectMake(sa.left, top, bounds.size.width - sa.left - sa.right, bounds.size.height - top);
}

- (void)viewSafeAreaInsetsDidChange {
    [super viewSafeAreaInsetsDidChange];
    [self layoutChrome];
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    [self layoutChrome];
}

- (void)viewWillTransitionToSize:(CGSize)size withTransitionCoordinator:(id<UIViewControllerTransitionCoordinator>)coordinator {
    [super viewWillTransitionToSize:size withTransitionCoordinator:coordinator];
    __weak typeof(self) weakSelf = self;
    [coordinator animateAlongsideTransition:^(id<UIViewControllerTransitionCoordinatorContext> ctx) {
        [weakSelf layoutChrome];
    } completion:^(id<UIViewControllerTransitionCoordinatorContext> ctx) {
        [weakSelf layoutChrome];
        [weakSelf.web evaluateJavaScript:@"window.__deadsReportBar && window.__deadsReportBar();" completionHandler:nil];
    }];
}

#pragma mark - 远端配置

- (void)fetchConfig {
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:kConfigURL]];
    req.timeoutInterval = 4;
    req.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    __weak typeof(self) weakSelf = self;
    [[[NSURLSession sharedSession] dataTaskWithRequest:req
                                   completionHandler:^(NSData *data, NSURLResponse *resp, NSError *err) {
        NSDictionary *cfg = nil;
        if (data.length) {
            id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
            if ([obj isKindOfClass:[NSDictionary class]]) { cfg = obj; }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            [weakSelf applyConfig:cfg];
        });
    }] resume];
}

- (void)applyConfig:(NSDictionary *)cfg {
    NSArray *list = cfg[@"targets"];
    NSMutableArray *t = [NSMutableArray array];
    if ([list isKindOfClass:[NSArray class]]) {
        for (id u in list) {
            if ([u isKindOfClass:[NSString class]] && ((NSString *)u).length > 8) { [t addObject:u]; }
        }
    }
    if (t.count == 0) { [t addObject:kDefaultTarget]; }
    self.targets = t;
    self.targetIndex = 0;

    NSData *json = cfg ? [NSJSONSerialization dataWithJSONObject:cfg options:0 error:NULL] : nil;
    NSString *jsonStr = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
    if (jsonStr.length == 0) { jsonStr = @"{}"; }
    self.configPrefix = [NSString stringWithFormat:@"window.__deadsConfig = %@;\n", jsonStr];
    [self setupWebView];
}

#pragma mark - WebView

- (void)setupWebView {
    if (self.web) { [self.web removeFromSuperview]; self.web = nil; }

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    cfg.allowsInlineMediaPlayback = YES;
    if (@available(iOS 10.0, *)) { cfg.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone; }
    cfg.defaultWebpagePreferences.allowsContentJavaScript = YES;
    cfg.preferences.javaScriptCanOpenWindowsAutomatically = YES;

    NSString *jsPath = [[NSBundle mainBundle] pathForResource:@"inject" ofType:@"js"];
    if (jsPath) {
        NSString *js = [NSString stringWithContentsOfFile:jsPath encoding:NSUTF8StringEncoding error:NULL];
        if (js.length) {
            NSString *full = [self.configPrefix stringByAppendingString:js];
            WKUserScript *us = [[WKUserScript alloc] initWithSource:full
                                                      injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                   forMainFrameOnly:YES];
            [cfg.userContentController addUserScript:us];
        }
    }
    [cfg.userContentController addScriptMessageHandler:self name:@"deadsLog"];

    self.web = [[WKWebView alloc] initWithFrame:self.view.bounds configuration:cfg];
    self.web.navigationDelegate = self;
    self.web.UIDelegate = self;
    self.web.opaque = NO;
    self.web.backgroundColor = [UIColor whiteColor];
    self.web.scrollView.backgroundColor = [UIColor whiteColor];
    self.web.allowsBackForwardNavigationGestures = YES;
    if (@available(iOS 11.0, *)) {
        self.web.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    }
    [self.view insertSubview:self.web aboveSubview:self.topBar];
    [self layoutChrome];

    UITapGestureRecognizer *triple = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(onTripleTap:)];
    triple.numberOfTapsRequired = 3;
    triple.cancelsTouchesInView = NO;
    [self.web addGestureRecognizer:triple];

    NSString *rulesPath = [[NSBundle mainBundle] pathForResource:@"adblock" ofType:@"json"];
    NSString *rules = rulesPath ? [NSString stringWithContentsOfFile:rulesPath encoding:NSUTF8StringEncoding error:NULL] : nil;

    __weak typeof(self) weakSelf = self;
    if (rules.length) {
        [[WKContentRuleListStore defaultStore] compileContentRuleListForIdentifier:@"deads"
                                                          encodedContentRuleList:rules
                                                                completionHandler:^(WKContentRuleList *list, NSError *err) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (list) { [[weakSelf.web configuration].userContentController addContentRuleList:list]; }
                [weakSelf loadTarget];
            });
        }];
    } else {
        [self loadTarget];
    }
}

- (NSString *)hostOfTargets {
    NSString *base = self.targets.count ? self.targets[0] : kDefaultTarget;
    return [NSURL URLWithString:base].host.lowercaseString ?: @"";
}

- (BOOL)isAllowedHost:(NSString *)host {
    if (host.length == 0) { return YES; }
    NSString *appHost = [self hostOfTargets];
    if (appHost.length == 0) { return YES; }
    if ([host isEqualToString:appHost]) { return YES; }
    if ([host hasSuffix:[@"." stringByAppendingString:appHost]]) { return YES; }
    if ([host hasSuffix:@"itguru.tw"]) { return YES; }
    if ([host hasSuffix:@"jsdelivr.net"]) { return YES; }
    return NO;
}

#pragma mark - 状态栏配色

- (void)userContentController:(WKUserContentController *)ucc didReceiveScriptMessage:(WKScriptMessage *)message {
    id body = message.body;
    if (![body isKindOfClass:[NSString class]]) { NSLog(@"[deads] %@", body); return; }
    NSString *s = (NSString *)body;
    if ([s hasPrefix:@"BAR "]) { [self handleBarMessage:s]; return; }
    NSLog(@"[deads] %@", s);
}

- (void)handleBarMessage:(NSString *)s {
    NSArray *parts = [s componentsSeparatedByString:@" "];
    if (parts.count < 2) { return; }
    UIColor *c = [self colorFromHex:parts[1]] ?: [UIColor whiteColor];
    BOOL dark = (parts.count > 2 && [parts[2] isEqualToString:@"dark"]);
    dispatch_async(dispatch_get_main_queue(), ^{
        self.topBar.backgroundColor = c;
        if (self.darkBar != dark) {
            self.darkBar = dark;
            [self setNeedsStatusBarAppearanceUpdate];
        }
    });
}

- (UIColor *)colorFromHex:(NSString *)hex {
    if (hex.length != 7 || ![hex hasPrefix:@"#"]) { return nil; }
    unsigned int v = 0;
    NSScanner *sc = [NSScanner scannerWithString:[hex substringFromIndex:1]];
    if (![sc scanHexInt:&v]) { return nil; }
    return [UIColor colorWithRed:((v >> 16) & 0xFF) / 255.0
                           green:((v >> 8) & 0xFF) / 255.0
                            blue:(v & 0xFF) / 255.0
                           alpha:1.0];
}

#pragma mark - 调试

- (void)onTripleTap:(UITapGestureRecognizer *)g {
    if (self.debugView) { [self.debugView removeFromSuperview]; self.debugView = nil; return; }
    __weak typeof(self) weakSelf = self;
    [self.web evaluateJavaScript:@"window.__deadsReport ? window.__deadsReport() : 'no report fn'"
               completionHandler:^(id result, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            UIEdgeInsets sa = UIEdgeInsetsMake(0, 0, 0, 0);
            if (@available(iOS 11.0, *)) { sa = weakSelf.view.safeAreaInsets; }
            NSString *head = [NSString stringWithFormat:@"native safeArea top=%.1f bottom=%.1f  webFrame=%@\n",
                              sa.top, sa.bottom, NSStringFromCGRect(weakSelf.web.frame)];
            UITextView *tv = [[UITextView alloc] initWithFrame:UIEdgeInsetsInsetRect(weakSelf.view.bounds, UIEdgeInsetsMake(sa.top + 8, 12, 40, 12))];
            tv.backgroundColor = [UIColor colorWithWhite:0 alpha:0.92];
            tv.textColor = [UIColor greenColor];
            tv.font = [UIFont fontWithName:@"Menlo" size:9] ?: [UIFont systemFontOfSize:9];
            tv.editable = NO;
            tv.text = [head stringByAppendingString:(error ? [NSString stringWithFormat:@"ERR %@", error] : [NSString stringWithFormat:@"%@", result])];
            [weakSelf.view addSubview:tv];
            weakSelf.debugView = tv;
        });
    }];
}

#pragma mark - 加载

- (void)loadTarget {
    if (self.targetIndex >= (NSInteger)self.targets.count) {
        [self showError:@"所有备用地址都打不开"];
        return;
    }
    NSString *u = self.targets[self.targetIndex];
    NSURL *url = [NSURL URLWithString:u];
    if (!url) { self.targetIndex++; [self loadTarget]; return; }
    NSLog(@"[deads] load #%ld %@", (long)self.targetIndex, u);
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    [req setValue:kUA forHTTPHeaderField:@"User-Agent"];
    req.timeoutInterval = 60;
    [self.web loadRequest:req];
}

- (void)showError:(NSString *)msg {
    if (self.presentedViewController) { return; }
    UIAlertController *ac = [UIAlertController alertControllerWithTitle:@"加载失败" message:msg preferredStyle:UIAlertControllerStyleAlert];
    __weak typeof(self) weakSelf = self;
    [ac addAction:[UIAlertAction actionWithTitle:@"重试" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
        weakSelf.targetIndex = 0;
        [weakSelf loadTarget];
    }]];
    [ac addAction:[UIAlertAction actionWithTitle:@"关闭" style:UIAlertActionStyleCancel handler:nil]];
    [self presentViewController:ac animated:YES completion:nil];
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *url = navigationAction.request.URL;
    NSString *host = url.host.lowercaseString ?: @"";
    if (host.length > 0 && !(url.scheme.length == 0)) {
        if (![self isAllowedHost:host]) {
            NSLog(@"[deads] BLOCK navigation -> %@", url.absoluteString);
            decisionHandler(WKNavigationActionPolicyCancel);
            return;
        }
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    NSLog(@"[deads] loaded: %@", webView.URL.absoluteString);
    [webView evaluateJavaScript:@"window.__deadsReportBar && window.__deadsReportBar();" completionHandler:nil];
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    NSLog(@"[deads] load failed: %@", error);
    if (error.code == NSURLErrorCancelled) { return; }
    if (error.code == NSURLErrorTimedOut && !self.autoRetried) {
        self.autoRetried = YES;
        NSLog(@"[deads] timeout -> automatic retry once");
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [self loadTarget];
        });
        return;
    }
    if (self.targetIndex + 1 < (NSInteger)self.targets.count) {
        self.targetIndex++;
        [self loadTarget];
        return;
    }
    [self showError:error.localizedDescription];
}

#pragma mark - WKUIDelegate

- (WKWebView *)webView:(WKWebView *)webView
createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
           forNavigationAction:(WKNavigationAction *)navigationAction
                windowFeatures:(WKWindowFeatures *)windowFeatures {
    NSURL *url = navigationAction.request.URL;
    if (url && [self isAllowedHost:url.host.lowercaseString ?: @""]) {
        [webView loadRequest:navigationAction.request];
    } else if (url) {
        NSLog(@"[deads] BLOCK popup -> %@", url.absoluteString);
    }
    return nil;
}

@end

@interface AppDelegate : UIResponder <UIApplicationDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.backgroundColor = [UIColor whiteColor];
    self.window.rootViewController = [[ShellVC alloc] init];
    [self.window makeKeyAndVisible];
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass([AppDelegate class]));
    }
}
