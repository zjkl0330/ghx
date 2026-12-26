# ghx

<p align="center"><a href="./README.md">简体中文</a> · <b>English</b></p>

**A local-first GitHub console for Android and Windows.**

ghx does not wrap the GitHub website. It talks to the REST API directly, so you can still manage repositories, browse code and handle issues when `github.com` itself is unreachable.

<p align="center">
  <img src="docs/screenshots/01-repos.png" width="246" alt="Repository list with translated descriptions and a floating glass tab bar" />
  <img src="docs/screenshots/03-stars.png" width="246" alt="Starred repositories" />
  <img src="docs/screenshots/04-hot.png" width="246" alt="Trending repositories" />
</p>

> **Actively maintained.** At least one update per week. Current stable version **2.0.4**.
> Feedback is welcome: open the app, go to **Me → Feedback & Suggestions**. **Your suggestions are my greatest motivation!**
> Join the QQ group **1031539131** to discuss usage and share feature ideas.
> Special thanks to **Tencent WorkBuddy** and **Trae** for their help.
> 中文说明：[README.md](README.md)

## Overview

ghx is a native-feeling GitHub client built with Capacitor, React and TypeScript. It renders every screen itself instead of embedding the mobile website, keeps tokens encrypted on the device, and sends requests directly to the API. There is no backend, no account system and no telemetry.

## Features

- **Accounts and security** — multiple PATs in an AES-256-GCM vault, optional passphrase guard, token health checks, audit log and encrypted backup/restore.
- **Repositories and files** — list, search, pin, sort, create, edit metadata, batch visibility/archive/topic actions, browse and edit files, commit history, branches, tags, releases and source ZIP downloads.
- **Browsing and reading** — Markdown README rendering with TOC, syntax-aware code viewing, image preview, profile README, stars, trending lists and an optional built-in translation layer.
- **Collaboration** — issues, pull requests, reviews, comments, labels, milestones, notifications and Gists.
- **Actions and releases** — workflow runs, manual dispatch, logs, artifacts, release assets and APK downloads.
- **Multi-platform** — Android, Windows desktop and an experimental watch build; HarmonyOS NEXT adapter is unfinished.
- **Acceleration** — ships with six tested defaults (`gh.zjkl.dpdns.org`, `gh.zjkl0330.dpdns.org`, `ghproxy.net`, `gh-proxy.com`, `gh-proxy.org`, `ghproxy.monkeyray.net`); self-host source: [zjkl0330/hosts](https://github.com/zjkl0330/hosts); proxies can be added or replaced.

The complete capability ledger is in [FEATURES.md](FEATURES.md). Detailed usage notes are in [docs/USAGE.md](docs/USAGE.md).

## Screenshots

<p align="center">
  <img src="docs/screenshots/05-detail.png" width="246" alt="Repository details" />
  <img src="docs/screenshots/10-user.png" width="246" alt="User profile" />
  <img src="docs/screenshots/12-dashboard.png" width="246" alt="Dashboard" />
</p>

<p align="center"><sub>Light theme. Dark theme, accent colors and glass levels are configurable.</sub></p>

## Installation

### Android

Download `ghx-<version>-debug.apk` from [Releases](https://github.com/zjkl0330/ghx/releases) and install it directly. Android 6.0+ (minSdk 23) is required.

### Windows

Download `ghx-<version>-win-x64.exe` from [Releases](https://github.com/zjkl0330/ghx/releases). It is a single portable executable for Windows 10/11 x64. SmartScreen may warn on first launch because the binary is not code-signed.

## Requirements

- A GitHub Personal Access Token (PAT). The app cannot create tokens; generate one in GitHub settings and import it.
- Scopes depend on what you use: `repo` for private repositories and releases, `workflow` for Actions, `delete_repo` for repository deletion.
- Android 6.0+ or Windows 10/11 x64. The HarmonyOS NEXT port is unfinished and has no installable package.

## Security and privacy

- Tokens are encrypted with AES-256-GCM and stored locally. Plaintext exists only in memory while a request is being made.
- There is no backend, no telemetry and no cloud account.
- Write operations are real and often irreversible: deleting a repository, changing visibility, archiving, overwriting files, or publishing releases. Confirm before acting.
- Free translation channels and download proxies are third-party services; availability and accuracy are not guaranteed.

## Known limitations

- PATs cannot be created inside the app; GitHub has no public token-creation endpoint.
- Release assets cannot be uploaded from the app because `uploads.github.com` does not allow the required CORS preflight.
- Notifications and Watch subscriptions require a classic token; fine-grained tokens receive 403.
- Copilot is not available through PATs.
- Changing a repository from public to private permanently loses stars and watchers.

## Documentation

- [README.md](README.md) — 中文说明
- [workers/feedback](workers/feedback/README.md) — feedback API and deployment
- [FEATURES.md](FEATURES.md) — full feature ledger
- [docs/USAGE.md](docs/USAGE.md) — usage and interface notes
- [docs/HANDOVER.md](docs/HANDOVER.md) — build, signing and release notes for maintainers

## Acknowledgements

Thanks to **Tencent WorkBuddy** and **Trae** for their help during development, debugging and documentation.

Thanks also to everyone who used ghx, reported issues and starred the project.

## License

Source code is released under the [Apache License 2.0](./LICENSE). See [LICENSE](./LICENSE) and [NOTICE](./NOTICE) for terms and notices. Releases up to 2.0.4 remain under the MIT license; the next release and all future ones use Apache-2.0.

The bundled UI font is **OPPO Sans 4.0**, distributed unmodified under the [OPPO Sans font license](licenses/OPPO%20Sans%204.0.txt). GitHub names and the Octocat graphic are trademarks of GitHub, Inc.; this project is not affiliated with or endorsed by GitHub.
