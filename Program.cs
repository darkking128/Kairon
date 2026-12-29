using System.Diagnostics;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using MimeKit;
using MimeKit.Utils;

static class Program
{
    [STAThread]
    static void Main()
    {
        System.Text.Encoding.RegisterProvider(System.Text.CodePagesEncodingProvider.Instance); // .NET 預設不認得 Big5、GBK，不加的話這些信會變亂碼
        using var mutex = new Mutex(true, "LiteMail-" + Store.Hash(AppContext.BaseDirectory.ToLowerInvariant()), out var first);
        if (!first) { MessageBox.Show(Lang.T("Kairon 已經開著了（看一下右下角的系統匣）。", "Kairon is already running (check the system tray)."), "Kairon"); return; }
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}

sealed class MainForm : Form
{
    const string Origin = "https://app.litemail/";
    readonly WebView2 web = new() { Dock = DockStyle.Fill };
    readonly Settings settings = Store.Load();
    readonly Dictionary<string, Mailbox> boxes = [];
    readonly NotifyIcon tray = new() { Text = "Kairon", Visible = true };
    readonly System.Windows.Forms.Timer poll = new() { Interval = 60000 };
    bool quitting, polling;

    public MainForm()
    {
        Text = "Kairon";
        Icon = tray.Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        MinimumSize = new Size(760, 480);
        Size = new Size(1200, 780);
        if (settings.Bounds is [var x, var y, var w, var h] && Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(new Rectangle(x, y, w, h))))
        {
            StartPosition = FormStartPosition.Manual;
            Bounds = new Rectangle(x, y, w, h);
        }
        Controls.Add(web);
        Resize += (_, _) => SyncFrame();
        var menu = new ContextMenuStrip();
        menu.Items.Add(Lang.T("開啟", "Open"), null, (_, _) => Reveal());
        menu.Items.Add(Lang.T("結束", "Quit"), null, (_, _) => { quitting = true; Close(); });
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += (_, _) => Reveal();
        tray.BalloonTipClicked += (_, _) => Reveal();
        foreach (var a in settings.Accounts) boxes[a.Id] = new Mailbox(a);
        poll.Tick += async (_, _) => await Poll();
        Load += async (_, _) => await Start();
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern int GetSystemMetricsForDpi(int index, uint dpi);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr hwnd);

    // 不要系統標題列，由網頁自己畫（做法同 GameLib）。左右下的系統邊框照舊，縮放和貼齊都正常
    protected override void WndProc(ref Message m)
    {
        const int WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84, HTCLIENT = 1, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
        if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
        {
            var top = System.Runtime.InteropServices.Marshal.ReadInt32(m.LParam, 4);
            base.WndProc(ref m);
            // 最大化時視窗會超出螢幕一個邊框的厚度，要補回來
            if (IsZoomed(m.HWnd)) top += GetSystemMetricsForDpi(33, (uint)DeviceDpi) + GetSystemMetricsForDpi(92, (uint)DeviceDpi);
            System.Runtime.InteropServices.Marshal.WriteInt32(m.LParam, 4, top);
            return;
        }
        base.WndProc(ref m);
        if (m.Msg == WM_NCHITTEST && m.Result == HTCLIENT && WindowState == FormWindowState.Normal)
        {
            long v = m.LParam.ToInt64();
            var p = PointToClient(new Point((short)(v & 0xFFFF), (short)((v >> 16) & 0xFFFF)));
            if (p.Y < Padding.Top) m.Result = p.X < 8 ? HTTOPLEFT : p.X >= ClientSize.Width - 8 ? HTTOPRIGHT : HTTOP;
        }
    }

    // 頂端留一條細邊讓滑鼠能拉高度（被網頁蓋住的地方系統收不到滑鼠）
    void SyncFrame()
    {
        var max = WindowState == FormWindowState.Maximized;
        Padding = new Padding(0, max ? 0 : 4 * DeviceDpi / 96, 0, 0);
        web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "win", max }, Store.Json));
    }

    void Reveal() { Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Activate(); }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        settings.Bounds = [r.X, r.Y, r.Width, r.Height];
        Store.Save(settings);
        if (settings.CloseToTray && !quitting && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
        tray.Visible = false;
        base.OnFormClosing(e);
    }

    async Task Start()
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Store.Dir, "webview"));
            await web.EnsureCoreWebView2Async(env);
        }
        catch (Exception e) { MessageBox.Show(Lang.T("WebView2 啟動失敗：", "WebView2 failed to start: ") + e.Message, "Kairon"); quitting = true; Close(); return; }
        var core = web.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping("app.litemail", Path.Combine(AppContext.BaseDirectory, "ui"), CoreWebView2HostResourceAccessKind.Deny);
        core.Settings.AreDefaultContextMenusEnabled = true;
        core.Settings.IsNonClientRegionSupportEnabled = true; // 讓網頁的 app-region: drag 能拖動視窗
        core.Settings.IsStatusBarEnabled = true; // 滑到連結上看得到真正網址
        core.NavigationStarting += (_, e) => { if (!e.Uri.StartsWith(Origin)) { e.Cancel = true; OpenLink(e.Uri); } };
        core.NewWindowRequested += (_, e) => { e.Handled = true; OpenLink(e.Uri); };
        core.WebMessageReceived += async (_, e) => await Receive(e);
        core.Navigate(Origin + "index.html");
        poll.Start();
        await Poll();
    }

    static void OpenLink(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme is "http" or "https")
            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
    }

    async Task Poll()
    {
        if (polling) return;
        polling = true;
        try
        {
            var now = DateTimeOffset.Now.ToUnixTimeMilliseconds();
            var due = settings.Snoozes.Where(s => s.Until <= now).ToList();
            if (due.Count > 0 && web.CoreWebView2 != null)
            {
                settings.Snoozes.RemoveAll(due.Contains);
                Store.Save(settings);
                tray.ShowBalloonTip(5000, Lang.T("稍後提醒", "Snoozed mail"), due.Count == 1 ? Lang.T($"{due[0].From}：{due[0].Subject}", $"{due[0].From}: {due[0].Subject}") : Lang.T($"{due.Count} 封信到時間了", $"{due.Count} messages are due"), ToolTipIcon.None);
                web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "snooze", snoozes = settings.Snoozes }, Store.Json));
            }
            foreach (var box in boxes.Values.ToArray())
            {
                try
                {
                    var fresh = await box.CheckNew();
                    if (fresh.Count == 0) continue;
                    tray.ShowBalloonTip(5000, fresh.Count == 1 ? fresh[0].From : Lang.T($"{fresh.Count} 封新信", $"{fresh.Count} new messages"),
                        fresh[0].Subject is { Length: > 0 } s ? s : Lang.T("（無主旨）", "(no subject)"), ToolTipIcon.None);
                    web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = "new", account = box.Account.Id }, Store.Json));
                }
                catch (Exception e) { Debug.WriteLine(e); } // 沒網路時下次再試
            }
        }
        finally { polling = false; }
    }

    async Task Receive(CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin)) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var m = doc.RootElement;
        var id = m.GetProperty("id").GetInt32();
        object reply;
        try { reply = new { id, ok = true, data = await Dispatch(m.GetProperty("cmd").GetString()!, m.GetProperty("args")) }; }
        catch (Exception ex) { reply = new { id, ok = false, error = ex.Message }; }
        web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(reply, Store.Json));
    }

    object State() => new
    {
        accounts = settings.Accounts.Select(a => new { a.Id, a.Email, a.Name, a.Signature, gmail = boxes[a.Id].IsGmail }),
        settings.LabelColors,
        settings.Snoozes,
        imageSenders = settings.ImageSenders,
        settings.Theme,
        settings.CloseToTray,
    };

    async Task<object?> Dispatch(string cmd, JsonElement a)
    {
        string S(string name) => a.TryGetProperty(name, out var v) ? v.GetString() ?? "" : "";
        int N(string name) => a.GetProperty(name).GetInt32();
        uint U(string name) => a.GetProperty(name).GetUInt32();
        uint[] Uids() => a.GetProperty("uids").EnumerateArray().Select(x => x.GetUInt32()).ToArray();
        Mailbox Box() => boxes[S("account")];

        switch (cmd)
        {
            case "state": return State();
            case "addAccount": await AddAccount(a); return State();
            case "removeAccount":
                if (boxes.Remove(S("account"), out var old)) old.Dispose();
                settings.Accounts.RemoveAll(x => x.Id == S("account"));
                settings.Snoozes.RemoveAll(x => x.Account == S("account"));
                Store.Save(settings);
                var cache = Store.CacheDir(S("account"));
                if (settings.Accounts.All(x => x.Id != S("account")) && Guid.TryParse(S("account"), out _) && Directory.Exists(cache))
                    Directory.Delete(cache, true); // 只刪本機快取，伺服器上的信不動
                return State();
            case "signature":
                Box().Account.Signature = S("signature"); Store.Save(settings); return State();
            case "prefs":
                settings.Theme = S("theme"); settings.CloseToTray = a.GetProperty("closeToTray").GetBoolean(); Store.Save(settings); return State();
            case "allowImages":
                settings.ImageSenders.Add(S("sender").ToLowerInvariant()); Store.Save(settings); return State();
            case "cached": return new { folders = Box().CachedFolders(), list = Box().CachedList(S("folder"), S("category")) };
            case "folders": return await Box().Folders();
            case "list": return await Box().List(S("folder"), N("limit"), S("category"));
            case "label": return await Box().Label(S("folder"), Uids(), S("label"), a.GetProperty("on").GetBoolean());
            case "createFolder": return await Box().CreateFolder(S("name"));
            case "renameFolder": return await Box().RenameFolder(S("path"), S("name"));
            case "deleteFolder": return await Box().DeleteFolder(S("path"));
            case "labelColor":
                settings.LabelColors[S("label")] = S("color"); Store.Save(settings); return State();
            case "snooze":
                settings.Snoozes.RemoveAll(x => x.Account == S("account") && x.Thread == S("thread"));
                if (a.GetProperty("until").GetInt64() > 0) settings.Snoozes.Add(a.Deserialize<Snooze>(Store.Json)!);
                Store.Save(settings); return State();
            case "search": return await Box().Search(S("folder"), S("query"));
            case "read": return await Box().Read(S("folder"), U("validity"), U("uid"));
            case "prefetch": await Box().Message(S("folder"), U("validity"), U("uid")); return true;
            case "flag": return await Box().Flag(S("folder"), Uids(), S("flag"), a.GetProperty("on").GetBoolean());
            case "move": return await Box().Move(S("folder"), Uids(), S("action"), S("target"));
            case "pickFiles":
                using (var open = new OpenFileDialog { Multiselect = true })
                    return open.ShowDialog(this) == DialogResult.OK
                        ? open.FileNames.Select(f => new { path = f, name = Path.GetFileName(f), size = new FileInfo(f).Length })
                        : [];
            case "saveAttachment":
            {
                var msg = await Box().Message(S("folder"), U("validity"), U("uid"));
                var part = Mailbox.Attachments(msg)[N("index")];
                using var save = new SaveFileDialog { FileName = Mailbox.FileName(part) };
                if (save.ShowDialog(this) != DialogResult.OK || part.Content == null) return false;
                await using var s = File.Create(save.FileName);
                await part.Content.DecodeToAsync(s);
                return true;
            }
            case "send": await Send(a); return true;
            case "notify": tray.ShowBalloonTip(5000, S("title"), S("body"), ToolTipIcon.None); return true;
            case "googleLogin":
                if (!File.Exists(GoogleLogin.ClientPath))
                {
                    using var pick = new OpenFileDialog { Title = Lang.T("選擇從 Google 下載的用戶端檔案（client_secret_….json）", "Choose the client file downloaded from Google (client_secret_….json)"), Filter = "JSON|*.json" };
                    if (pick.ShowDialog(this) != DialogResult.OK) throw new InvalidOperationException(Lang.T("第一次登入要先選 Google 用戶端檔案，申請方法在 README.md。", "The first sign-in needs a Google client file. See README.md."));
                    GoogleLogin.SaveClient(pick.FileName);
                }
                var signedIn = await GoogleLogin.Login(settings, S("hint"), OpenLink);
                Reveal();
                return signedIn;
            case "window":
                switch (S("action"))
                {
                    case "min": WindowState = FormWindowState.Minimized; break;
                    case "max": WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; break;
                    case "close": BeginInvoke(Close); break; // 先回覆網頁再關
                    case "color":
                        var rgb = System.Text.RegularExpressions.Regex.Matches(S("color"), @"\d+").Select(x => Math.Min(int.Parse(x.Value), 255)).ToArray();
                        if (rgb.Length >= 3) BackColor = Color.FromArgb(rgb[0], rgb[1], rgb[2]);
                        SyncFrame();
                        break;
                }
                return true;
            case "ask": return await Claude.Ask(S("prompt"));
            case "version": return $"v{typeof(Program).Assembly.GetName().Version!.ToString(3)}w"; // w 是 Windows 版
            case "googleRenew": return await GoogleLogin.Renew(settings);
            case "googleLogout": settings.GoogleRefresh = ""; Store.Save(settings); return true;
            default: throw new InvalidOperationException(Lang.T("未知指令 ", "Unknown command ") + cmd);
        }
    }

    async Task AddAccount(JsonElement a)
    {
        var account = a.Deserialize<Account>(Store.Json)!;
        var password = a.GetProperty("password").GetString() ?? "";
        account.Email = account.Email.Trim();
        if (!MailboxAddress.TryParse(account.Email, out _) || !account.Email.Contains('@')) throw new InvalidOperationException(Lang.T("Email 格式不對", "Invalid email address"));
        if (password == "" || account.ImapHost == "" || account.SmtpHost == "") throw new InvalidOperationException(Lang.T("密碼和伺服器都要填", "Password and servers are required"));
        if (account.User.Trim() == "") account.User = account.Email;
        // Google 顯示的應用程式密碼中間有空格
        if (account.ImapHost == "imap.gmail.com") password = password.Replace(" ", "");
        account.Id = Guid.NewGuid().ToString("N");
        account.Secret = Store.Protect(password);
        var box = new Mailbox(account);
        try { await box.Verify(); }
        catch { box.Dispose(); throw; }
        settings.Accounts.Add(account);
        boxes[account.Id] = box;
        Store.Save(settings);
    }

    async Task Send(JsonElement a)
    {
        var box = boxes[a.GetProperty("account").GetString()!];
        string S(string name) => a.TryGetProperty(name, out var v) ? v.GetString() ?? "" : "";
        var msg = new MimeMessage { Subject = S("subject") };
        msg.From.Add(new MailboxAddress(box.Account.Name, box.Account.Email));
        void Add(InternetAddressList list, string text)
        {
            if (text.Trim().Trim(',', ';') == "") return;
            if (!InternetAddressList.TryParse(text.Replace(';', ',').Trim().Trim(','), out var parsed) || parsed.Mailboxes.Any(x => !x.Address.Contains('@')))
                throw new InvalidOperationException(Lang.T("收件人格式不對：", "Invalid recipient: ") + text);
            list.AddRange(parsed);
        }
        Add(msg.To, S("to")); Add(msg.Cc, S("cc")); Add(msg.Bcc, S("bcc"));
        if (msg.To.Count + msg.Cc.Count + msg.Bcc.Count == 0) throw new InvalidOperationException(Lang.T("還沒填收件人", "Add a recipient"));
        msg.MessageId = MimeUtils.GenerateMessageId(box.Account.Email.Split('@')[1]);
        if (S("inReplyTo") != "")
        {
            msg.InReplyTo = S("inReplyTo");
            foreach (var r in a.GetProperty("references").EnumerateArray()) msg.References.Add(r.GetString()!);
            msg.References.Add(S("inReplyTo"));
        }
        var body = new BodyBuilder { TextBody = S("text"), HtmlBody = S("html") };
        foreach (var f in a.GetProperty("files").EnumerateArray()) await body.Attachments.AddAsync(f.GetString()!);
        if (a.TryGetProperty("forward", out var fw) && fw.ValueKind == JsonValueKind.Object)
        {
            var original = await box.Message(fw.GetProperty("folder").GetString()!, fw.GetProperty("validity").GetUInt32(), fw.GetProperty("uid").GetUInt32());
            var parts = Mailbox.Attachments(original);
            foreach (var i in fw.GetProperty("indexes").EnumerateArray()) body.Attachments.Add(parts[i.GetInt32()]);
        }
        msg.Body = body.ToMessageBody();
        await box.Send(msg);
    }
}
