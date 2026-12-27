<div align="center">

<img src="web/icon-192.png" width="96" alt="">

# Kairon

An everyday helper that keeps to-dos, calendar, mail and reminders in one place.<br>The interface follows your system language: Traditional Chinese, or English for everything else. Natural-language dates in "Add" are understood in Chinese only.

[繁體中文](README.md) | **English**

[![test](https://github.com/darkking128/Kairon/actions/workflows/test.yml/badge.svg)](https://github.com/darkking128/Kairon/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[**Open the web version**](https://darkking128.github.io/Kairon/) | [Install on Windows](#windows) | [Get a Google client](#getting-a-google-client) | [Report a problem](https://github.com/darkking128/Kairon/issues)

<img src="web/screen-pc.png" width="74%" alt="The week view on Windows"> <img src="web/screen-phone.png" width="21.7%" alt="The week view on a phone">

</div>

## Features

- **Week view**: today's events, the next six days and what needs doing, on one page.
- **Add with one sentence**: type a sentence in Chinese, such as 「明天下午三點到四點半跟教授開會」 (meet the professor tomorrow, 3:00 to 4:30 pm) or 「每週一晚上七點英文課」 (English class every Monday at 7 pm). The date, time and repeat are filled in for you.
- **Tags and categories**: tag a to-do by typing 「明天交報告 #作業 #急件」 (report due tomorrow, #homework #urgent). Urgent items (`#急件`) come first. For events, you choose which Google calendar they go in.
- **Refresh**: the refresh button in the menu updates to-dos, events and mail together. On Windows you can also press F5.
- **Menu position**: on a computer, choose a bar across the top or icons on the left in the settings.
- **Assistant** (「交代」): ask about your schedule, add things, check off to-dos or ask questions in your own words.
- **Mail** (Windows only): Gmail, iCloud, Yahoo and other IMAP mailboxes. Turn a message into a to-do or an event with one click.

## Where your data lives

- To-dos are stored in your Google Tasks and events in your Google Calendar. Mail connects directly to your mailbox.
- Kairon has no server of its own.
- When you use the assistant, what you say and the related to-dos and events are sent to Claude.

## What works where

| | Windows | iPhone, iPad | Browser |
|---|---|---|---|
| To-dos, calendar | Yes | Yes | Yes |
| Mail | Yes | No | No |
| Assistant | Uses Claude Code on your computer | Needs a Claude API key | Needs a Claude API key |
| Event reminders | Kairon notifications | Through the Google Calendar app | Notifications while the page is open |

## Windows

You need the [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0).

```powershell
dotnet publish Kairon.csproj -c Release -o 程式
```

Open `程式\Kairon.exe`. Accounts, drafts and settings are kept in `程式\data\`. Passwords and the Google sign-in are encrypted with Windows DPAPI, so you have to sign in again on another computer. Quit Kairon from the system tray before you update it.

The assistant runs [Claude Code](https://code.claude.com/docs) on your computer, and usage counts toward your Claude account. Install it and run `claude auth login` once first. Claude only interprets what you say and searches the web; it cannot read files or run commands. Kairon itself writes events and to-dos to Google, and only you can press delete.

## iPhone and iPad

`ios\` is an [xtool](https://github.com/xtool-org/xtool) project, so you can build it without a Mac. This is an early version. Every update is tested in a simulator to check that it opens.

1. Install xtool by following [its instructions](https://xtool.sh/documentation/xtooldocs/installation-linux). On Windows you need WSL, and you have to download `Xcode.xip` from Apple yourself.
2. Connect your iPhone and run `xtool dev` in `ios/`.

Apps signed with a free Apple ID have to be reinstalled after seven days.

The first time you sign in, you are asked to paste a Google client ID of the iOS type. See below for how to get one.

## Browser

On iPhone, the web version is recommended for now: open <https://darkking128.github.io/Kairon/> in Safari and choose Add to Home Screen from the Share menu. Web version numbers look like `v0.X.Xi`. Google sign-in there is still in testing, so only accounts on the test list can sign in. Everyone else can press 「不登入，先試用」 (try it without signing in) or host a copy with their own client ID, as described below. A web page can't provide Home Screen widgets, but the Google Tasks and Google Calendar widgets show the same content.

To host it yourself, put `web\` on any web space with https, such as GitHub Pages, and put a client ID of the "Web application" type in `web\config.js`. Do not put the client secret there. You can add the page to your phone's home screen from the browser. Without a connection, it shows what was last synced.

Without a client ID, you can still press 「不登入，先試用」 (try it without signing in).

## Getting a Google client

This is free. Use the Google account you want to sync.

1. Create a project at <https://console.cloud.google.com/projectcreate>.
2. Enable the [Google Tasks API](https://console.cloud.google.com/apis/library/tasks.googleapis.com) and the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
3. Go to <https://console.cloud.google.com/auth/overview>, press Get started, enter an app name and your email address, and choose External as the audience.
4. On the Audience page, add your email address under Test users. In testing mode you have to sign in again every 7 days.
5. On the Clients page, create a client of the type you need:

| For | Type | Next |
|---|---|---|
| Windows | Desktop app | Download the JSON file and choose it the first time you sign in |
| iPhone, iPad | iOS | Enter `io.github.darkking128.kairon` as the bundle ID and copy the client ID |
| Browser | Web application | Enter the site's address under Authorized redirect URIs, including the final `/` |

When you sign in, Google says it hasn't verified this app. That is because the client is one you created yourself. Continue, then tick both the Tasks and the Calendar permissions.

## Contributing

The project layout, how to test and what is not done yet are in [CONTRIBUTING.md](CONTRIBUTING.md#english).

## License

The code is under the [MIT](LICENSE) license. It includes:

- LXGW WenKai (霞鶩文楷), SIL Open Font License 1.1 (`web\kai-OFL.txt`)
- `@anthropic-ai/sdk` 1.25.0, Apache License 2.0 (`web\vendor\anthropic-LICENSE.txt`), bundled into a single file with esbuild

---

The name comes from the ancient Greek word καιρός, "the right moment".
