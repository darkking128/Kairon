import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

// Google 登入（PKCE）。Google 不准在 App 內嵌的網頁登入，所以用系統的登入視窗。長期權杖只放鑰匙圈，不給網頁
@MainActor
final class GoogleLogin: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let scopes = ["tasks", "calendar.events", "calendar.calendarlist.readonly"].map { "https://www.googleapis.com/auth/" + $0 }
    private let suffix = ".apps.googleusercontent.com"
    private var window: UIWindow?
    private var session: ASWebAuthenticationSession?

    // iOS 類型的用戶端 ID 沒有密鑰，是公開資訊
    private var clientID: String {
        get { UserDefaults.standard.string(forKey: "googleClientID") ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: "googleClientID") }
    }

    func login(hint: String, from window: UIWindow?) async throws -> [String: Any] {
        self.window = window
        if clientID.isEmpty { clientID = try await askClientID() }
        let scheme = "com.googleusercontent.apps." + clientID.dropLast(suffix.count)
        let redirect = scheme + ":/oauth2redirect", state = try random(), verifier = try random()
        var url = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        url.queryItems = [
            "client_id": clientID, "redirect_uri": redirect, "response_type": "code", "scope": scopes.joined(separator: " "), "state": state,
            "code_challenge": base64URL(Data(SHA256.hash(data: Data(verifier.utf8)))), "code_challenge_method": "S256", "login_hint": hint,
        ].map(URLQueryItem.init)
        let back = try await authenticate(url.url!, scheme: scheme)
        let answer = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { answer.first { $0.name == name }?.value }
        guard value("state") == state else { throw Failure("登入驗證不符，請再登入一次。") }
        guard let code = value("code") else { throw Failure("沒有完成 Google 授權。") }
        let token = try await post(["grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "code_verifier": verifier])
        if token["error"] as? String == "invalid_client" { clientID = "" } // 下次重新詢問
        let granted = (token["scope"] as? String ?? "").split(separator: " ").map(String.init)
        guard token["access_token"] != nil, let refresh = token["refresh_token"] as? String else { throw Failure("Google 沒有接受登入：\(token["error"] ?? "")") }
        guard scopes.allSatisfy(granted.contains) else { throw Failure("授權不完整。登入時請把待辦和日曆的權限都勾選。") }
        try Keychain.save(refresh)
        return try access(token)
    }

    // 沒登入過或授權已失效時回傳 nil
    func renew() async throws -> [String: Any]? {
        guard let refresh = Keychain.read(), !clientID.isEmpty else { return nil }
        let token = try await post(["grant_type": "refresh_token", "refresh_token": refresh])
        if token["error"] as? String == "invalid_grant" { Keychain.delete(); return nil }
        return try access(token)
    }

    func logout() { Keychain.delete() }

    private func access(_ token: [String: Any]) throws -> [String: Any] {
        guard let value = token["access_token"] as? String, let seconds = token["expires_in"] as? Int else { throw Failure("Google 暫時無法更新登入：\(token["error"] ?? "")") }
        return ["value": value, "expiresIn": seconds]
    }

    private func authenticate(_ url: URL, scheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { done in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { back, _ in
                if let back { done.resume(returning: back) } else { done.resume(throwing: Failure("登入沒有完成，請再按一次登入。")) }
            }
            session.presentationContextProvider = self
            self.session = session // 沒留著的話視窗會馬上關掉
            session.start()
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window ?? ASPresentationAnchor() }

    private func askClientID() async throws -> String {
        let text: String? = await withCheckedContinuation { done in
            let alert = UIAlertController(title: "Google 用戶端 ID", message: "第一次登入要貼上 iOS 類型的用戶端 ID，申請方法在 README。", preferredStyle: .alert)
            alert.addTextField { $0.placeholder = "….apps.googleusercontent.com"; $0.autocapitalizationType = .none; $0.autocorrectionType = .no }
            alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in done.resume(returning: nil) })
            alert.addAction(UIAlertAction(title: "繼續", style: .default) { [weak alert] _ in done.resume(returning: alert?.textFields?.first?.text ?? "") })
            present(alert, from: window) { done.resume(returning: nil) }
        }
        guard let id = text?.trimmingCharacters(in: .whitespacesAndNewlines) else { throw Failure("登入沒有完成，請再按一次登入。") }
        guard id.range(of: #"^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$"#, options: .regularExpression) != nil else { throw Failure("這不是 Google 用戶端 ID，請再試一次。") }
        return id
    }

    private func post(_ form: [String: String]) async throws -> [String: Any] {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        request.httpBody = Data(form.merging(["client_id": clientID]) { a, _ in a }
            .map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: safe)!)" }.joined(separator: "&").utf8)
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Failure("連不上 Google，請檢查網路後再試。") }
        return answer
    }

    private func random() throws -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw Failure("無法開始登入，請再試一次。") }
        return base64URL(Data(bytes))
    }

    private func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

enum Keychain {
    private static let item: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "kairon", kSecAttrAccount: "google"]

    static func save(_ text: String) throws {
        delete()
        let new = item.merging([kSecValueData: Data(text.utf8), kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { _, b in b }
        guard SecItemAdd(new as CFDictionary, nil) == errSecSuccess else { throw Failure("無法把登入存進鑰匙圈，請再試一次。") }
    }

    static func read() -> String? {
        var found: CFTypeRef?
        guard SecItemCopyMatching(item.merging([kSecReturnData: true]) { _, b in b } as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete() { SecItemDelete(item as CFDictionary) }
}
