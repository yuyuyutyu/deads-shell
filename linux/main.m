// DeAds shell v5 (generic) — Objective-C, cross-compiled without Xcode
//
// v5 相对 v4 的改动（针对 iOS 17/18 上「点卡片不跳、视频不播、搜索卡住」）：
//   1. webView.customUserAgent —— 之前只在首个 request 上设 UA，后续 XHR/子框架仍用
//      WKWebView 默认 UA（不含 Safari），站点 JS 会判定「App 内嵌 webview」并降级播放器。
//   2. 子框架导航不再走 host 白名单 —— iframe / 播放器 / 反爬验证 iframe 全放行；
//      只有主框架才拦跨域，且跨域改为丢给系统浏览器（不再静默 cancel 造成「点了没反应」）。
//   3. 主框架全帧注入 media 修复脚本（禁 MSE 让站点回退原生 HLS、playsinline、
//      手势解锁、blob→m3u8 看门狗、play() 被拒自动静音重试）。
//   4. AVAudioSession = playback，锁屏/切后台不断音。
//   5. webViewWebContentProcessDidTerminate 自愈重载（视频吃内存被系统杀进程时不再白屏卡死）。
//   6. 增加 decidePolicyForNavigationAction:preferences: 版本，保证内容 JS 始终允许。
//
// 目标地址仍然不写死在二进制里：
//   Payload/DeAds.app/target.txt  第一行 = 主站地址
//   Payload/DeAds.app/config.txt  可选，第一行 = 远端地址表 URL
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>

static NSString *const kFallbackTarget = @"https://example.com/";
static NSString *const kUA = @"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

// 全帧媒体修复：iframe 里的播放器同样生效
static NSString *const kMediaJS =
@"(function(){"
@"if(window.__deadsMediaV5)return;window.__deadsMediaV5=1;"
@"var HLS=[],FIXED=[];"
@"function addHLS(u){try{u=String(u);if(/\\.m3u8(\\?|$)/i.test(u)&&HLS.indexOf(u)<0){HLS.push(u);if(HLS.length>12)HLS.shift();}}catch(e){}}"
@"try{var of=window.fetch;if(of){window.fetch=function(i){try{addHLS(typeof i==='string'?i:(i&&i.url)||'');}catch(e){}return of.apply(this,arguments);};}}catch(e){}"
@"try{var oo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){try{addHLS(u);}catch(e){}return oo.apply(this,arguments);};}catch(e){}"
@"try{var OP=window.PerformanceObserver;if(OP){new OP(function(l){try{l.getEntries().forEach(function(e){addHLS(e.name);});}catch(e){}}).observe({entryTypes:['resource']});}}catch(e){}"
// 把 MSE 能力探测打成不支持：hls.js / dash.js 判定 isSupported()==false 才会回退到
// Safari 原生 HLS（<video src="xxx.m3u8">）。直接删 MediaSource 会让部分播放器抛异常卡死，
// 所以只改 isTypeSupported，保留对象本身。
@"var __IOSMSE=!!window.ManagedMediaSource;"
@"if(__IOSMSE){try{if(window.MediaSource&&MediaSource.isTypeSupported){MediaSource.isTypeSupported=function(){return false;};}}catch(e){}"
@"try{if(window.ManagedMediaSource&&ManagedMediaSource.isTypeSupported){ManagedMediaSource.isTypeSupported=function(){return false;};}}catch(e){}}"
@"try{if(window.WebKitMediaSource&&WebKitMediaSource.isTypeSupported){WebKitMediaSource.isTypeSupported=function(){return false;};}}catch(e){}"
@"function inline(v){try{if(!v.hasAttribute('playsinline'))v.setAttribute('playsinline','');v.setAttribute('webkit-playsinline','');v.webkitEnterFullscreen=v.webkitEnterFullscreen||function(){};}catch(e){}}"
@"function safePlay(v,muted){try{var p=v.play();if(p&&p.catch){p.catch(function(err){try{if(!v.muted){v.muted=true;var p2=v.play();if(p2&&p2.catch)p2.catch(function(){});}}catch(e){}});}}catch(e){}}"
@"function fixOne(v){"
@"  inline(v);"
@"  if(v.__deadsFixed)return;"
@"  var src=v.currentSrc||v.getAttribute('src')||'';"
@"  var stuck=(v.readyState<2)&&(v.networkState===2||v.networkState===1);"
@"  var isBlob=/^blob:/i.test(src);"
@"  if(isBlob&&HLS.length&&(v.readyState<2||(v.error&&v.error.code))){"
@"    try{v.__deadsFixed=1;v.removeAttribute('src');while(v.firstChild)v.removeChild(v.firstChild);"
@"        v.src=HLS[HLS.length-1];v.load();if(v.autoplay||!v.paused||document.__deadsUnlocked)safePlay(v,v.muted);}catch(e){}return;}"
@"  if(stuck&&HLS.length&&!isBlob&&!v.__deadsFixed){"
@"    try{v.__deadsFixed=1;v.src=HLS[HLS.length-1];v.load();safePlay(v,v.muted);}catch(e){}}"
@"}"
@"function scan(){try{var vs=document.querySelectorAll('video');for(var i=0;i<vs.length;i++)fixOne(vs[i]);}catch(e){}}"
@"function unlock(){document.__deadsUnlocked=1;try{var vs=document.querySelectorAll('video');for(var i=0;i<vs.length;i++){var v=vs[i];inline(v);if(v.paused)safePlay(v,true);}}catch(e){}}"
@"['touchstart','touchend','click'].forEach(function(t){document.addEventListener(t,unlock,{capture:true,passive:true,once:true});});"
@"document.addEventListener('error',function(ev){var v=ev.target;if(v&&v.tagName==='VIDEO'){setTimeout(function(){try{v.load();}catch(e){}},800);}},true);"
@"document.addEventListener('loadedmetadata',function(ev){var v=ev.target;if(v&&v.tagName==='VIDEO')inline(v);},true);"
@"try{new MutationObserver(function(){scan();}).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}"
@"setInterval(scan,1200);"
@"setTimeout(scan,300);"
@"try{window.__deadsMediaScan=scan;}catch(e){}"
@"try{window.__deadsMediaReport=function(){return 'hls='+HLS.length+' mse='+(typeof window.MediaSource)+' unlocked='+(document.__deadsUnlocked?1:0)+' hlsLast='+(HLS[HLS.length-1]||'').slice(0,120);};}catch(e){}"
@"})();";

static NSString *ReadBundleText(NSString *name) {
    NSString *p = [[NSBundle mainBundle] pathForResource:name ofType:@"txt"];
    if (!p) { return nil; }
    NSString *s = [NSString stringWithContentsOfFile:p encoding:NSUTF8StringEncoding error:NULL];
    if (!s) { return nil; }
    s = [s stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return s.length ? s : nil;
}

static NSString *JSStringLiteral(NSString *s) {
    NSMutableString *o = [NSMutableString stringWithString:@"\""];
    NSUInteger n = s.length;
    for (NSUInteger i = 0; i < n; i++) {
        unichar c = [s characterAtIndex:i];
        if (c == '"' || c == '\\') { [o appendFormat:@"\\%C", c]; }
        else if (c == '\n') { [o appendString:@"\\n"]; }
        else if (c == '\r') { [o appendString:@"\\r"]; }
        else { [o appendFormat:@"%C", c]; }
    }
    [o appendString:@"\""];
    return o;
}

@interface ShellVC : UIViewController <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property (nonatomic, strong) WKWebView *web;
@property (nonatomic, strong) UIView *topBar;
@property (nonatomic, strong) UITextView *debugView;
@property (nonatomic, copy) NSArray *targets;
@property (nonatomic, copy) NSString *defaultTarget;
@property (nonatomic, copy) NSString *configURL;
@property (nonatomic) NSInteger targetIndex;
@property (nonatomic) BOOL autoRetried;
@property (nonatomic) BOOL darkBar;
@property (nonatomic) BOOL webCrashed;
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

    [self setupAudioSession];

    NSString *t = ReadBundleText(@"target");
    if (t.length == 0) { t = kFallbackTarget; }
    self.defaultTarget = t;
    self.targets = @[ t ];
    self.targetIndex = 0;
    self.configURL = ReadBundleText(@"config");
    self.configPrefix = [NSString stringWithFormat:@"window.__deadsTarget = %@;\nwindow.__deadsConfig = {};\n", JSStringLiteral(t)];

    if (self.configURL.length) {
        [self fetchConfig];
    } else {
        [self setupWebView];
    }
}

#pragma mark - 音频会话（媒体播放不被静音/中断）

- (void)setupAudioSession {
    NSError *err = nil;
    AVAudioSession *s = [AVAudioSession sharedInstance];
    [s setCategory:AVAudioSessionCategoryPlayback mode:AVAudioSessionModeMoviePlayback
           options:AVAudioSessionCategoryOptionAllowAirPlay | AVAudioSessionCategoryOptionAllowBluetooth
             error:&err];
    if (err) { NSLog(@"[deads] audio session: %@", err); }
    [s setActive:YES error:NULL];
}

#pragma mark - 安全区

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

#pragma mark - 远端配置（可选）

- (void)fetchConfig {
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:self.configURL]];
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
    if (t.count == 0) { [t addObject:self.defaultTarget]; }
    self.targets = t;
    self.targetIndex = 0;

    NSMutableDictionary *merged = cfg ? [cfg mutableCopy] : [NSMutableDictionary dictionary];
    if (!merged[@"targets"]) { merged[@"targets"] = t; }
    NSData *json = [NSJSONSerialization dataWithJSONObject:merged options:0 error:NULL];
    NSString *jsonStr = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
    if (jsonStr.length == 0) { jsonStr = @"{}"; }
    self.configPrefix = [NSString stringWithFormat:@"window.__deadsTarget = %@;\nwindow.__deadsConfig = %@;\n",
                         JSStringLiteral(self.defaultTarget), jsonStr];
    [self setupWebView];
}

#pragma mark - WebView

- (void)setupWebView {
    if (self.web) { [self.web removeFromSuperview]; self.web = nil; }

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    cfg.allowsInlineMediaPlayback = YES;
    if (@available(iOS 10.0, *)) { cfg.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone; }
    cfg.allowsAirPlayForMediaPlayback = YES;
    cfg.allowsPictureInPictureMediaPlayback = YES;
    cfg.defaultWebpagePreferences.allowsContentJavaScript = YES;
    cfg.preferences.javaScriptCanOpenWindowsAutomatically = YES;
    cfg.suppressesIncrementalRendering = NO;

    // 全帧媒体修复（iframe 播放器也要）
    WKUserScript *media = [[WKUserScript alloc] initWithSource:kMediaJS
                                                  injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                               forMainFrameOnly:NO];
    [cfg.userContentController addUserScript:media];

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
    // 关键：UA 必须在 webView 上设，子资源与 XHR 才会带上 Safari 特征
    self.web.customUserAgent = kUA;
    self.web.opaque = NO;
    self.web.backgroundColor = [UIColor whiteColor];
    self.web.scrollView.backgroundColor = [UIColor whiteColor];
    self.web.allowsBackForwardNavigationGestures = YES;
    self.web.allowsLinkPreview = NO;
    self.web.scrollView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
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
    if (rules.length > 16) {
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
    NSString *base = self.targets.count ? self.targets[0] : self.defaultTarget;
    return [NSURL URLWithString:base].host.lowercaseString ?: @"";
}

- (BOOL)isAllowedHost:(NSString *)host {
    if (host.length == 0) { return YES; }
    NSString *appHost = [self hostOfTargets];
    if (appHost.length == 0) { return YES; }
    if ([host isEqualToString:appHost]) { return YES; }
    if ([host hasSuffix:[@"." stringByAppendingString:appHost]]) { return YES; }
    for (NSString *u in self.targets) {
        NSString *h = [NSURL URLWithString:u].host.lowercaseString;
        if (h.length && ([host isEqualToString:h] || [host hasSuffix:[@"." stringByAppendingString:h]])) { return YES; }
    }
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
    [self.web evaluateJavaScript:@"[window.__deadsReport ? window.__deadsReport() : 'no report fn', window.__deadsMediaReport ? window.__deadsMediaReport() : 'no media fn'].join('\\n')"
               completionHandler:^(id result, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            UIEdgeInsets sa = UIEdgeInsetsMake(0, 0, 0, 0);
            if (@available(iOS 11.0, *)) { sa = weakSelf.view.safeAreaInsets; }
            NSString *head = [NSString stringWithFormat:@"native safeArea top=%.1f bottom=%.1f  webFrame=%@  ua=%@\n",
                              sa.top, sa.bottom, NSStringFromCGRect(weakSelf.web.frame),
                              [weakSelf.web.customUserAgent substringToIndex:MIN(48u, weakSelf.web.customUserAgent.length)]];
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
    [req setValue:@"zh-CN,zh;q=0.9,en;q=0.8" forHTTPHeaderField:@"Accept-Language"];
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

- (BOOL)shouldAllowRequest:(NSURLRequest *)request frame:(WKFrameInfo *)frame {
    NSURL *url = request.URL;
    if (!url) { return YES; }
    NSString *scheme = url.scheme.lowercaseString ?: @"";
    if (scheme.length && ![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"]) {
        // blob: / data: / about: / file: 一律放行
        return YES;
    }
    // 子框架（iframe/播放器/验证框）不拦，只拦主框架
    if (frame && !frame.isMainFrame) { return YES; }
    NSString *host = url.host.lowercaseString ?: @"";
    if (host.length == 0) { return YES; }
    return [self isAllowedHost:host];
}

- (void)openExternally:(NSURL *)url {
    if (!url) { return; }
    dispatch_async(dispatch_get_main_queue(), ^{
        [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
    });
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *url = navigationAction.request.URL;
    BOOL allowed = [self shouldAllowRequest:navigationAction.request frame:navigationAction.targetFrame];
    if (allowed) {
        decisionHandler(WKNavigationActionPolicyAllow);
        return;
    }
    NSLog(@"[deads] BLOCK navigation -> %@", url.absoluteString);
    decisionHandler(WKNavigationActionPolicyCancel);
    [self openExternally:url];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction preferences:(WKWebpagePreferences *)preferences decisionHandler:(void (^)(WKNavigationActionPolicy, WKWebpagePreferences *))decisionHandler {
    preferences.allowsContentJavaScript = YES;
    BOOL allowed = [self shouldAllowRequest:navigationAction.request frame:navigationAction.targetFrame];
    if (allowed) {
        decisionHandler(WKNavigationActionPolicyAllow, preferences);
        return;
    }
    NSLog(@"[deads] BLOCK navigation(pref) -> %@", navigationAction.request.URL.absoluteString);
    decisionHandler(WKNavigationActionPolicyCancel, preferences);
    [self openExternally:navigationAction.request.URL];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    NSLog(@"[deads] loaded: %@", webView.URL.absoluteString);
    self.webCrashed = NO;
    [webView evaluateJavaScript:@"window.__deadsReportBar && window.__deadsReportBar(); window.__deadsMediaScan && window.__deadsMediaScan();"
             completionHandler:nil];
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

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    NSLog(@"[deads] web content process terminated -> reload");
    if (self.webCrashed) { return; }
    self.webCrashed = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        [webView reload];
    });
}

#pragma mark - WKUIDelegate

- (WKWebView *)webView:(WKWebView *)webView
createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
           forNavigationAction:(WKNavigationAction *)navigationAction
                windowFeatures:(WKWindowFeatures *)windowFeatures {
    NSURL *url = navigationAction.request.URL;
    if (url && [self shouldAllowRequest:navigationAction.request frame:nil]) {
        [webView loadRequest:navigationAction.request];
    } else if (url) {
        NSLog(@"[deads] popup -> external %@", url.absoluteString);
        [self openExternally:url];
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
