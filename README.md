# LAZEYKA — Browser Proxy & Tunnel Router (Chrome MV3)

Умная маршрутизация трафика в браузере Chrome с режимами правил доменов, поддержкой авторизации HTTP/HTTPS-прокси, Kill-Switch, защитой WebRTC и опциональным локальным мостом (`xray` / `sing-box`) для Xray/sing-box JSON, WireGuard/AmneziaWG `.conf`, Clash YAML и URI-ссылок.

## Структура репозитория
- `manifest.json`, `background.js`, `popup.*`, `dashboard.*`, `shared/`, `styles/`, `icons/` — код Chrome-расширения (Manifest V3).
- `native-host/` — опциональный локальный мост для Windows (`lazeyka_bridge.js`, `install.ps1`).
- `store-assets/` — графика для Chrome Web Store (`1280×800`, `440×280`) и политика конфиденциальности.
- `docs/` — статические страницы для GitHub Pages (`privacy.html`).
- `CHROMEWEBSTORE.md` — тексты карточки магазина, обоснования разрешений и форма приватности.
- `package-cws.ps1` — сборка чистого `.zip` для Chrome Web Store (в `dist/`).

## Ссылки
- Политика конфиденциальности (GitHub Pages): https://tqlahfmeow-alt.github.io/lazeyka-extension/privacy.html
- Релизы и готовый архив для Chrome Web Store: [Releases](https://github.com/tqlahfmeow-alt/lazeyka-extension/releases)
