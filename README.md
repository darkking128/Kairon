<div align="center">

<img src="web/icon-192.png" width="96" alt="">

# Kairon

待辦、行事曆、信件和提醒放在一起的日常幫手。

**繁體中文** | [English](README.en.md)

[![test](https://github.com/darkking128/Kairon/actions/workflows/test.yml/badge.svg)](https://github.com/darkking128/Kairon/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Windows | iPhone | Web](https://img.shields.io/badge/Windows%20%7C%20iPhone%20%7C%20Web-333333)

[**開啟網頁版**](https://darkking128.github.io/Kairon/) | [Windows 安裝](#windows) | [申請 Google 用戶端](#申請-google-用戶端) | [回報問題](https://github.com/darkking128/Kairon/issues)

<img src="web/screen-pc.png" width="74%" alt="Windows 版的一週畫面"> <img src="web/screen-phone.png" width="21.7%" alt="手機版的一週畫面">

</div>

## 功能

- **一週**：今天的行程、接下來六天和要辦的事，一頁看完。
- **一句話新增**：輸入「明天下午三點到四點半跟教授開會」或「每週一晚上七點英文課」，日期、時間、重複會自動填好。
- **標籤和分類**：待辦可以加標籤，輸入「明天交報告 #作業 #急件」就會加上，急件排在前面；行程可以選要放進哪個 Google 日曆。
- **重新整理**：按選單上的重新整理，待辦、行程和信件一起更新；電腦版也可以按 F5。
- **選單位置**：電腦上可以選上方橫列或左側圖示，在設定切換。
- **交代**：用說的查行程、新增、把待辦打勾，也能問問題。
- **信件**（只有 Windows）：Gmail、iCloud、Yahoo 和其他 IMAP 信箱，一鍵把信記成待辦或行程。

## 資料放在哪裡

- 待辦存在您的 Google Tasks，行程存在您的 Google 日曆，信件直接連您的信箱。
- Kairon 沒有自己的伺服器。
- 使用「交代」時，您說的話和相關的待辦、行程會傳給 Claude。

## 功能對照

| | Windows | iPhone、iPad | 瀏覽器 |
|---|---|---|---|
| 待辦、行事曆 | 有 | 有 | 有 |
| 信件 | 有 | 沒有 | 沒有 |
| 交代 | 用電腦上的 Claude Code | 填 Claude API 金鑰 | 填 Claude API 金鑰 |
| 行程提醒 | Kairon 通知 | 靠 Google 日曆 App | 開著網頁時通知 |

## Windows

需要 [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0)。

```powershell
dotnet publish Kairon.csproj -c Release -o 程式
```

打開 `程式\Kairon.exe`。帳號、草稿、設定都在 `程式\data\`，密碼和 Google 登入用 Windows DPAPI 加密，換電腦要重新登入。更新前要先從系統匣結束 Kairon。

「交代」會呼叫電腦上的 [Claude Code](https://code.claude.com/docs)，用量算在您的 Claude 帳號。先安裝並執行一次 `claude auth login`。Claude 只負責聽懂和上網查，不能讀檔案或執行指令。行程和待辦由 Kairon 寫進 Google，刪除一律由您自己按。

## iPhone 和 iPad

`ios\` 是 [xtool](https://github.com/xtool-org/xtool) 專案，不用 Mac 也能建置。目前是早期版本，每次更新都會在模擬器上測試能否開啟。

1. 照 [xtool 的安裝說明](https://xtool.sh/documentation/xtooldocs/installation-linux)裝好。Windows 要用 WSL，另外要自己到 Apple 下載 `Xcode.xip`。
2. 接上 iPhone，在 `ios/` 執行 `xtool dev`。

免費的 Apple ID 簽署的 App 七天後要重新安裝。

第一次登入時會請您貼上 iOS 類型的 Google 用戶端 ID，申請方法在下面。

## 瀏覽器

iPhone 目前建議用網頁版：<https://darkking128.github.io/Kairon/>，用 Safari 打開，按分享裡的「加入主畫面」。網頁版版號是 `v0.X.Xi`。目前 Google 登入還在測試階段，只有加入測試名單的帳號能登入；其他人可以按「不登入，先試用」，或照下面的方法用自己的用戶端 ID 架一份。主畫面小工具網頁做不到，可以裝 Google Tasks 和 Google 日曆的小工具，內容是同一份。

把 `web\` 放到有 https 的網站空間，例如 GitHub Pages，再把「網頁應用程式」類型的用戶端 ID 填進 `web\config.js`，不要放用戶端密鑰。可以從瀏覽器加到手機主畫面，沒網路時會顯示上次同步的內容。

沒有設定用戶端 ID 也可以按「不登入，先試用」。

## 申請 Google 用戶端

免費，用要同步的 Google 帳號操作。

1. 到 <https://console.cloud.google.com/projectcreate> 建立專案。
2. 啟用 [Google Tasks API](https://console.cloud.google.com/apis/library/tasks.googleapis.com) 和 [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)。
3. 到 <https://console.cloud.google.com/auth/overview> 按「開始」，填應用程式名稱和您的信箱，目標對象選「外部」。
4. 在「目標對象」頁的「測試使用者」加入您的信箱。測試模式每 7 天要重新登入一次。
5. 在「用戶端」頁建立用戶端，類型依用途選：

| 用在 | 類型 | 接下來 |
|---|---|---|
| Windows | 電腦版應用程式 | 下載 JSON 檔，第一次登入時選它 |
| iPhone、iPad | iOS | 軟體包 ID 填 `io.github.darkking128.kairon`，複製用戶端 ID |
| 瀏覽器 | 網頁應用程式 | 「已授權的重新導向 URI」填網站網址，結尾的 `/` 不能少 |

登入時會出現「Google 尚未驗證這個應用程式」，因為這是您自己申請的用戶端。繼續之後，把待辦和日曆的權限都勾選。

## 參與開發

專案結構、測試方法和待做清單在 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 授權

程式碼採用 [MIT](LICENSE)。內含：

- 霞鶩文楷，SIL Open Font License 1.1（`web\kai-OFL.txt`）
- `@anthropic-ai/sdk` 1.25.0，Apache License 2.0（`web\vendor\anthropic-LICENSE.txt`），用 esbuild 打包成單一檔案

---

名字來自古希臘文 καιρός，「恰好的時機」。
