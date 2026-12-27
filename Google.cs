using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// Kairon 的 Google 登入。Google 不准在內嵌視窗登入，所以開系統瀏覽器，再由本機網址接回授權碼（PKCE）
static class GoogleLogin
{
    static readonly string[] Scopes = ["https://www.googleapis.com/auth/tasks", "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];
    static readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(30) };
    static CancellationTokenSource? waiting;
    public static readonly string ClientPath = Path.Combine(Store.Dir, "google.json");

    record Client(string Id, string Secret, string AuthUri, string TokenUri);

    static Client Parse(string text)
    {
        try
        {
            using var doc = JsonDocument.Parse(text);
            var c = doc.RootElement.GetProperty("installed");
            string S(string name) => c.GetProperty(name).GetString()!;
            return new Client(S("client_id"), S("client_secret"), S("auth_uri"), S("token_uri"));
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            throw new InvalidOperationException(Lang.T("這不是「電腦版應用程式」的用戶端檔案，請照 README.md 重新下載。", "This isn't a \"Desktop app\" client file. Download it again as described in README.md."));
        }
    }

    public static void SaveClient(string path)
    {
        var text = File.ReadAllText(path);
        Parse(text);
        Store.Write(ClientPath, text);
    }

    static string Random() => Base64Url(RandomNumberGenerator.GetBytes(32));
    static string Base64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static async Task<object> Login(Settings settings, string hint, Action<string> open)
    {
        var client = Parse(File.ReadAllText(ClientPath));
        waiting?.Cancel(); // 再按一次登入時，放棄上一次的等待
        using var stop = waiting = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        try
        {
            using var listener = new HttpListener();
            var probe = new TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            var redirect = $"http://127.0.0.1:{((IPEndPoint)probe.LocalEndpoint).Port}/";
            probe.Stop();
            listener.Prefixes.Add(redirect);
            listener.Start();
            string state = Random(), verifier = Random();
            open(client.AuthUri + "?" + Query(new()
            {
                ["client_id"] = client.Id, ["redirect_uri"] = redirect, ["response_type"] = "code", ["scope"] = string.Join(' ', Scopes),
                ["state"] = state, ["code_challenge"] = Base64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier))), ["code_challenge_method"] = "S256",
                ["access_type"] = "offline", ["prompt"] = "consent", ["login_hint"] = hint, // consent：每次都給長期權杖
            }));
            while (true)
            {
                var ctx = await listener.GetContextAsync().WaitAsync(stop.Token);
                var q = ctx.Request.QueryString;
                var mine = q["state"] == state;
                var page = Encoding.UTF8.GetBytes("<!doctype html><meta charset=utf-8><title>Kairon</title><p style='font:1.25rem sans-serif;margin:3rem'>" + (mine ? Lang.T("可以關掉這個分頁，回到 Kairon 了。", "You can close this tab and go back to Kairon.") : Lang.T("這不是 Kairon 的登入回應。", "This is not a Kairon sign-in response.")));
                ctx.Response.ContentType = "text/html; charset=utf-8";
                ctx.Response.StatusCode = mine ? 200 : 404;
                await ctx.Response.OutputStream.WriteAsync(page);
                ctx.Response.Close();
                if (!mine) continue; // 瀏覽器要圖示之類的請求
                if (q["code"] is not { } code) throw new InvalidOperationException(Lang.T("沒有完成 Google 授權。", "Google authorisation was not completed."));
                using var r = await Post(client, new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = redirect, ["code_verifier"] = verifier });
                var granted = (Text(r, "scope") ?? "").Split(' ');
                if (!Scopes.All(granted.Contains)) throw new InvalidOperationException(Lang.T("授權不完整。登入時請把待辦和日曆的權限都勾選。", "Permission incomplete. Tick both Tasks and Calendar when signing in."));
                if (Text(r, "refresh_token") is not { } refresh) throw new InvalidOperationException(Lang.T("Google 沒有接受登入：", "Google rejected the sign-in: ") + Text(r, "error"));
                settings.GoogleRefresh = Store.Protect(refresh);
                Store.Save(settings);
                return Token(r);
            }
        }
        catch (OperationCanceledException) { throw new InvalidOperationException(Lang.T("登入沒有完成，請再按一次登入。", "Sign-in did not finish. Press Sign in again.")); }
        finally { if (waiting == stop) waiting = null; }
    }

    // 用長期權杖換新的一小時權杖；沒登入過或授權已失效時回傳 null
    public static async Task<object?> Renew(Settings settings)
    {
        if (settings.GoogleRefresh == "" || !File.Exists(ClientPath)) return null;
        using var r = await Post(Parse(File.ReadAllText(ClientPath)), new() { ["grant_type"] = "refresh_token", ["refresh_token"] = Store.Unprotect(settings.GoogleRefresh) });
        if (Text(r, "access_token") != null) return Token(r);
        if (Text(r, "error") != "invalid_grant") throw new InvalidOperationException(Lang.T("Google 暫時無法更新登入：", "Google couldn't renew the sign-in: ") + Text(r, "error"));
        settings.GoogleRefresh = "";
        Store.Save(settings);
        return null;
    }

    static string Query(Dictionary<string, string> q) => string.Join('&', q.Select(p => p.Key + "=" + Uri.EscapeDataString(p.Value)));
    static string? Text(JsonDocument d, string name) => d.RootElement.TryGetProperty(name, out var v) ? v.GetString() : null;
    static object Token(JsonDocument d) => new { value = Text(d, "access_token"), expiresIn = d.RootElement.GetProperty("expires_in").GetInt32() };

    static async Task<JsonDocument> Post(Client client, Dictionary<string, string> form)
    {
        form["client_id"] = client.Id;
        form["client_secret"] = client.Secret;
        try
        {
            using var res = await http.PostAsync(client.TokenUri, new FormUrlEncodedContent(form));
            return JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { throw new InvalidOperationException(Lang.T("連不上 Google，請檢查網路後再試。", "Can't reach Google. Check your connection and try again.")); }
    }
}
