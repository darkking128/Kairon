import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WebKit

struct WebView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(Files(), forURLScheme: "kairon")
        config.userContentController.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "kairon")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.scrollView.contentInsetAdjustmentBehavior = .never // 網頁自己處理瀏海和底部
        view.isOpaque = false
        view.backgroundColor = .systemBackground
        view.load(URLRequest(url: URL(string: "kairon://app/index.html")!))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

// 用自己的網址格式提供 App 裡的網頁檔案，因為 file:// 不能載入 JS 模組
final class Files: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.bundleURL.appendingPathComponent("web").standardizedFileURL

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!
        let file = root.appendingPathComponent(url.path == "/" ? "index.html" : url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let type = file.pathExtension == "js" ? "text/javascript" : UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": type, "Content-Length": "\(data.count)"])!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

@MainActor
final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private let google = GoogleLogin()

    // 對應 web/host.js
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "kairon",
              let body = message.body as? [String: Any], let command = body["cmd"] as? String else { return (nil, "未知的要求") }
        let args = body["args"] as? [String: Any] ?? [:]
        do {
            switch command {
            case "googleLogin": return (try await google.login(hint: args["hint"] as? String ?? "", from: message.webView?.window), nil)
            case "googleRenew": return (try await google.renew() ?? NSNull(), nil)
            case "googleLogout": google.logout(); return (true, nil)
            default: return (nil, "未知的要求")
            }
        } catch { return (nil, error.localizedDescription) }
    }

    // App 裡只顯示自己的畫面，其他連結交給 Safari
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, url.scheme != "kairon" else { return .allow }
        open(url)
        return .cancel
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { open(url) }
        return nil
    }

    private func open(_ url: URL) {
        if url.scheme == "https" { UIApplication.shared.open(url) }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { done in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in done.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "確定", style: .default) { _ in done.resume(returning: true) })
            present(alert, from: webView.window) { done.resume(returning: false) }
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    #if DEBUG
    // 給自動測試截圖用：啟動參數 -demo 直接進試用模式
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if CommandLine.arguments.contains("-demo") { webView.evaluateJavaScript("document.getElementById('tryIt').click()") }
    }
    #endif
}

@MainActor
func present(_ alert: UIAlertController, from window: UIWindow?, orElse failed: () -> Void) {
    guard var top = window?.rootViewController else { failed(); return }
    while let next = top.presentedViewController { top = next }
    top.present(alert, animated: true)
}
