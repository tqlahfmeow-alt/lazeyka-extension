// shared/defaults.js — конфигурация, нормализация правил и парсеры (HAPP / INCY / Clash / Mihomo / Xray / sing-box / WireGuard)

export const DEFAULT_BRIDGE_PORT = 10818;

export const DEFAULT_SERVERS = [];

export const DEFAULT_RU_BYPASS_DOMAINS = [
  'ru',
  'su',
  'xn--p1ai',
  'yandex.ru',
  'ya.ru',
  'yandex.net',
  'yastatic.net',
  'vk.com',
  'vk.ru',
  'vkvideo.ru',
  'ok.ru',
  'mail.ru',
  'gosuslugi.ru',
  'nalog.ru',
  'sberbank.ru',
  'tbank.ru',
  'vtb.ru',
  'alfabank.ru',
  'ozon.ru',
  'wildberries.ru',
  'avito.ru',
  'kinopoisk.ru',
  'dzen.ru',
  'rutube.ru',
  '2gis.ru'
];

export const DEFAULT_SELECTIVE_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'googlevideo.com',
  'ytimg.com',
  'ggpht.com',
  'discord.com',
  'discord.gg',
  'discordapp.com',
  'discordapp.net',
  'discord.media',
  'telegram.org',
  't.me',
  'web.telegram.org',
  'twitch.tv',
  'ttvnw.net',
  'chatgpt.com',
  'openai.com',
  'oaistatic.com',
  'oaiusercontent.com',
  'claude.ai',
  'anthropic.com',
  'gemini.google.com',
  'x.com',
  'twitter.com',
  'twimg.com',
  'instagram.com',
  'cdninstagram.com',
  'facebook.com',
  'fbcdn.net',
  'rutracker.org',
  'notion.so',
  'spotify.com',
  'scdn.co'
];

export const SITE_CHECKS = [
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/favicon.ico', icon: 'youtube' },
  { id: 'discord', name: 'Discord', url: 'https://discord.com/favicon.ico', icon: 'discord' },
  { id: 'telegram', name: 'Telegram', url: 'https://web.telegram.org/favicon.ico', icon: 'telegram' },
  { id: 'twitch', name: 'Twitch', url: 'https://www.twitch.tv/favicon.ico', icon: 'twitch' },
  { id: 'steam', name: 'Steam', url: 'https://store.steampowered.com/favicon.ico', icon: 'steam' },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/favicon.ico', icon: 'chatgpt' },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/favicon.ico', icon: 'claude' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/favicon.ico', icon: 'gemini' }
];

export const DEFAULT_STATE = {
  connected: false,
  connectedSince: null,
  activeServerId: null,
  routingMode: 'bypass_ru', // 'bypass_ru' | 'global' | 'selective'
  servers: DEFAULT_SERVERS,
  customBypassDomains: [],
  customProxyDomains: [],
  dnsProvider: 'cloudflare',
  webrtcProtection: true,
  killSwitch: true,
  theme: {
    accent: 'emerald',
    glassIntensity: 18,
    animations: true
  },
  siteStatus: {},
  lastSiteCheckAt: null,
  exitIpInfo: null,
  tunnelInfo: null,
  lastError: null,
  subscriptions: [],
  logs: []
};

export const DNS_PROVIDERS = {
  system: { name: 'Системный DNS', doh: 'По умолчанию ОС' },
  cloudflare: { name: 'Cloudflare 1.1.1.1', doh: 'https://cloudflare-dns.com/dns-query' },
  google: { name: 'Google Public DNS', doh: 'https://dns.google/dns-query' },
  adguard: { name: 'AdGuard DNS (без рекламы)', doh: 'https://dns.adguard-dns.com/dns-query' },
  quad9: { name: 'Quad9 Security', doh: 'https://dns.quad9.net/dns-query' }
};

/**
 * Нормализует доменное правило (убирает протокол, путь, порт, *.) и конвертирует IDN в Punycode ASCII
 */
export function normalizeDomainRule(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z]+:\/\//i, '');
  s = s.split(/[/?#]/)[0];
  if (s.startsWith('*.')) s = s.slice(2);
  else if (s.startsWith('.')) s = s.slice(1);
  if (!s.startsWith('[')) {
    s = s.replace(/:\d+$/, '');
  }
  s = s.replace(/\.+$/, '');
  if (!s) return '';
  try {
    const u = new URL(`http://${s}`);
    return u.hostname.toLowerCase();
  } catch {
    return s;
  }
}

export function decodeBase64Utf8(input) {
  let b64 = String(input || '').trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Извлекает метаданные (#profile-title, #announce, #subscription-userinfo) из текста подписки
 */
export function extractSubscriptionMeta(text) {
  const meta = { title: '', announce: '', userinfo: '' };
  const lines = String(text || '').split(/\r?\n/).slice(0, 25);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('#')) continue;
    const m = line.match(/^#(profile-title|announce|subscription-userinfo)\s*:\s*(.+)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    let val = m[2].trim();
    if (val.startsWith('base64:')) {
      try {
        val = decodeBase64Utf8(val.slice(7));
      } catch {
        // оставляем исходное значение
      }
    }
    if (key === 'profile-title') meta.title = val;
    if (key === 'announce') meta.announce = val;
    if (key === 'subscription-userinfo') meta.userinfo = val;
  }
  return meta;
}

/**
 * Проверяет, является ли узел фиктивной заглушкой портала (00000000-... @ 127.0.0.1:1)
 */
export function isDummyPlaceholderUri(uri) {
  return /00000000-0000-0000-0000-000000000000@127\.0\.0\.1:1\b/i.test(uri);
}

function extractHostFromAtPart(hostPart) {
  const clean = String(hostPart || '').split(/[?#]/)[0].trim();
  if (clean.startsWith('[')) {
    const end = clean.indexOf(']');
    return end !== -1 ? clean.slice(1, end) : clean;
  }
  const idx = clean.lastIndexOf(':');
  return idx !== -1 ? clean.slice(0, idx) : clean;
}

function makeNodeId() {
  return `srv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Парсит одиночную ссылку (socks5://, http://, https://, vless://, hy2://, vmess://, trojan://, ss://, tuic://)
 */
export function parseProxyUri(rawUri, localBridgePort = DEFAULT_BRIDGE_PORT) {
  const trimmed = String(rawUri || '').trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  try {
    const schemeMatch = trimmed.match(/^([a-zA-Z0-9+.-]+):\/\//);
    if (!schemeMatch) return null;
    const scheme = schemeMatch[1].toLowerCase();

    if (['http', 'https', 'socks', 'socks4', 'socks5', 'socks5h'].includes(scheme)) {
      const url = new URL(trimmed);
      if ((scheme === 'https' || scheme === 'http') && /(^|\.)(t|telegram)\.me$/i.test(url.hostname) && /^\/(socks|proxy)$/i.test(url.pathname)) {
        const q = url.searchParams;
        const srv = q.get('server');
        const prt = Number(q.get('port')) || 1080;
        if (!srv) return null;
        const user = q.get('user') || '';
        const pass = q.get('pass') || '';
        const needsBridge = Boolean(user);
        return {
          id: makeNodeId(),
          name: `Telegram SOCKS5 (${srv})`,
          country: guessCountryFromName(srv),
          flag: '🌐',
          protocol: 'SOCKS5',
          displayProto: 'SOCKS5',
          host: srv,
          port: prt,
          remoteHost: `${srv}:${prt}`,
          username: user,
          password: pass,
          requiresBridge: needsBridge,
          coreType: needsBridge ? 'sing-box' : 'direct',
          rawUri: trimmed,
          latency: null
        };
      }

      const protoMap = {
        http: 'PROXY',
        https: 'HTTPS',
        socks: 'SOCKS5',
        socks4: 'SOCKS4',
        socks5: 'SOCKS5',
        socks5h: 'SOCKS5'
      };
      const username = decodeURIComponent(url.username || '');
      const password = decodeURIComponent(url.password || '');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const port = Number(url.port) || (scheme === 'https' ? 443 : scheme.startsWith('socks') ? 1080 : 8080);
      const name = decodeURIComponent(url.hash.replace(/^#/, '')) || `${host}:${port}`;
      const isSocksWithAuth = protoMap[scheme] === 'SOCKS5' && Boolean(username);

      return {
        id: makeNodeId(),
        name,
        country: guessCountryFromName(name),
        flag: extractLeadingFlag(name) || guessFlagFromName(name),
        protocol: protoMap[scheme],
        displayProto: scheme.toUpperCase(),
        host,
        port,
        remoteHost: `${host}:${port}`,
        username,
        password,
        requiresBridge: isSocksWithAuth,
        coreType: isSocksWithAuth ? 'sing-box' : 'direct',
        latency: null,
        rawUri: trimmed,
        note: isSocksWithAuth ? `SOCKS5 с авторизацией (${host}:${port}) → локальный мост` : ''
      };
    }

    if (['vless', 'vmess', 'hy2', 'hysteria2', 'trojan', 'ss', 'tuic'].includes(scheme)) {
      let name = `${scheme.toUpperCase()} Node`;
      let remoteHost = '';

      if (scheme === 'vmess') {
        const b64 = trimmed.slice('vmess://'.length).split('#')[0];
        const decoded = JSON.parse(decodeBase64Utf8(b64));
        name = decoded.ps || `${decoded.add}:${decoded.port}`;
        remoteHost = decoded.add ? `${decoded.add}:${decoded.port || 443}` : '';
      } else {
        const hashIdx = trimmed.indexOf('#');
        if (hashIdx !== -1) {
          try {
            name = decodeURIComponent(trimmed.slice(hashIdx + 1)) || name;
          } catch {
            name = trimmed.slice(hashIdx + 1) || name;
          }
        }
        const atIdx = trimmed.lastIndexOf('@');
        if (atIdx !== -1) {
          const cleanHostPart = trimmed.slice(atIdx + 1).split(/[?#]/)[0];
          const h = extractHostFromAtPart(cleanHostPart);
          if (h) remoteHost = cleanHostPart;
        }
      }

      const displayProto = scheme === 'hy2' || scheme === 'hysteria2' ? 'Hysteria2' : scheme.toUpperCase();
      return {
        id: makeNodeId(),
        name,
        country: guessCountryFromName(name),
        flag: extractLeadingFlag(name) || guessFlagFromName(name),
        protocol: 'SOCKS5',
        displayProto,
        host: '127.0.0.1',
        port: localBridgePort,
        remoteHost: remoteHost || 'remote',
        username: '',
        password: '',
        requiresBridge: true,
        coreType: 'auto',
        latency: null,
        rawUri: trimmed,
        note: `${displayProto} (${remoteHost || 'URI'}) → локальное ядро`
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Разбирает содержимое подписки или файла (.conf, .json, .yaml, .yml, .txt):
 * Возвращает { nodes, providerUrls, meta }
 */
export function parseSubscriptionDetailed(rawText, localBridgePort = DEFAULT_BRIDGE_PORT, fallbackName = '') {
  let text = String(rawText || '').trim();
  if (!text) return { nodes: [], providerUrls: [], meta: { title: '', announce: '', userinfo: '' } };

  const cleanFallback = fallbackName ? fallbackName.replace(/\.[^.]+$/, '') : '';
  const meta = extractSubscriptionMeta(text);

  if (
    !text.includes('://') &&
    !text.startsWith('[') &&
    !text.startsWith('{') &&
    !/^(proxies|proxy-providers|mixed-port|port)\s*:/m.test(text) &&
    !/^\[Peer\]/im.test(text)
  ) {
    try {
      const decoded = decodeBase64Utf8(text);
      if (
        decoded.includes('://') ||
        decoded.trim().startsWith('{') ||
        decoded.trim().startsWith('[') ||
        /^(proxies|proxy-providers)\s*:/m.test(decoded) ||
        /^\[Peer\]/im.test(decoded)
      ) {
        text = decoded.trim();
        const decodedMeta = extractSubscriptionMeta(text);
        if (!meta.title && decodedMeta.title) meta.title = decodedMeta.title;
        if (!meta.announce && decodedMeta.announce) meta.announce = decodedMeta.announce;
      }
    } catch {
      // не Base64
    }
  }

  // 1. WireGuard / AmneziaWG .conf ([Interface] + [Peer])
  if (/^\[Peer\]/im.test(text) || /^Endpoint\s*=/im.test(text)) {
    const wgNodes = parseWireGuardConf(text, localBridgePort, cleanFallback);
    if (wgNodes.length > 0) return { nodes: wgNodes, providerUrls: [], meta };
  }

  // 2. JSON: Xray / HAPP / WireGuard JSON / sing-box / INCY
  if (text.startsWith('[') || text.startsWith('{')) {
    const jsonNodes = parseJsonConfigs(text, localBridgePort, cleanFallback);
    if (jsonNodes.length > 0) return { nodes: jsonNodes, providerUrls: [], meta };
  }

  // 3. Clash / Mihomo / FlClash YAML (proxies: и proxy-providers:)
  if (/^(proxies|proxy-providers)\s*:/m.test(text)) {
    const clashResult = parseClashYaml(text, localBridgePort);
    if (clashResult.nodes.length > 0 || clashResult.providerUrls.length > 0) {
      return { nodes: clashResult.nodes, providerUrls: clashResult.providerUrls, meta };
    }
  }

  // 4. Список URI
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const realNodes = [];
  let dummyCount = 0;

  for (const line of lines) {
    if (line.startsWith('#')) continue;
    if (isDummyPlaceholderUri(line)) {
      dummyCount++;
      continue;
    }
    const node = parseProxyUri(line, localBridgePort);
    if (node) realNodes.push(node);
  }

  if (realNodes.length === 0 && dummyCount > 0) {
    const errText = meta.announce || 'Эта ссылка ведёт на веб-страницу подключения провайдера, а не на прямой список серверов.';
    throw new Error(errText);
  }

  return { nodes: realNodes, providerUrls: [], meta };
}

export function parseSubscriptionContent(rawText, localBridgePort = DEFAULT_BRIDGE_PORT, fallbackName = '') {
  return parseSubscriptionDetailed(rawText, localBridgePort, fallbackName).nodes;
}

function parseJsonConfigs(text, localBridgePort, cleanFallback) {
  try {
    const json = JSON.parse(text);
    const items = Array.isArray(json) ? json : (Array.isArray(json.servers) ? json.servers : [json]);
    const nodes = [];

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;

      // Прямой объект сервера { host/server, port, name, protocol/type }
      if (!item.outbounds && !item.endpoints && (item.host || item.server) && item.port) {
        const rawProto = String(item.protocol || item.type || 'SOCKS5').toLowerCase();
        const isNative = ['socks5', 'socks4', 'http', 'https', 'proxy'].includes(rawProto);
        const displayProto = rawProto === 'hysteria2' || rawProto === 'hysteria' ? 'Hysteria2' : rawProto.toUpperCase();
        const name = (item.name || item.remarks || cleanFallback || `${item.host || item.server}:${item.port}`).trim();
        const hasAuth = Boolean(item.username);
        const needsBridge = !isNative || (rawProto === 'socks5' && hasAuth);
        nodes.push({
          id: makeNodeId(),
          name,
          country: guessCountryFromName(name),
          flag: extractLeadingFlag(name) || guessFlagFromName(name),
          protocol: isNative ? (rawProto === 'http' || rawProto === 'proxy' ? 'PROXY' : rawProto.toUpperCase()) : 'SOCKS5',
          displayProto,
          host: isNative ? (item.host || item.server) : '127.0.0.1',
          port: isNative ? Number(item.port) : localBridgePort,
          remoteHost: `${item.server || item.host}:${item.port}`,
          username: item.username || '',
          password: item.password || '',
          requiresBridge: needsBridge,
          coreType: needsBridge ? 'sing-box' : 'direct',
          rawConfig: needsBridge && !isNative ? item : undefined,
          latency: null,
          note: `${displayProto} (${item.host || item.server}:${item.port})`
        });
        continue;
      }

      const outbounds = Array.isArray(item.outbounds) ? item.outbounds : [];
      const endpoints = Array.isArray(item.endpoints) ? item.endpoints : [];

      // Вариант 1: Xray JSON (outbounds[].protocol)
      const xrayProxy = outbounds.find(
        (o) => o.protocol && (o.tag === 'proxy' || !['freedom', 'blackhole', 'dns'].includes(String(o.protocol).toLowerCase()))
      );
      if (xrayProxy && xrayProxy.protocol) {
        const inbounds = Array.isArray(item.inbounds) ? item.inbounds : [];
        const socksIn = inbounds.find((i) => i.protocol === 'socks' || i.protocol === 'mixed');
        const httpIn = inbounds.find((i) => i.protocol === 'http');
        const localHost = socksIn?.listen || httpIn?.listen || '127.0.0.1';
        const localPort = Number(socksIn?.port || httpIn?.port || localBridgePort);
        const localProto = socksIn ? 'SOCKS5' : httpIn ? 'PROXY' : 'SOCKS5';

        const rawProto = String(xrayProxy.protocol).toLowerCase();
        const displayProto =
          rawProto === 'hysteria' || rawProto === 'hysteria2'
            ? 'Hysteria2'
            : rawProto === 'wireguard'
              ? 'WireGuard'
              : rawProto.toUpperCase();

        const peerEndpoint = xrayProxy.settings?.peers?.[0]?.endpoint || '';
        const rawAddress = typeof xrayProxy.settings?.address === 'string' ? xrayProxy.settings.address : '';
        const vnext = xrayProxy.settings?.vnext?.[0];
        const srv = xrayProxy.settings?.servers?.[0];
        const remoteHost =
          rawAddress ||
          (vnext ? `${vnext.address}:${vnext.port || ''}` : '') ||
          (srv ? `${srv.address}:${srv.port || ''}` : '') ||
          peerEndpoint ||
          '';

        const name = (item.remarks || cleanFallback || xrayProxy.tag || remoteHost || displayProto).trim();
        nodes.push(makeBridgeNode({
          name,
          displayProto,
          localProto,
          localHost,
          localPort,
          remoteHost,
          coreType: 'xray',
          rawConfig: item
        }));
        continue;
      }

      // Вариант 2: sing-box endpoints (WireGuard / Tailscale)
      const sbInbounds = Array.isArray(item.inbounds) ? item.inbounds : [];
      const mixedIn = sbInbounds.find((i) => i.type === 'mixed' || i.type === 'socks');
      const sbHost = (mixedIn?.listen && mixedIn.listen !== '0.0.0.0') ? mixedIn.listen : '127.0.0.1';
      const sbPort = Number(mixedIn?.listen_port || localBridgePort);

      for (const ep of endpoints) {
        if (!ep?.type) continue;
        const t = String(ep.type).toLowerCase();
        if (t !== 'wireguard') continue;
        const peer = ep.peers?.[0];
        const remoteHost = peer ? `${peer.address}:${peer.port || 51820}` : '';
        const name = (item.remarks || ep.tag || cleanFallback || remoteHost || 'WireGuard').trim();
        nodes.push(makeBridgeNode({
          name,
          displayProto: 'WireGuard',
          localProto: 'SOCKS5',
          localHost: sbHost,
          localPort: sbPort,
          remoteHost,
          coreType: 'sing-box',
          rawConfig: item
        }));
      }

      // Вариант 3: sing-box / INCY конфиг (outbounds[].type)
      const proxyOutbounds = outbounds.filter((o) => {
        if (!o?.type) return false;
        const t = String(o.type).toLowerCase();
        return !['direct', 'block', 'dns', 'selector', 'urltest'].includes(t);
      });
      for (const out of proxyOutbounds) {
        const t = String(out.type).toLowerCase();
        const displayProto = t === 'hysteria2' || t === 'hysteria' ? 'Hysteria2' : t.toUpperCase();
        const peer = out.peers?.[0];
        const remoteHost = out.server
          ? `${out.server}${out.server_port ? ':' + out.server_port : ''}`
          : (peer ? `${peer.address || peer.server}:${peer.port || ''}` : '');
        const name = (item.remarks || out.tag || cleanFallback || remoteHost || displayProto).trim();

        // If the sing-box config has multiple outbounds, wrap single outbound clone when picking one
        const singleConfig = proxyOutbounds.length > 1
          ? {
              ...item,
              outbounds: [
                { ...out, tag: 'proxy' },
                { type: 'direct', tag: 'direct' }
              ],
              route: { ...(item.route || {}), final: 'proxy' }
            }
          : item;

        nodes.push(makeBridgeNode({
          name,
          displayProto,
          localProto: 'SOCKS5',
          localHost: sbHost,
          localPort: sbPort,
          remoteHost,
          coreType: 'sing-box',
          rawConfig: singleConfig
        }));
      }
    }

    return nodes;
  } catch {
    return [];
  }
}

function parseYamlScalar(raw) {
  const s = String(raw || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  return s;
}

/**
 * Парсер Clash / Mihomo / FlClash YAML с поддержкой вложенных полей (ws-opts, reality-opts, grpc-opts)
 */
function parseClashYaml(yamlText, defaultBridgePort) {
  const lines = String(yamlText || '').split(/\r?\n/);

  let bridgePort = defaultBridgePort;
  for (const rawLine of lines.slice(0, 40)) {
    const pm = rawLine.match(/^(mixed-port|socks-port|port)\s*:\s*(\d+)/i);
    if (pm && Number(pm[2]) > 0) {
      bridgePort = Number(pm[2]);
      if (pm[1].toLowerCase() === 'mixed-port') break;
    }
  }

  const rawObjects = [];
  const providerUrls = [];

  let inProxies = false;
  let proxyItemIndent = -1;
  let current = null;
  let nestedKey = null;
  let nestedIndent = -1;

  const flushCurrent = () => {
    if (current && (current.name || current.server) && current.type) {
      rawObjects.push(current);
    }
    current = null;
    nestedKey = null;
    nestedIndent = -1;
  };

  const assignField = (target, lineStr) => {
    const idx = lineStr.indexOf(':');
    if (idx === -1) return false;
    const k = lineStr.slice(0, idx).trim().toLowerCase();
    const v = lineStr.slice(idx + 1).trim();
    if (!k) return false;
    if (v === '' || v === '|' || v === '>') {
      if (typeof target[k] !== 'object' || target[k] === null) target[k] = {};
      return k;
    }
    target[k] = parseYamlScalar(v);
    return false;
  };

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.search(/\S/);
    const trimmed = rawLine.trim();

    if (/^proxies\s*:/i.test(rawLine)) {
      inProxies = true;
      proxyItemIndent = -1;
      flushCurrent();
      continue;
    }

    if (inProxies) {
      if (indent === 0 && !trimmed.startsWith('-')) {
        flushCurrent();
        inProxies = false;
      } else {
        const listItemMatch = rawLine.match(/^(\s*)-\s*(.*)$/);
        if (listItemMatch) {
          const dashIndent = listItemMatch[1].length;
          if (proxyItemIndent === -1) proxyItemIndent = dashIndent;
          if (dashIndent === proxyItemIndent) {
            flushCurrent();
            current = {};
            const rest = listItemMatch[2].trim();
            if (rest.startsWith('{') && rest.endsWith('}')) {
              try {
                const parsedInline = JSON.parse(rest);
                Object.assign(current, parsedInline);
                continue;
              } catch {
                // inline flow-style YAML key:val pairs
                for (const part of rest.slice(1, -1).split(',')) {
                  assignField(current, part);
                }
                continue;
              }
            }
            assignField(current, rest);
            continue;
          }
        }

        if (current && proxyItemIndent !== -1) {
          if (indent === proxyItemIndent + 2) {
            nestedKey = null;
            nestedIndent = -1;
            const openedSub = assignField(current, trimmed);
            if (openedSub) {
              nestedKey = openedSub;
              nestedIndent = indent;
            }
          } else if (nestedKey && indent > nestedIndent && current[nestedKey] && typeof current[nestedKey] === 'object') {
            assignField(current[nestedKey], trimmed);
          }
        }
      }
    }
  }
  flushCurrent();

  // Разбор proxy-providers
  let inProviders = false;
  let inPayload = false;
  let payloadIndent = -1;
  let currentProvider = null;

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.search(/\S/);
    const trimmed = rawLine.trim();

    if (/^proxy-providers\s*:/i.test(rawLine)) {
      inProviders = true;
      inPayload = false;
      payloadIndent = -1;
      continue;
    }

    if (!inProviders) continue;

    if (indent === 0 && !trimmed.startsWith('-')) {
      flushCurrent();
      inProviders = false;
      inPayload = false;
      continue;
    }

    if (indent === 2 && trimmed.endsWith(':')) {
      flushCurrent();
      inPayload = false;
      payloadIndent = -1;
      currentProvider = trimmed.slice(0, -1);
      continue;
    }

    if (indent === 4 && /^url\s*:\s*(.+)$/i.test(trimmed)) {
      const u = String(parseYamlScalar(trimmed.replace(/^url\s*:\s*/i, '')));
      if (/^https?:\/\//i.test(u) && !providerUrls.some((p) => p.url === u)) {
        providerUrls.push({ name: currentProvider || 'provider', url: u });
      }
      continue;
    }

    if (indent === 4 && /^payload\s*:/i.test(trimmed)) {
      inPayload = true;
      payloadIndent = -1;
      flushCurrent();
      continue;
    }

    if (indent <= 4 && !trimmed.startsWith('-')) {
      flushCurrent();
      inPayload = false;
      payloadIndent = -1;
      continue;
    }

    if (inPayload) {
      const listItemMatch = rawLine.match(/^(\s*)-\s*(.*)$/);
      if (listItemMatch) {
        const dashIndent = listItemMatch[1].length;
        if (payloadIndent === -1) payloadIndent = dashIndent;
        if (dashIndent === payloadIndent) {
          flushCurrent();
          current = {};
          assignField(current, listItemMatch[2].trim());
          continue;
        }
      }
      if (current && payloadIndent !== -1 && indent === payloadIndent + 2) {
        assignField(current, trimmed);
      }
    }
  }
  flushCurrent();

  const nodes = rawObjects.map((obj) => {
    const t = String(obj.type).toLowerCase();
    const displayProto =
      t === 'hysteria2' || t === 'hysteria'
        ? 'Hysteria2'
        : t === 'wireguard'
          ? 'WireGuard'
          : t.toUpperCase();
    const isNative = t === 'socks5' || t === 'http' || t === 'https';
    const hasAuth = Boolean(obj.username);
    const needsBridge = !isNative || (t === 'socks5' && hasAuth);
    const name = String(obj.name || `${obj.server}:${obj.port || ''}`);
    const remoteHost = obj.port ? `${obj.server}:${obj.port}` : String(obj.server || '');

    return {
      id: makeNodeId(),
      name,
      country: guessCountryFromName(name),
      flag: extractLeadingFlag(name) || guessFlagFromName(name),
      protocol: isNative ? (t === 'http' ? 'PROXY' : t.toUpperCase()) : 'SOCKS5',
      displayProto,
      host: isNative ? String(obj.server || '127.0.0.1') : '127.0.0.1',
      port: isNative ? Number(obj.port || 1080) : bridgePort,
      remoteHost,
      username: String(obj.username || ''),
      password: String(obj.password || ''),
      requiresBridge: needsBridge,
      coreType: needsBridge ? 'sing-box' : 'direct',
      rawConfig: needsBridge ? obj : undefined,
      latency: null,
      note: isNative
        ? `${displayProto} (${remoteHost})`
        : `${displayProto} (${remoteHost}) → локальное ядро`
    };
  });

  return { nodes, providerUrls };
}

function makeBridgeNode({ name, displayProto, localProto, localHost, localPort, remoteHost, coreType = 'auto', rawConfig }) {
  return {
    id: makeNodeId(),
    name,
    country: guessCountryFromName(name),
    flag: extractLeadingFlag(name) || guessFlagFromName(name),
    protocol: localProto,
    displayProto,
    host: localHost,
    port: localPort,
    remoteHost,
    username: '',
    password: '',
    requiresBridge: true,
    coreType,
    rawConfig,
    latency: null,
    note: remoteHost
      ? `${displayProto} (${remoteHost}) → локальное ядро`
      : `${displayProto} → локальное ядро`
  };
}

function parseWireGuardConf(confText, localBridgePort, fallbackName = '') {
  const nodes = [];
  const endpoints = [...confText.matchAll(/^Endpoint\s*=\s*([^\r\n#;]+)/gim)];
  const isAmnezia = /^(Jc|Jmin|Jmax|S1|S2|H1|H2|H3|H4|I1)\s*=/im.test(confText);
  const protoLabel = isAmnezia ? 'AmneziaWG' : 'WireGuard';

  const commentMatch = confText.match(/^#\s*(?:Name|Title)\s*[:=]\s*(.+)$/im);
  const commentName = commentMatch ? commentMatch[1].trim() : '';

  endpoints.forEach((m, idx) => {
    const endpoint = m[1].trim();
    const baseName = fallbackName || commentName || protoLabel;
    const name = endpoints.length > 1 ? `${baseName} #${idx + 1}` : baseName;
    nodes.push(makeBridgeNode({
      name,
      displayProto: protoLabel,
      localProto: 'SOCKS5',
      localHost: '127.0.0.1',
      localPort: localBridgePort,
      remoteHost: endpoint,
      coreType: 'sing-box',
      rawConfig: confText
    }));
  });
  return nodes;
}

/**
 * Разворачивает ссылки happ://, incy://, sub://, а также GitHub /blob/ ссылки в прямой URL
 */
export function unwrapSubscriptionInput(rawInput) {
  let input = String(rawInput || '').trim();

  const ghBlob = input.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
  if (ghBlob) {
    input = `https://raw.githubusercontent.com/${ghBlob[1]}/${ghBlob[2]}/${ghBlob[3]}`;
  }

  const deepMatch = input.match(/^(happ|incy|sub):\/\/(add\/|sub\/)?(.+)$/i);
  if (!deepMatch) return { url: /^https?:\/\//i.test(input) ? input : null, raw: input };

  const scheme = deepMatch[1].toLowerCase();
  const rest = deepMatch[3].trim();

  if (/^https?:\/\//i.test(rest)) {
    return { url: rest, raw: input, clientHint: scheme };
  }

  if (scheme === 'happ' && /^crypt\d*\//i.test(rest)) {
    throw new Error('Зашифрованная ссылка happ://crypt работает только внутри приложения Happ. Вставьте обычную https://-ссылку подписки.');
  }

  try {
    const decoded = decodeBase64Utf8(rest.split('#')[0]);
    if (/^https?:\/\//i.test(decoded.trim())) {
      return { url: decoded.trim(), raw: input, clientHint: scheme };
    }
    return { url: null, raw: decoded, clientHint: scheme };
  } catch {
    return { url: null, raw: input, clientHint: scheme };
  }
}

function extractLeadingFlag(text) {
  const m = String(text || '').match(/([\u{1F1E6}-\u{1F1FF}]{2})/u);
  return m ? m[1] : '';
}

function guessCountryFromName(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('норвег') || s.includes('norway') || s.includes('🇳🇴')) return 'NO';
  if (s.includes('нидерланд') || s.includes('nether') || s.includes('nederland') || s.includes('🇳🇱')) return 'NL';
  if (s.includes('герман') || s.includes('german') || s.includes('frankfurt') || s.includes('🇩🇪')) return 'DE';
  if (s.includes('финлянд') || s.includes('finland') || s.includes('🇫🇮')) return 'FI';
  if (s.includes('сша') || s.includes('usa') || s.includes('united states') || s.includes('🇺🇸')) return 'US';
  if (s.includes('австрал') || s.includes('australia') || s.includes('🇦🇺')) return 'AU';
  if (s.includes('великобрит') || s.includes('london') || s.includes('🇬🇧')) return 'GB';
  if (s.includes('швец') || s.includes('sweden') || s.includes('🇸🇪')) return 'SE';
  if (s.includes('польш') || s.includes('poland') || s.includes('🇵🇱')) return 'PL';
  if (s.includes('эстон') || s.includes('estonia') || s.includes('🇪🇪')) return 'EE';
  if (s.includes('серб') || s.includes('serbia') || s.includes('🇷🇸')) return 'RS';
  return 'GL';
}

function guessFlagFromName(name) {
  const map = {
    NO: '🇳🇴', NL: '🇳🇱', DE: '🇩🇪', FI: '🇫🇮', US: '🇺🇸',
    AU: '🇦🇺', GB: '🇬🇧', SE: '🇸🇪', PL: '🇵🇱', EE: '🇪🇪', RS: '🇷🇸', GL: '🌐'
  };
  return map[guessCountryFromName(name)] || '🌐';
}
