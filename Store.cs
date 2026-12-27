using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

public sealed class Account
{
    public string Id { get; set; } = "";
    public string Email { get; set; } = "";
    public string Name { get; set; } = "";
    public string User { get; set; } = "";
    public string Secret { get; set; } = ""; // DPAPI 加密後的密碼
    public string ImapHost { get; set; } = "";
    public int ImapPort { get; set; } = 993;
    public string SmtpHost { get; set; } = "";
    public int SmtpPort { get; set; } = 465;
    public string Signature { get; set; } = "";
}

public sealed class Settings
{
    public List<Account> Accounts { get; set; } = [];
    public HashSet<string> ImageSenders { get; set; } = [];
    public string Theme { get; set; } = "auto";
    public bool CloseToTray { get; set; }
    public int[]? Bounds { get; set; }
    public Dictionary<string, string> LabelColors { get; set; } = [];
    public List<Snooze> Snoozes { get; set; } = [];
    public string GoogleRefresh { get; set; } = ""; // DPAPI 加密後的 Google 長期權杖
}

// 稍後提醒只記在這台電腦，信本身不動
public sealed class Snooze
{
    public string Account { get; set; } = "";
    public string Thread { get; set; } = "";
    public long Until { get; set; }
    public string From { get; set; } = "";
    public string Subject { get; set; } = "";
}

// 所有資料放在 exe 旁的 data 資料夾
public static class Store
{
    public static readonly string Dir = Path.Combine(AppContext.BaseDirectory, "data");
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static string FilePath => Path.Combine(Dir, "settings.json");

    public static Settings Load()
    {
        if (!File.Exists(FilePath)) return new Settings();
        try { return JsonSerializer.Deserialize<Settings>(File.ReadAllText(FilePath), Json) ?? new Settings(); }
        catch (JsonException)
        {
            File.Copy(FilePath, FilePath + ".bad", true); // 壞掉的設定留一份，不要直接蓋掉
            return new Settings();
        }
    }

    public static void Save(Settings s) => Write(FilePath, JsonSerializer.Serialize(s, Json));

    public static void Write(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path + ".tmp", text);
        File.Move(path + ".tmp", path, true);
    }

    public static string Protect(string s) =>
        Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(s), null, DataProtectionScope.CurrentUser));
    public static string Unprotect(string s) =>
        Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(s), null, DataProtectionScope.CurrentUser));

    public static string CacheDir(string accountId) => Path.Combine(Dir, "cache", accountId);
    public static string Hash(string s) => Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(s)))[..24];
}

// 介面語言跟著系統：中文顯示繁體中文，其他顯示英文（網頁那邊是 web/i18n.js）
static class Lang
{
    public static string T(string zh, string en) => System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh" ? zh : en;
}
