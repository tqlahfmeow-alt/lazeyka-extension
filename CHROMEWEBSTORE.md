# Chrome Web Store Listing — LAZEYKA

> Last Updated: 2026-12-05

## Store Listing

**Extension Name** [REQUIRED]
`LAZEYKA`

**Short Description (RU, 121 chars)** [REQUIRED]
`Умная маршрутизация трафика через прокси и локальные туннели с правилами доменов, Kill-Switch и защитой от утечек WebRTC.`

**Short Description (EN option, 118 chars)**
`Smart browser proxy and tunnel routing with per-domain rules, Kill-Switch protection, WebRTC leak guard, and side panel.`

**Detailed Description (RU — для вставки в Chrome Web Store)** [REQUIRED]
```text
LAZEYKA — удобный менеджер прокси и правил маршрутизации прямо в браузере с компактным всплывающим окном, боковой панелью и полноэкранной панелью управления.

ВОЗМОЖНОСТИ
• Гибкая маршрутизация трафика — три режима работы: все сайты кроме локальных и выбранных исключений, только указанный список доменов или весь трафик целиком.
• Поддержка профилей и подписок — добавление HTTP, HTTPS, SOCKS4 и SOCKS5 прокси вручную, по ссылке или импортом файлов конфигурации (.conf, .json, .yaml, .txt).
• Авторизация на прокси — автоматическая передача логина и пароля для защищённых HTTP/HTTPS-прокси без лишних окон входа.
• Защита от утечек и сбоев — встроенный Kill-Switch предотвращает прямой выход в сеть при недоступности прокси, а защита WebRTC скрывает реальный локальный IP.
• Проверка доступности и задержки — встроенный тест открытия сайтов, отображение внешнего IP и измерение задержки до серверов.
• Поддержка локального компаньона — при установке локального моста LAZEYKA расширение может запускать туннели из конфигурационных файлов и ссылок напрямую на компьютере пользователя.
• Удобный интерфейс — быстрое переключение в компактном окне, боковой панели или отдельной вкладке с настройкой цветового акцента.

КАК ПОЛЬЗОВАТЬСЯ
1. Нажмите на значок LAZEYKA на панели браузера.
2. Добавьте свой HTTP/HTTPS/SOCKS5 сервер, ссылку подписки или файл конфигурации во вкладке «Серверы» или «Подписки».
3. Выберите режим маршрутизации («Обход РФ», «Только список» или «Весь трафик») и нажмите кнопку включения.
4. Для работы с расширенными форматами туннелей через локальное ядро установите опциональный локальный мост из раздела поддержки.

ПРИВАТНОСТЬ
Все серверы, подписки, списки доменов, настройки и журнал событий хранятся исключительно локально на вашем устройстве. Расширение не собирает историю посещений, не использует аналитику или трекеры и выполняет сетевые запросы только по вашему прямому действию (загрузка указанной вами подписки, проверка выбранных сайтов или просмотр текущего внешнего IP).

РАЗРЕШЕНИЯ
• Настройки прокси — для маршрутизации браузерного трафика через выбранный вами сервер и списки доменов.
• Доступ к веб-запросам — исключительно для автоматической передачи логина и пароля на ваш прокси-сервер.
• Локальное хранилище и таймеры — для сохранения профилей и восстановления состояния после перезапуска браузера.
• Настройки приватности — для управления политикой WebRTC при включении защиты.

ПОДДЕРЖКА
Вопросы и предложения направляйте на контактный email разработчика или страницу поддержки проекта.

Версия 2.1.0 — добавлены нативный мост локального ядра, авторизация прокси, Kill-Switch, проверка выходного IP, измерение задержки и строгая валидация правил маршрутизации.
```

**Category** [REQUIRED]
`Privacy & Security` (или `Tools` в зависимости от выбранной локали консоли)

**Single Purpose** [REQUIRED]
`Routes browser network traffic through user-configured proxy servers and optional local tunnel cores according to per-domain routing rules.`

**Primary Language** [REQUIRED]
`Russian` (можно дополнительно добавить английскую локализацию карточки при публикации).

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | [icon-128.png](icons/icon-128.png) |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ✅ Ready | [screenshot-dashboard-1280x800.png](store-assets/screenshot-dashboard-1280x800.png) |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | [screenshot-popup-1280x800.png](store-assets/screenshot-popup-1280x800.png) |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | [promo-440x280.png](store-assets/promo-440x280.png) |

### Screenshot Notes
- `screenshot-dashboard-1280x800.png` — полноэкранная панель управления: состояние подключения, активный узел, режим маршрутизации, проверка доступности сайтов.
- `screenshot-popup-1280x800.png` — презентация компактного popup-окна (420×590) и расширенного режима с карточками серверов и правил.
- `promo-440x280.png` — промо-плитка 440×280 для каталога Chrome Web Store.

---

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `proxy` | permissions | Required to configure browser PAC routing rules so traffic goes through the user's selected HTTP/HTTPS/SOCKS proxy or direct bypass domain list. |
| `storage` | permissions | Required to persist user-added proxy servers, domain routing lists, theme preferences, and connection state locally on the device. |
| `alarms` | permissions | Required to periodically verify that an active tunnel remains healthy and keep the toolbar badge state synchronized without persistent background timers. |
| `sidePanel` | permissions | Allows users to open the extension control panel inside the browser's native side panel via the header button. |
| `privacy` | permissions | Used only when the user enables WebRTC protection to set `webRTCIPHandlingPolicy` (`disable_non_proxied_udp`) and prevent local IP leaks during active routing. |
| `declarativeNetRequest` | permissions | Used transiently during user-initiated subscription URL imports so subscription servers recognize client compatibility headers (`User-Agent`, `Accept`) that fetch forbids setting directly. Rules are removed immediately after the request completes. |
| `nativeMessaging` | permissions | Optional integration with the user-installed local companion bridge (`com.lazeyka.bridge`) on desktop so users who import WireGuard/VLESS/Hysteria2/Xray/sing-box configurations can start a local loopback SOCKS5 bridge. Standard HTTP/HTTPS/SOCKS4/SOCKS5 proxies work without the companion host. |
| `webRequest` | permissions | Required alongside `webRequestAuthProvider` solely to listen for `onAuthRequired` events where `details.isProxy === true` and supply user-configured proxy credentials. |
| `webRequestAuthProvider` | permissions | Required in Manifest V3 to respond asynchronously to proxy `407 Proxy Authentication Required` challenges for authenticated HTTP/HTTPS proxies configured by the user. |
| `<all_urls>` | host_permissions | Required for three core user-triggered actions: (1) `webRequest.onAuthRequired` proxy authentication challenges occur for whichever target URL the user visits while a proxy is active; (2) fetching user-provided subscription URLs on arbitrary provider domains; and (3) user-triggered site reachability tests and exit IP checks. The extension injects no content scripts and does not read page DOM content. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No (ничего не передаётся на серверы разработчика).

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | Stored locally only | Sent only to user's own configured proxy server via HTTP Proxy-Authorization | Proxy authentication when user configures username/password | No (only user's own proxy) |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | No | No | — | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`https://<your-username>.github.io/<your-repo>/privacy.html` (готовый файл уже лежит в `store-assets/privacy.html` — загрузите его на GitHub Pages / Netlify / свой домен и вставьте ссылку перед отправкой).

---

## Distribution

**Visibility**: Public (или Unlisted для закрытого теста)
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED] — укажите ваше имя или бренд разработчика в Chrome Developer Dashboard.
**Contact Email** [REQUIRED] — укажите ваш рабочий email в настройках аккаунта разработчика.
**Support URL / Email** [RECOMMENDED] — ссылка на GitHub Issues / Telegram / сайт поддержки.

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 2.1.0 | 2026-12-05 | Added ASCII-safe PAC builder, proxy auth (`onAuthRequired`), Kill-Switch, WebRTC restore on disconnect, optional native bridge (`com.lazeyka.bridge`), exit IP & latency diagnostics, removed unused `tabs` permission. | Ready for Submission |

---

## Review Notes (for Chrome Web Store Reviewers)

### How to Test Without Companion Software
1. Open the extension popup or side panel.
2. Go to **Серверы** (Servers) → **+ Добавить** (Add) and enter any standard `http://`, `https://`, or `socks5://` proxy URI (or host/port/username/password).
3. Select a routing mode (`Обход РФ` / `Только список` / `Весь трафик`) and click the power button to toggle proxy routing.
4. Click **Проверить** (Check) to test site reachability and exit IP lookup.

### Companion Native Host Note (`nativeMessaging`)
- `native-host/` is intentionally excluded from the Chrome Web Store `.zip` package because CWS only distributes browser extension files.
- After publishing to the Chrome Web Store, copy the Store-assigned **Extension ID** into `native-host/install.ps1` (`-ExtensionId <STORE_ID>`) and `native-host/com.lazeyka.bridge.json` before distributing the optional desktop companion installer.
