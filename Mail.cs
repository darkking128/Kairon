using System.Text.Json;
using MailKit;
using MailKit.Net.Imap;
using MailKit.Net.Smtp;
using MailKit.Search;
using MailKit.Security;
using MimeKit;

public record FolderInfo(string Path, string Name, string Role, int Unread);
public record Row(uint Uid, string From, string FromAddr, string To, string Subject, long Date, bool Unread, bool Star, bool Attach, string Thread, string[] Labels);
public record Listing(List<Row> Rows, int Total, uint Validity);
public record Attach(int Index, string Name, long Size);
public record Body(uint Uid, string From, string FromAddr, string To, string Cc, string ReplyTo, string Subject, long Date,
    string Html, string Text, List<Attach> Attachments, string MessageId, string[] References);

// 每條 IMAP 連線的操作要排隊，所以讀信和算未讀數各用一條，不必等清單更新
public sealed class Mailbox(Account account) : IDisposable
{
    readonly ImapClient imap = new() { Timeout = 30000 };
    readonly SemaphoreSlim gate = new(1, 1);
    public readonly Account Account = account;
    readonly Lazy<Mailbox> reader = new(() => new Mailbox(account)), counter = new(() => new Mailbox(account));
    uint lastInboxUid;
    long lastUsed;

    public bool IsGmail => Account.ImapHost.EndsWith("gmail.com", StringComparison.OrdinalIgnoreCase);

    // 除了本機測試以外一律要求加密
    static SecureSocketOptions Security(string host, int port) =>
        host is "127.0.0.1" or "localhost" ? SecureSocketOptions.None
        : port is 993 or 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls;

    async Task Connect()
    {
        // 閒置太久（例如電腦睡眠）連線可能早就斷了，直接重連比等逾時快
        var stale = Environment.TickCount64 - lastUsed > 5 * 60_000;
        lastUsed = Environment.TickCount64;
        if (imap.IsConnected && imap.IsAuthenticated && !stale) return;
        if (imap.IsConnected) await imap.DisconnectAsync(false);
        await imap.ConnectAsync(Account.ImapHost, Account.ImapPort, Security(Account.ImapHost, Account.ImapPort));
        await imap.AuthenticateAsync(Account.User, Store.Unprotect(Account.Secret));
    }

    async Task<T> Run<T>(Func<Task<T>> work, bool retry = true)
    {
        await gate.WaitAsync();
        try
        {
            try { await Connect(); return await work(); }
            catch (Exception e) when (retry && e is IOException or ServiceNotConnectedException or ImapProtocolException)
            {
                if (imap.IsConnected) await imap.DisconnectAsync(false);
                await Connect();
                return await work();
            }
        }
        finally { gate.Release(); }
    }

    async Task<IMailFolder> Open(string path, FolderAccess access = FolderAccess.ReadOnly)
    {
        var f = path == "INBOX" ? imap.Inbox : await imap.GetFolderAsync(path);
        if (!f.IsOpen || f.Access < access) await f.OpenAsync(access);
        else await imap.NoOpAsync();
        return f;
    }

    static readonly (string Role, SpecialFolder Special, FolderAttributes Attr, string[] Names)[] Roles =
    [
        ("sent", SpecialFolder.Sent, FolderAttributes.Sent, ["Sent", "Sent Items", "Sent Messages", "寄件備份"]),
        ("drafts", SpecialFolder.Drafts, FolderAttributes.Drafts, ["Drafts", "草稿"]),
        ("archive", SpecialFolder.Archive, FolderAttributes.Archive, ["Archive", "Archives", "封存"]),
        ("all", SpecialFolder.All, FolderAttributes.All, []),
        ("starred", SpecialFolder.Flagged, FolderAttributes.Flagged, []),
        ("important", SpecialFolder.Important, FolderAttributes.Important, ["[Gmail]/重要郵件", "[Gmail]/Important", "[Google Mail]/Important"]), // Gmail 有時不標 \Important，用完整路徑認
        ("junk", SpecialFolder.Junk, FolderAttributes.Junk, ["Junk", "Spam", "Junk E-mail", "垃圾郵件"]),
        ("trash", SpecialFolder.Trash, FolderAttributes.Trash, ["Trash", "Deleted Items", "Deleted Messages", "垃圾桶"]),
    ];

    async Task<List<(IMailFolder F, string Role)>> AllFolders(StatusItems items = StatusItems.None)
    {
        var list = (await imap.GetFoldersAsync(imap.PersonalNamespaces[0], items))
            .Where(f => (f.Attributes & (FolderAttributes.NonExistent | FolderAttributes.NoSelect)) == 0).ToList();
        if (!list.Any(f => f.FullName.Equals("INBOX", StringComparison.OrdinalIgnoreCase))) list.Insert(0, imap.Inbox);
        var result = list.Select(f => (F: f, Role: f.FullName.Equals("INBOX", StringComparison.OrdinalIgnoreCase) ? "inbox" : "")).ToList();
        foreach (var r in Roles)
        {
            var i = result.FindIndex(x => x.Role == "" && x.F.Attributes.HasFlag(r.Attr));
            if (i < 0) i = result.FindIndex(x => x.Role == "" && r.Names.Contains(x.F.Name, StringComparer.OrdinalIgnoreCase) || r.Names.Contains(x.F.FullName, StringComparer.OrdinalIgnoreCase));
            if (i >= 0) result[i] = (result[i].F, r.Role);
        }
        return result;
    }

    public Task<List<FolderInfo>> Folders() => counter.Value.CountFolders();

    // 開著的資料夾不能問 STATUS，這條連線從不開資料夾，未讀數才準
    Task<List<FolderInfo>> CountFolders() => Run(async () =>
    {
        var all = await AllFolders(StatusItems.Unread);
        string[] order = ["inbox", "starred", "important", "sent", "drafts", "archive", "all", "junk", "trash", ""];
        var list = all.Select(x => new FolderInfo(x.F.FullName, x.Role == "inbox" ? Lang.T("收件匣", "Inbox") : x.F.Name, x.Role, x.F.Unread))
            .OrderBy(x => Array.IndexOf(order, x.Role)).ThenBy(x => x.Name, StringComparer.CurrentCulture).ToList();
        Store.Write(Path.Combine(Store.CacheDir(Account.Id), "folders.json"), JsonSerializer.Serialize(list, Store.Json));
        return list;
    });

    public List<FolderInfo> CachedFolders() => ReadCache<List<FolderInfo>>("folders.json") ?? [];
    string ListFile(string folder, string category) => "list2-" + Store.Hash(folder + "|" + category) + ".json";
    public Listing? CachedList(string folder, string category) => ReadCache<Listing>(ListFile(folder, category));

    T? ReadCache<T>(string name) where T : class
    {
        var p = Path.Combine(Store.CacheDir(Account.Id), name);
        try { return File.Exists(p) ? JsonSerializer.Deserialize<T>(File.ReadAllText(p), Store.Json) : null; }
        catch (JsonException) { return null; }
    }

    MessageSummaryItems Items =>
        MessageSummaryItems.UniqueId | MessageSummaryItems.Envelope | MessageSummaryItems.Flags |
        MessageSummaryItems.BodyStructure | MessageSummaryItems.References |
        ((imap.Capabilities & ImapCapabilities.GMailExt1) != 0 ? MessageSummaryItems.GMailThreadId | MessageSummaryItems.GMailLabels : 0);

    static Row ToRow(IMessageSummary m)
    {
        var e = m.Envelope;
        var from = e.From.Mailboxes.FirstOrDefault();
        var refs = m.References;
        var thread = m.GMailThreadId?.ToString()
            ?? (refs is { Count: > 0 } ? refs[0] : null)
            ?? (e.InReplyTo is { Length: > 0 } r ? r.Trim('<', '>') : null)
            ?? e.MessageId?.Trim('<', '>') ?? m.UniqueId.ToString();
        var flags = m.Flags ?? MessageFlags.None;
        return new Row(m.UniqueId.Id, from?.Name is { Length: > 0 } n ? n : from?.Address ?? "", from?.Address ?? "",
            string.Join(", ", e.To.Mailboxes.Select(x => x.Name is { Length: > 0 } t ? t : x.Address)),
            e.Subject ?? "", (e.Date ?? DateTimeOffset.MinValue).ToUnixTimeMilliseconds(),
            !flags.HasFlag(MessageFlags.Seen), flags.HasFlag(MessageFlags.Flagged), m.Attachments.Any(), thread,
            m.GMailLabels?.Where(l => !l.StartsWith('\\')).ToArray() ?? []);
    }

    static int Newest(Row a, Row b) => a.Date != b.Date ? b.Date.CompareTo(a.Date) : b.Uid.CompareTo(a.Uid);

    // category 只有 Gmail 用：primary / promotions / social / updates
    public Task<Listing> List(string folder, int limit, string category) => Run(async () =>
    {
        var f = await Open(folder);
        List<Row> rows;
        var total = f.Count;
        if (category != "" && (imap.Capabilities & ImapCapabilities.GMailExt1) != 0)
        {
            var uids = await f.SearchAsync(SearchQuery.GMailRawSearch("category:" + category));
            total = uids.Count;
            rows = total == 0 ? [] : (await f.FetchAsync(uids.Skip(Math.Max(0, total - limit)).ToList(), Items)).Select(ToRow).ToList();
        }
        else rows = total == 0 ? [] : (await f.FetchAsync(Math.Max(0, total - limit), -1, Items)).Select(ToRow).ToList();
        rows.Sort(Newest);
        var result = new Listing(rows, total, f.UidValidity);
        Store.Write(Path.Combine(Store.CacheDir(Account.Id), ListFile(folder, category)), JsonSerializer.Serialize(result, Store.Json));
        return result;
    });

    // 支援 from: to: subject: is:unread is:starred has:attachment，其餘當全文
    public static (SearchQuery Query, bool NeedAttach) Parse(string text)
    {
        var q = SearchQuery.All;
        var attach = false;
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(text, "(?:(\\w+):)?(\"[^\"]*\"|\\S+)"))
        {
            var key = m.Groups[1].Value.ToLowerInvariant();
            var v = m.Groups[2].Value.Trim('"');
            if (key == "has" && v == "attachment") { attach = true; continue; }
            q = q.And(key switch
            {
                "from" => SearchQuery.FromContains(v),
                "to" => SearchQuery.ToContains(v),
                "subject" => SearchQuery.SubjectContains(v),
                "is" when v == "unread" => SearchQuery.NotSeen,
                "is" when v == "starred" => SearchQuery.Flagged,
                _ => SearchQuery.MessageContains(key == "" ? v : key + ":" + v),
            });
        }
        return (q, attach);
    }

    public Task<Listing> Search(string folder, string text) => Run(async () =>
    {
        var f = await Open(folder);
        var (q, attach) = Parse(text);
        var uids = (await f.SearchAsync(q)).Reverse().Take(300).ToList();
        var rows = uids.Count == 0 ? [] : (await f.FetchAsync(uids, Items)).Select(ToRow).ToList();
        if (attach) rows = rows.Where(r => r.Attach).ToList();
        rows.Sort(Newest);
        return new Listing(rows, rows.Count, f.UidValidity);
    });

    string EmlPath(string folder, uint validity, uint uid) =>
        Path.Combine(Store.CacheDir(Account.Id), "eml", Store.Hash($"{folder}|{validity}|{uid}") + ".eml");

    public async Task<MimeMessage> Message(string folder, uint validity, uint uid)
    {
        var path = EmlPath(folder, validity, uid);
        if (File.Exists(path)) return await MimeMessage.LoadAsync(path);
        return await reader.Value.Run(async () =>
        {
            if (File.Exists(path)) return await MimeMessage.LoadAsync(path); // 排隊時預先下載好了
            var f = await reader.Value.Open(folder);
            var msg = await f.GetMessageAsync(new UniqueId(f.UidValidity, uid));
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await using (var s = File.Create(path + ".tmp")) await msg.WriteToAsync(s);
            File.Move(path + ".tmp", path, true);
            return msg;
        });
    }

    public static List<MimePart> Attachments(MimeMessage m) =>
        m.BodyParts.OfType<MimePart>().Where(p => p.IsAttachment || (p.FileName != null && p.ContentId == null)).ToList();

    public async Task<Body> Read(string folder, uint validity, uint uid)
    {
        var m = await Message(folder, validity, uid);
        var html = m.HtmlBody ?? "";
        // 內嵌圖片換成 data:，畫面上不用再向外抓
        foreach (var p in m.BodyParts.OfType<MimePart>())
        {
            if (p.ContentId == null || p.Content == null || p.ContentType.MediaType != "image" || !html.Contains("cid:" + p.ContentId)) continue;
            using var ms = new MemoryStream();
            p.Content.DecodeTo(ms);
            html = html.Replace("cid:" + p.ContentId, $"data:{p.ContentType.MimeType};base64,{Convert.ToBase64String(ms.ToArray())}");
        }
        var from = m.From.Mailboxes.FirstOrDefault();
        var atts = Attachments(m).Select((p, i) => new Attach(i, FileName(p), p.Content?.Stream.Length ?? 0)).ToList();
        return new Body(uid, from?.Name is { Length: > 0 } n ? n : from?.Address ?? "", from?.Address ?? "",
            m.To.ToString(), m.Cc.ToString(), m.ReplyTo.ToString(), m.Subject ?? "", m.Date.ToUnixTimeMilliseconds(),
            html, m.TextBody ?? "", atts, m.MessageId ?? "", m.References.ToArray());
    }

    public static string FileName(MimePart p)
    {
        var name = Path.GetFileName((p.FileName ?? Lang.T("附件", "attachment")).Replace('\\', '/'));
        foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        return name.Trim(' ', '.') is { Length: > 0 } ok ? ok : Lang.T("附件", "attachment");
    }

    static List<UniqueId> Ids(IMailFolder f, uint[] uids) => uids.Select(u => new UniqueId(f.UidValidity, u)).ToList();

    public Task<bool> Flag(string folder, uint[] uids, string flag, bool on) => Run(async () =>
    {
        var f = await Open(folder, FolderAccess.ReadWrite);
        var mf = flag == "star" ? MessageFlags.Flagged : MessageFlags.Seen;
        await f.StoreAsync(Ids(f, uids), new StoreFlagsRequest(on ? StoreAction.Add : StoreAction.Remove, mf) { Silent = true });
        return true;
    });

    // action: archive / trash / junk / move。回傳 "moved" 或 "deleted"
    public Task<string> Move(string folder, uint[] uids, string action, string? target) => Run(async () =>
    {
        var all = await AllFolders();
        IMailFolder? Find(string role) => all.FirstOrDefault(x => x.Role == role).F;
        var dest = action switch
        {
            "archive" => Find("archive") ?? Find("all"),
            "trash" => Find("trash"),
            "junk" => Find("junk"),
            _ => await imap.GetFolderAsync(target!),
        } ?? throw new InvalidOperationException(action == "archive" ? Lang.T("這個信箱沒有封存資料夾", "This mailbox has no archive folder") : Lang.T("找不到目的資料夾，信件沒有動", "Destination folder not found; nothing was moved"));
        var f = await Open(folder, FolderAccess.ReadWrite);
        if (dest.FullName == f.FullName)
        {
            if (action != "trash") return "moved";
            // 已經在垃圾桶：永久刪除（介面會先確認）
            await f.StoreAsync(Ids(f, uids), new StoreFlagsRequest(StoreAction.Add, MessageFlags.Deleted) { Silent = true });
            await f.ExpungeAsync(Ids(f, uids));
            return "deleted";
        }
        await f.MoveToAsync(Ids(f, uids), dest);
        return "moved";
    }, retry: false);

    // Gmail 標籤；其他信箱沒有標籤，介面上改用資料夾
    public Task<bool> Label(string folder, uint[] uids, string label, bool on) => Run(async () =>
    {
        if (!IsGmail) throw new InvalidOperationException(Lang.T("只有 Gmail 支援標籤", "Only Gmail supports labels"));
        var f = await Open(folder, FolderAccess.ReadWrite);
        await f.StoreAsync(Ids(f, uids), new StoreLabelsRequest(on ? StoreAction.Add : StoreAction.Remove, [label]) { Silent = true });
        return true;
    });

    static string CleanName(string name) =>
        name.Trim() is { Length: > 0 and <= 200 } n ? n : throw new InvalidOperationException(Lang.T("名稱不能空白", "Name can't be empty"));

    public Task<bool> CreateFolder(string name) => Run(async () =>
    {
        var root = imap.GetFolder(imap.PersonalNamespaces[0]);
        await root.CreateAsync(CleanName(name), true);
        return true;
    }, retry: false);

    public Task<bool> RenameFolder(string path, string name) => Run(async () =>
    {
        var f = await imap.GetFolderAsync(path);
        await f.RenameAsync(f.ParentFolder ?? imap.GetFolder(imap.PersonalNamespaces[0]), CleanName(name));
        return true;
    }, retry: false);

    // Gmail 刪標籤不會刪信；其他信箱刪資料夾會連信一起刪，所以只准刪空的
    public Task<bool> DeleteFolder(string path) => Run(async () =>
    {
        var all = await AllFolders();
        var target = all.FirstOrDefault(x => x.F.FullName == path);
        if (target.F == null || target.Role != "") throw new InvalidOperationException(Lang.T("這個資料夾不能刪", "This folder can't be deleted"));
        var f = target.F;
        if (!IsGmail)
        {
            await f.StatusAsync(StatusItems.Count);
            if (f.Count > 0) throw new InvalidOperationException(Lang.T("資料夾裡還有信，先移走再刪", "The folder still has mail; move it out first"));
        }
        await f.DeleteAsync();
        return true;
    }, retry: false);

    public async Task Send(MimeMessage msg)
    {
        using (var smtp = new SmtpClient { Timeout = 30000 })
        {
            await smtp.ConnectAsync(Account.SmtpHost, Account.SmtpPort, Security(Account.SmtpHost, Account.SmtpPort));
            if (smtp.Capabilities.HasFlag(SmtpCapabilities.Authentication))
                await smtp.AuthenticateAsync(Account.User, Store.Unprotect(Account.Secret));
            await smtp.SendAsync(msg);
            await smtp.DisconnectAsync(true);
        }
        if (IsGmail) return; // Gmail 會自己存寄件備份
        try
        {
            await Run(async () =>
            {
                var sent = (await AllFolders()).FirstOrDefault(x => x.Role == "sent").F;
                if (sent != null) await sent.AppendAsync(new AppendRequest(msg, MessageFlags.Seen));
                return true;
            }, retry: false);
        }
        catch { } // 信已寄出，備份失敗不能讓人以為沒寄而重寄
    }

    // 回傳上次檢查之後新到的未讀信；第一次只記位置
    public Task<List<Row>> CheckNew() => Run(async () =>
    {
        var f = await Open("INBOX");
        var next = f.UidNext?.Id ?? 0;
        var fresh = new List<Row>();
        if (lastInboxUid != 0 && next > lastInboxUid + 1)
        {
            var uids = await f.SearchAsync(SearchQuery.Uids(new UniqueIdRange(new UniqueId(lastInboxUid + 1), UniqueId.MaxValue)).And(SearchQuery.NotSeen));
            var wanted = uids.Where(u => u.Id > lastInboxUid).ToList();
            if (wanted.Count > 0) fresh = (await f.FetchAsync(wanted, Items)).Select(ToRow).ToList();
        }
        if (next > 0) lastInboxUid = next - 1;
        else if (f.Count > 0) lastInboxUid = (await f.FetchAsync(f.Count - 1, -1, MessageSummaryItems.UniqueId))[0].UniqueId.Id;
        return fresh;
    });

    // 新增帳號時先真的登入兩邊，打錯馬上知道
    public async Task Verify()
    {
        await Run(async () => true, retry: false);
        using var smtp = new SmtpClient { Timeout = 30000 };
        await smtp.ConnectAsync(Account.SmtpHost, Account.SmtpPort, Security(Account.SmtpHost, Account.SmtpPort));
        if (smtp.Capabilities.HasFlag(SmtpCapabilities.Authentication))
            await smtp.AuthenticateAsync(Account.User, Store.Unprotect(Account.Secret));
        await smtp.DisconnectAsync(true);
    }

    public void Dispose()
    {
        imap.Dispose();
        foreach (var side in new[] { reader, counter }) if (side.IsValueCreated) side.Value.Dispose();
    }
}
