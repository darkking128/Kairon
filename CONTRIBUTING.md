# 參與開發

繁體中文 | [English](#english)

發現問題或有想法，請先開 [issue](https://github.com/darkking128/Kairon/issues)。送 PR 前請跑過 `web\` 的測試；改到信件功能時，也請做信件測試。

- `web\`：主畫面，三種版本共用。測試：在 `web\` 執行 `node --test`
- `mail\`：信件的畫面，只有 Windows 版用到。
- `*.cs`：Windows 外殼、信件和登入。
- `ios\`：iOS 外殼和登入。
- 信件測試：
  1. 下載 GreenMail standalone 1.6.15，帶 `-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.users=me:secret@test.local` 啟動。
  2. `python -I test\seed.py` 塞測試信。
  3. 建置到別的資料夾，設環境變數 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` 後啟動。
  4. 新增帳號選「其他」：127.0.0.1，IMAP 3143、SMTP 3025，帳號 `me`、密碼 `secret`。`node test\cdp.mjs <腳本.js>` 可在畫面上執行腳本。
- `web\kai.woff2` 只留介面用到的字。介面的標題多了新字，就要重新產生，否則該字會變成別的字體。
- 找不到 `claude` 指令時，可以用環境變數 `KAIRON_CLAUDE` 指定完整路徑。

還沒做：Outlook.com 和 Microsoft 365 登入、排程寄送、過濾規則、範本、開機啟動、iOS 的信件和本機通知。

不要把 `程式\data\`、Google 用戶端 JSON 檔或任何金鑰放進提交、issue 或截圖。

## English

Found a problem or have an idea? Please open an [issue](https://github.com/darkking128/Kairon/issues) first. Before you send a pull request, run the tests in `web\`. If you changed anything in mail, run the mail tests too. English is fine.

- `web\`: the main interface, shared by all three versions. To test it, run `node --test` in `web\`.
- `mail\`: the mail interface, used only on Windows.
- `*.cs`: the Windows shell, mail and sign-in.
- `ios\`: the iOS shell and sign-in.
- Mail tests:
  1. Download GreenMail standalone 1.6.15 and start it with `-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.users=me:secret@test.local`.
  2. Run `python -I test\seed.py` to add test messages.
  3. Build into a separate folder, set the environment variable `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` and start the app.
  4. Add an account of the type 「其他」 (Other): 127.0.0.1, IMAP 3143, SMTP 3025, user `me`, password `secret`. `node test\cdp.mjs <script.js>` runs a script in the interface.
- `web\kai.woff2` contains only the characters the interface uses. If a heading gets a new character, regenerate the font, or that character falls back to another font.
- If the `claude` command can't be found, set the environment variable `KAIRON_CLAUDE` to its full path.

Not done yet: signing in to Outlook.com and Microsoft 365, scheduled sending, filter rules, templates, starting with Windows, and mail and local notifications on iOS.

Never put `程式\data\`, a Google client JSON file or any key in a commit, an issue or a screenshot.
