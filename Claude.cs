using System.ComponentModel;
using System.Diagnostics;
using System.Text;

// 「交代」借用這台電腦已登入的 Claude Code。只給它上網查的工具，不能讀檔案或執行指令
static class Claude
{
    static string? Find() => Environment.GetEnvironmentVariable("KAIRON_CLAUDE") is { Length: > 0 } set ? set
        : (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries)
            .Append(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin"))
            .SelectMany(d => new[] { Path.Combine(d.Trim('"'), "claude.exe"), Path.Combine(d.Trim('"'), "claude.cmd") })
            .FirstOrDefault(File.Exists);

    public static async Task<string> Ask(string prompt)
    {
        var exe = Find() ?? throw new InvalidOperationException(Lang.T("跟 Kairon 對話要用 Claude Code，這台電腦還沒安裝。安裝並登入後再試一次。", "Chatting needs Claude Code, which isn't installed. Install it, sign in and try again."));
        var dir = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "kairon-claude")).FullName; // 空資料夾，不會帶進別的專案
        // 使用者說的話只走 stdin，不放進參數
        var info = new ProcessStartInfo(exe, ["-p", "--model", "haiku", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--tools", "WebSearch", "--allowedTools", "WebSearch"])
        {
            WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false), StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        using var stop = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        Process p;
        try { p = Process.Start(info)!; }
        catch (Win32Exception) { throw new InvalidOperationException(Lang.T("Claude Code 打不開，請重新安裝後再試一次。", "Claude Code won't open. Reinstall it and try again.")); }
        using (p)
            try
            {
                var output = p.StandardOutput.ReadToEndAsync(stop.Token);
                var error = p.StandardError.ReadToEndAsync(stop.Token);
                try { await p.StandardInput.WriteAsync(prompt); p.StandardInput.Close(); }
                catch (IOException) { } // 它提早結束了，原因看下面的輸出
                await p.WaitForExitAsync(stop.Token);
                var text = (await output).Trim();
                if (p.ExitCode == 0) return text;
                if (text == "") text = (await error).Trim();
                if (text.Contains("authenticate", StringComparison.OrdinalIgnoreCase) || text.Contains("/login"))
                    throw new InvalidOperationException(Lang.T("Claude Code 的登入過期了。請在終端機執行 claude auth login，登入後再試一次。", "Your Claude Code sign-in expired. Run claude auth login in a terminal, then try again."));
                throw new InvalidOperationException(Lang.T("Claude Code 沒有完成：", "Claude Code didn't finish: ") + (text.Length > 300 ? text[..300] : text));
            }
            catch (OperationCanceledException)
            {
                p.Kill(true);
                throw new InvalidOperationException(Lang.T("等太久沒有回應，請再試一次。", "No response in time. Please try again."));
            }
    }
}
