// background.js — Service Worker LAZEYKA v2.1.0 (MV3, stateless + Native VPN Core)

import {
  DEFAULT_STATE,
  SITE_CHECKS,
  parseProxyUri,
  parseSubscriptionDetailed,
  decodeBase64Utf8,
  unwrapSubscriptionInput,
  normalizeDomainRule
} from './shared/defaults.js';
import { buildPacScript } from './shared/pac.js';

const STORAGE_KEY = 'lazeyka_state';
const SW_VERSION = '2.1.0';
const NATIVE_HOST_NAME = 'com.lazeyka.bridge';

let nativePort = null;
let reqSeq = 1;
const pendingNativeReqs = new Map();
const authTriedRequests = new Map();

async function getState() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const stored = res[STORAGE_KEY] || {};
  return {
    ...DEFAULT_STATE,
    ...stored,
    killSwitch: stored.killSwitch !== undefined ? Boolean(stored.killSwitch) : true,
    theme: {
      ...DEFAULT_STATE.theme,
      ...(stored.theme || {})
    }
  };
}

async function saveState(patch) {
  const current = await getState();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

async function appendLog(level, message) {
  const state = await getState();
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
    level,
    message
  };
  const logs = [entry, ...(state.logs || [])].slice(0, 120);
  await saveState({ logs });
}

async function updateBadge(connected, isError = false) {
  if (isError) {
    await chrome.action.setBadgeText({ text: 'ERR' });
    await chrome.action.setBadgeBackgroundColor({ color: '#f87171' });
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    return;
  }
  await chrome.action.setBadgeText({ text: connected ? 'ON' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#34d399' });
  await chrome.action.setBadgeTextColor({ color: '#06140e' });
}

async function applyWebRTCSetting(enabled) {
  try {
    if (!chrome.privacy?.network?.webRTCIPHandlingPolicy) return;
    if (enabled) {
      await chrome.privacy.network.webRTCIPHandlingPolicy.set({
        value: 'disable_non_proxied_udp'
      });
    } else {
      await chrome.privacy.network.webRTCIPHandlingPolicy.clear({});
    }
  } catch {
    // Игнорируем, если политика ограничена браузером
  }
}

function formatNativeError(err) {
  const msg = err?.message || String(err || '');
  if (/not found|native messaging host/i.test(msg)) {
    return 'Нативный мост LAZEYKA не зарегистрирован. Запустите native-host\\install.ps1 (или укажите готовый локальный SOCKS5/HTTP прокси).';
  }
  return msg;
}

function ensureNativePort() {
  if (nativePort) return nativePort;
  const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  nativePort = port;

  port.onMessage.addListener((msg) => {
    if (msg?.reqId && pendingNativeReqs.has(msg.reqId)) {
      const pending = pendingNativeReqs.get(msg.reqId);
      pendingNativeReqs.delete(msg.reqId);
      clearTimeout(pending.timer);
      pending.resolve(msg);
      return;
    }

    if (msg?.event === 'core_exit') {
      void handleUnexpectedCoreExit(msg);
    }
  });

  port.onDisconnect.addListener(() => {
    const discErr = chrome.runtime.lastError?.message || 'Соединение с нативным ядром закрыто';
    if (nativePort === port) nativePort = null;

    for (const [id, pending] of pendingNativeReqs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(formatNativeError(new Error(discErr))));
      pendingNativeReqs.delete(id);
    }

    void handleUnexpectedPortDisconnect(discErr);
  });

  return port;
}

async function handleUnexpectedCoreExit(msg) {
  const state = await getState();
  if (!state.connected || state.tunnelInfo?.mode !== 'native') return;
  const reason = msg?.error ? `Ядро остановилось: ${msg.error}` : `Ядро завершилось с кодом ${msg?.code}`;
  await chrome.proxy.settings.clear({ scope: 'regular' }).catch(() => {});
  await applyWebRTCSetting(false);
  await saveState({
    connected: false,
    connectedSince: null,
    tunnelInfo: null,
    lastError: reason
  });
  await updateBadge(false, true);
  await appendLog('err', reason);
}

async function handleUnexpectedPortDisconnect(discErr) {
  const state = await getState();
  if (!state.connected || state.tunnelInfo?.mode !== 'native') return;
  const reason = formatNativeError(new Error(discErr));
  await chrome.proxy.settings.clear({ scope: 'regular' }).catch(() => {});
  await applyWebRTCSetting(false);
  await saveState({
    connected: false,
    connectedSince: null,
    tunnelInfo: null,
    lastError: reason
  });
  await updateBadge(false, true);
  await appendLog('err', reason);
}

function sendNativeViaPort(cmd, payload = {}, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = ensureNativePort();
    } catch (err) {
      reject(new Error(formatNativeError(err)));
      return;
    }

    const reqId = `req-${Date.now()}-${reqSeq++}`;
    const timer = setTimeout(() => {
      pendingNativeReqs.delete(reqId);
      reject(new Error(`Таймаут ответа нативного моста (${cmd})`));
    }, timeoutMs);

    pendingNativeReqs.set(reqId, { resolve, reject, timer });
    try {
      port.postMessage({ cmd, reqId, ...payload });
    } catch (err) {
      clearTimeout(timer);
      pendingNativeReqs.delete(reqId);
      reject(new Error(formatNativeError(err)));
    }
  });
}

async function sendNativeOneShot(cmd, payload = {}) {
  if (nativePort) {
    return await sendNativeViaPort(cmd, payload);
  }
  try {
    return await chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { cmd, ...payload });
  } catch (err) {
    throw new Error(formatNativeError(err));
  }
}

async function stopNativeBridge() {
  const port = nativePort;
  if (port) {
    try {
      await sendNativeViaPort('stop', {}, 2500).catch(() => {});
    } finally {
      nativePort = null;
      try { port.disconnect(); } catch {}
    }
  } else {
    await sendNativeOneShot('stop').catch(() => {});
  }
}

function isLegacyBridgeNode(server) {
  if (!server) return false;
  if (server.rawConfig || server.rawUri) return false;
  const isLocal = server.host === '127.0.0.1' || server.host === 'localhost';
  const noteHasBridge = String(server.note || '').includes('→');
  const tunnelDisplay = ['VLESS', 'VMESS', 'HYSTERIA2', 'TROJAN', 'SS', 'WIREGUARD', 'AMNEZIAWG', 'TUIC'].includes(
    String(server.displayProto || '').toUpperCase()
  );
  return isLocal && (noteHasBridge || tunnelDisplay);
}

function needsNativeCore(server) {
  if (!server) return false;
  if (server.requiresBridge) return true;
  if (server.rawConfig) return true;
  if (server.rawUri && /^(vless|vmess|hy2|hysteria2|trojan|ss|tuic):\/\//i.test(server.rawUri)) return true;
  if (server.protocol === 'SOCKS5' && Boolean(server.username)) return true;
  return false;
}

async function probeHostPort(host, port) {
  try {
    const res = await sendNativeOneShot('probe', {
      targets: [{ id: 'target', host, port: Number(port) }]
    });
    return res?.results?.target || { ok: false, ms: null };
  } catch {
    return null; // Native host unavailable
  }
}

async function disconnectTunnel(logMessage = 'VPN отключён') {
  await stopNativeBridge();
  await chrome.proxy.settings.clear({ scope: 'regular' });
  await applyWebRTCSetting(false);
  const next = await saveState({
    connected: false,
    connectedSince: null,
    tunnelInfo: null,
    exitIpInfo: null,
    lastError: null
  });
  await updateBadge(false);
  if (logMessage) await appendLog('warn', logMessage);
  return next;
}

async function applyProxyConnection(state, options = {}) {
  const server = state.servers.find((s) => s.id === state.activeServerId) || state.servers[0];
  if (!server) {
    throw new Error('Нет выбранного сервера. Добавьте сервер или подписку.');
  }

  let effectiveHost = server.host;
  let effectivePort = Number(server.port);
  let effectiveProto = server.protocol || 'SOCKS5';
  let tunnelInfo = {
    mode: 'direct',
    engine: effectiveProto,
    host: effectiveHost,
    port: effectivePort,
    nodeId: server.id
  };

  const legacyBridge = isLegacyBridgeNode(server);
  const useNative = needsNativeCore(server);

  if (legacyBridge) {
    const probe = await probeHostPort(server.host, server.port);
    if (probe && probe.ok) {
      tunnelInfo = {
        mode: 'external',
        engine: 'External SOCKS5',
        host: server.host,
        port: Number(server.port),
        nodeId: server.id
      };
    } else {
      throw new Error(
        `Узел «${server.name}» импортирован в старой версии без конфига, а локальный порт ${server.host}:${server.port} не открыт. Переимпортируйте файл или ссылку.`
      );
    }
  } else if (useNative) {
    const shouldRestartCore =
      options.forceRestartCore ||
      !state.connected ||
      state.tunnelInfo?.mode !== 'native' ||
      state.tunnelInfo?.nodeId !== server.id ||
      !nativePort;

    if (shouldRestartCore) {
      const startRes = await sendNativeViaPort('start', {
        node: server,
        dnsProvider: state.dnsProvider || 'cloudflare'
      }, 8000);
      if (!startRes?.ok) {
        throw new Error(startRes?.error || 'Не удалось запустить локальное VPN-ядро');
      }
      effectiveHost = '127.0.0.1';
      effectivePort = Number(startRes.port);
      effectiveProto = 'SOCKS5';
      tunnelInfo = {
        mode: 'native',
        engine: startRes.engine || 'sing-box',
        host: effectiveHost,
        port: effectivePort,
        pid: startRes.pid || null,
        nodeId: server.id
      };
    } else {
      effectiveHost = '127.0.0.1';
      effectivePort = Number(state.tunnelInfo.port);
      effectiveProto = 'SOCKS5';
      tunnelInfo = state.tunnelInfo;
    }
  } else {
    await stopNativeBridge();
    if (effectiveHost === '127.0.0.1' || effectiveHost === 'localhost') {
      const probe = await probeHostPort(effectiveHost, effectivePort);
      if (probe && !probe.ok) {
        throw new Error(`Локальный прокси ${effectiveHost}:${effectivePort} не запущен`);
      }
    }
  }

  const effectiveServer = {
    ...server,
    effectiveHost,
    effectivePort,
    protocol: effectiveProto
  };

  const pacCode = buildPacScript({
    server: effectiveServer,
    routingMode: state.routingMode,
    customBypassDomains: state.customBypassDomains,
    customProxyDomains: state.customProxyDomains,
    killSwitch: state.killSwitch !== false
  });

  await chrome.proxy.settings.set({
    value: {
      mode: 'pac_script',
      pacScript: { data: pacCode }
    },
    scope: 'regular'
  });

  await applyWebRTCSetting(Boolean(state.webrtcProtection));

  const nextState = await saveState({
    connected: true,
    connectedSince: state.connectedSince || Date.now(),
    activeServerId: server.id,
    tunnelInfo,
    lastError: null
  });
  await updateBadge(true);
  return { state: nextState, server, tunnelInfo };
}

async function connectSafely(state, options = {}) {
  try {
    const res = await applyProxyConnection(state, options);
    await appendLog(
      'ok',
      `VPN включён (${res.server.name} · ${res.tunnelInfo.engine} ${res.tunnelInfo.host}:${res.tunnelInfo.port}, режим: ${res.state.routingMode})`
    );
    void checkExitIp().catch(() => {});
    return res.state;
  } catch (err) {
    await stopNativeBridge().catch(() => {});
    await chrome.proxy.settings.clear({ scope: 'regular' }).catch(() => {});
    await applyWebRTCSetting(false);
    const nextState = await saveState({
      connected: false,
      connectedSince: null,
      tunnelInfo: null,
      exitIpInfo: null,
      lastError: err.message
    });
    await updateBadge(false);
    await appendLog('err', `Не удалось подключиться: ${err.message}`);
    throw Object.assign(new Error(err.message), { state: nextState });
  }
}

async function checkSingleSite(site) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const started = performance.now();
  try {
    const targetHost = new URL(site.url).hostname;
    const resp = await fetch(`${site.url}?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'follow',
      signal: controller.signal
    });
    try { await resp.body?.cancel?.(); } catch {}
    clearTimeout(timer);
    const finalHost = new URL(resp.url || site.url).hostname;
    const ms = Math.max(1, Math.round(performance.now() - started));

    // Проверка на подмену провайдером (редирект на известную страницу блокировки ISP)
    const rootDomain = targetHost.split('.').slice(-2).join('.');
    if (finalHost && !finalHost.endsWith(rootDomain) && /(^|\.)(warning|block|blocked|zapret|eais|rkn|stub|censor|restricted)\./i.test(finalHost)) {
      return { status: 'blocked', ms: null };
    }

    if (resp.status < 500) {
      return { status: 'ok', ms };
    }
    return { status: 'blocked', ms: null };
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') {
      return { status: 'timeout', ms: null };
    }
    return { status: 'blocked', ms: null };
  }
}

async function checkExitIp() {
  const endpoints = [
    {
      url: 'https://ipwho.is/',
      parse: (j) => (j?.success !== false && j?.ip ? { ip: j.ip, country: j.country || '', countryCode: j.country_code || '', isp: j.connection?.isp || '' } : null)
    },
    {
      url: 'https://api.ipify.org?format=json',
      parse: (j) => (j?.ip ? { ip: j.ip, country: '', countryCode: '', isp: '' } : null)
    }
  ];

  for (const ep of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(ep.url, { cache: 'no-store', signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const json = await resp.json();
      const parsed = ep.parse(json);
      if (parsed) {
        const info = { ...parsed, checkedAt: new Date().toLocaleTimeString('ru-RU', { hour12: false }) };
        await saveState({ exitIpInfo: info });
        return info;
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

async function checkAllSites() {
  const results = {};
  await Promise.all(
    SITE_CHECKS.map(async (site) => {
      results[site.id] = await checkSingleSite(site);
    })
  );
  const now = new Date().toLocaleTimeString('ru-RU', { hour12: false });
  await saveState({ siteStatus: results, lastSiteCheckAt: now });
  await checkExitIp().catch(() => {});
  const okCount = Object.values(results).filter((r) => r.status === 'ok').length;
  await appendLog('info', `Проверка доступности: ${okCount} из ${SITE_CHECKS.length} открываются`);
  return results;
}

function extractProbeTarget(server) {
  if (!server) return null;
  if (!needsNativeCore(server) && server.host && server.port) {
    return { id: server.id, host: server.host, port: Number(server.port) };
  }
  const raw = String(server.remoteHost || '').trim();
  if (!raw) return null;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end !== -1) {
      const host = raw.slice(1, end);
      const port = Number(raw.slice(end + 1).replace(/^:/, '')) || 443;
      return { id: server.id, host, port };
    }
  }
  const idx = raw.lastIndexOf(':');
  if (idx !== -1) {
    const host = raw.slice(0, idx);
    const port = Number(raw.slice(idx + 1).split(',')[0].split('-')[0]) || 443;
    return { id: server.id, host, port };
  }
  return { id: server.id, host: raw, port: 443 };
}

async function pingAllServers() {
  const state = await getState();
  const targets = state.servers.map(extractProbeTarget).filter(Boolean);
  if (targets.length === 0) return state;

  const probeRes = await sendNativeOneShot('probe', { targets });
  const map = probeRes?.results || {};
  const servers = state.servers.map((srv) => {
    const r = map[srv.id];
    if (!r) return srv;
    return { ...srv, latency: r.ok ? r.ms : null };
  });
  const next = await saveState({ servers });
  await appendLog('info', `Пинг узлов обновлён (${Object.values(map).filter((x) => x?.ok).length} из ${targets.length} доступны)`);
  return next;
}

async function getOrCreateHwid() {
  const state = await getState();
  if (state.hwid) return state.hwid;
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hwid = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await saveState({ hwid });
  return hwid;
}

async function fetchWithClientHeaders(urlString, userAgent = 'Happ/2.0.0') {
  const ruleId = 9001;
  const canModifyHeaders = Boolean(chrome.declarativeNetRequest?.updateDynamicRules);
  const hwid = await getOrCreateHwid();

  if (canModifyHeaders) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'User-Agent', operation: 'set', value: userAgent },
              { header: 'Accept', operation: 'set', value: '*/*' },
              { header: 'x-hwid', operation: 'set', value: hwid },
              { header: 'x-device-os', operation: 'set', value: 'Windows' },
              { header: 'x-ver-os', operation: 'set', value: '11' },
              { header: 'x-device-model', operation: 'set', value: 'Chrome' }
            ]
          },
          condition: {
            urlFilter: '*',
            resourceTypes: ['xmlhttprequest', 'other']
          }
        }
      ]
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    return await fetch(urlString, { cache: 'no-store', redirect: 'follow', signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (canModifyHeaders) {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [ruleId] }).catch(() => {});
    }
  }
}

async function fetchAndParseUrl(targetUrl, clientHint = '') {
  const uaCandidates = clientHint === 'incy'
    ? ['INCY/2.0.0', 'Happ/2.0.0', 'clash.meta', 'v2rayN/6.0']
    : ['Happ/2.0.0', 'clash.meta', 'INCY/2.0.0', 'v2rayN/6.0', 'FlClash/v0.9.0'];

  let lastStatus = null;
  let lastError = null;
  let bestMeta = { title: '', announce: '', userinfo: '' };

  for (const ua of uaCandidates) {
    try {
      const resp = await fetchWithClientHeaders(targetUrl, ua);
      lastStatus = resp.status;
      if (!resp.ok) continue;

      const text = (await resp.text()).trim();
      const hdrUserInfo = resp.headers.get('subscription-userinfo') || '';
      const rawTitle = resp.headers.get('profile-title');
      let hdrTitle = '';
      if (rawTitle?.startsWith('base64:')) {
        try { hdrTitle = decodeBase64Utf8(rawTitle.slice(7)); } catch { hdrTitle = rawTitle; }
      } else if (rawTitle) {
        hdrTitle = rawTitle;
      }

      const detailed = parseSubscriptionDetailed(text);
      bestMeta = {
        title: hdrTitle || detailed.meta.title || '',
        announce: detailed.meta.announce || '',
        userinfo: hdrUserInfo || detailed.meta.userinfo || ''
      };

      if (detailed.nodes.length > 0 || detailed.providerUrls.length > 0) {
        return { ...detailed, meta: bestMeta };
      }
    } catch (err) {
      lastError = err;
      if (err?.message?.includes('веб-страницу подключения')) {
        throw err;
      }
    }
  }

  if (lastError && !lastStatus) throw lastError;
  if (lastStatus === 404) {
    throw new Error('Сервер вернул 404 (ссылка устарела, удалена или неверный токен)');
  }
  if (lastStatus && lastStatus >= 400) {
    throw new Error(`HTTP ${lastStatus}`);
  }
  throw new Error('Не найдено поддерживаемых узлов по этой ссылке');
}

async function importSubscriptionUrl(rawInput, fileName = '') {
  const unwrapped = fileName ? { url: null, raw: rawInput } : unwrapSubscriptionInput(rawInput);
  let sourceLabel = fileName ? `file://${fileName}` : 'Ручной импорт';
  let titleLabel = fileName ? `📄 ${fileName}` : '';
  let subInfo = '';
  let parsedNodes = [];
  let providerUrls = [];

  if (unwrapped.url) {
    sourceLabel = unwrapped.url;
    const res = await fetchAndParseUrl(unwrapped.url, unwrapped.clientHint);
    parsedNodes = res.nodes;
    providerUrls = res.providerUrls || [];
    titleLabel = res.meta.title || sourceLabel;
    subInfo = res.meta.userinfo || '';
  } else {
    const res = parseSubscriptionDetailed(unwrapped.raw, 10818, fileName);
    parsedNodes = res.nodes;
    providerUrls = res.providerUrls || [];
    if (!titleLabel && res.meta.title) titleLabel = res.meta.title;
    subInfo = res.meta.userinfo || '';
  }

  if (providerUrls.length > 0) {
    const extraResults = await Promise.allSettled(
      providerUrls.slice(0, 6).map((p) => fetchAndParseUrl(p.url, 'clash'))
    );
    for (const r of extraResults) {
      if (r.status === 'fulfilled' && r.value?.nodes?.length) {
        parsedNodes.push(...r.value.nodes);
      }
    }
  }

  if (parsedNodes.length === 0) {
    throw new Error('Не найдено поддерживаемых узлов (conf / json / yaml / vless / hy2 / socks5)');
  }

  const subId = `sub-${Date.now()}`;
  const taggedServers = parsedNodes.map((s) => ({ ...s, subscriptionId: subId }));

  const state = await getState();
  const oldSub = (state.subscriptions || []).find((s) => s.url === sourceLabel);
  const baseServers = oldSub
    ? state.servers.filter((s) => s.subscriptionId !== oldSub.id)
    : state.servers;
  const servers = [...baseServers, ...taggedServers];

  const activeExists = servers.some((s) => s.id === state.activeServerId);
  const nextActiveId = activeExists ? state.activeServerId : taggedServers[0].id;

  const displayName = titleLabel || sourceLabel;
  const subscriptions = [
    {
      id: subId,
      url: sourceLabel,
      title: displayName,
      count: taggedServers.length,
      info: subInfo,
      updatedAt: new Date().toLocaleString('ru-RU')
    },
    ...(state.subscriptions || []).filter((s) => s.url !== sourceLabel)
  ];

  await saveState({ servers, subscriptions, activeServerId: nextActiveId });
  await appendLog('ok', `Импортирована подписка (${displayName}): +${taggedServers.length} серверов`);
  return { added: taggedServers.length, servers };
}

// --- Top-level event listeners (обязательно синхронно для MV3) ---

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEY);
  if (!existing[STORAGE_KEY]) {
    await chrome.storage.local.set({ [STORAGE_KEY]: DEFAULT_STATE });
    await appendLog('info', 'LAZEYKA v2.1.0 инициализирована');
  }
  const state = await getState();
  if (state.connected && !state.tunnelInfo) {
    await disconnectTunnel('Сброшено незавершённое состояние от прошлой версии');
  } else if (state.connected) {
    try {
      await connectSafely(state, { forceRestartCore: true });
    } catch {
      // ошибка уже зафиксирована в state.lastError
    }
  } else {
    await chrome.proxy.settings.clear({ scope: 'regular' }).catch(() => {});
    await updateBadge(false);
  }
  await chrome.alarms.create('lazeyka-heartbeat', { periodInMinutes: 1 });
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  if (state.connected) {
    try {
      await connectSafely(state, { forceRestartCore: true });
    } catch {
      // ошибка уже зафиксирована
    }
  } else {
    await chrome.proxy.settings.clear({ scope: 'regular' }).catch(() => {});
    await updateBadge(false);
  }
  await chrome.alarms.create('lazeyka-heartbeat', { periodInMinutes: 1 });
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'lazeyka-heartbeat') return;
  const state = await getState();
  if (!state.connected) {
    await updateBadge(false);
    return;
  }
  if (state.tunnelInfo?.mode === 'native') {
    try {
      const st = await sendNativeViaPort('status', {}, 2500);
      if (!st?.running) {
        await connectSafely(state, { forceRestartCore: true });
      }
    } catch {
      // Переподключение не удалось — состояние уже обновлено
    }
  }
  const latest = await getState();
  await updateBadge(latest.connected);
});

chrome.proxy.onProxyError.addListener(async (details) => {
  const msg = details?.error || 'Ошибка прокси-соединения';
  const state = await getState();
  if (state.connected) {
    await saveState({ lastError: `Прокси: ${msg}` });
    await appendLog('err', `Proxy error: ${msg}`);
    await updateBadge(false, true);
  }
});

// Авторизация HTTP/HTTPS-прокси (stateless, читает credentials из storage)
chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    if (!details.isProxy) {
      callback({});
      return;
    }
    const attempts = authTriedRequests.get(details.requestId) || 0;
    if (attempts >= 1) {
      authTriedRequests.delete(details.requestId);
      callback({ cancel: true });
      return;
    }
    (async () => {
      try {
        const state = await getState();
        const srv = state.servers.find((s) => s.id === state.activeServerId) || state.servers[0];
        if (srv && srv.username) {
          authTriedRequests.set(details.requestId, attempts + 1);
          callback({
            authCredentials: {
              username: srv.username,
              password: srv.password || ''
            }
          });
          return;
        }
      } catch {
        // ignore
      }
      callback({});
    })();
  },
  { urls: ['<all_urls>'] },
  ['asyncBlocking']
);

const clearAuthAttempt = (d) => authTriedRequests.delete(d.requestId);
chrome.webRequest.onCompleted.addListener(clearAuthAttempt, { urls: ['<all_urls>'] });
chrome.webRequest.onErrorOccurred.addListener(clearAuthAttempt, { urls: ['<all_urls>'] });

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      const { type, payload } = message || {};
      let state = await getState();

      if (type === 'GET_STATE') {
        sendResponse({ ok: true, state, swVersion: SW_VERSION });
        return;
      }

      if (type === 'GET_BRIDGE_STATUS') {
        try {
          const info = await sendNativeOneShot('status');
          const lazeykaDesktop = await probeHostPort('127.0.0.1', 20808);
          sendResponse({ ok: true, nativeAvailable: true, info, desktopProxyOpen: Boolean(lazeykaDesktop?.ok) });
        } catch (err) {
          sendResponse({ ok: true, nativeAvailable: false, error: err.message, desktopProxyOpen: false });
        }
        return;
      }

      if (type === 'TOGGLE_CONNECTION') {
        const nextConnected = payload?.force !== undefined ? Boolean(payload.force) : !state.connected;
        if (!nextConnected) {
          state = await disconnectTunnel();
          sendResponse({ ok: true, state });
          return;
        }
        try {
          state = await connectSafely(state, { forceRestartCore: Boolean(payload?.restart) });
          sendResponse({ ok: true, state });
        } catch (err) {
          sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
        }
        return;
      }

      if (type === 'SELECT_SERVER') {
        state = await saveState({ activeServerId: payload.serverId, lastError: null });
        const srv = state.servers.find((s) => s.id === state.activeServerId);
        await appendLog('info', `Выбран узел: ${srv?.name || payload.serverId}`);
        if (state.connected) {
          try {
            state = await connectSafely(state, { forceRestartCore: true });
          } catch (err) {
            sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
            return;
          }
        }
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'SET_ROUTING_MODE') {
        state = await saveState({ routingMode: payload.mode });
        if (state.connected) {
          try {
            state = await connectSafely(state, { forceRestartCore: false });
          } catch (err) {
            sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
            return;
          }
        }
        await appendLog('info', `Режим маршрутизации изменён: ${payload.mode}`);
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'UPDATE_SETTINGS') {
        const prevDns = state.dnsProvider;
        const patch = { ...(payload || {}) };
        if (Array.isArray(patch.customBypassDomains)) {
          patch.customBypassDomains = Array.from(
            new Set(patch.customBypassDomains.map(normalizeDomainRule).filter(Boolean))
          );
        }
        if (Array.isArray(patch.customProxyDomains)) {
          patch.customProxyDomains = Array.from(
            new Set(patch.customProxyDomains.map(normalizeDomainRule).filter(Boolean))
          );
        }
        state = await saveState(patch);

        if (state.connected) {
          try {
            state = await connectSafely(state, { forceRestartCore: prevDns !== state.dnsProvider });
          } catch (err) {
            sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
            return;
          }
        } else {
          await applyWebRTCSetting(Boolean(state.webrtcProtection));
        }
        await appendLog('info', 'Настройки обновлены и применены');
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'ADD_SERVER') {
        const manualServer = { ...payload.server, isManual: true };
        const servers = [...state.servers, manualServer];
        state = await saveState({ servers, activeServerId: manualServer.id });
        if (state.connected) {
          try {
            state = await connectSafely(state, { forceRestartCore: true });
          } catch (err) {
            sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
            return;
          }
        }
        await appendLog('ok', `Добавлен сервер: ${manualServer.name}`);
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'DELETE_SERVER') {
        const deletingActive = state.activeServerId === payload.serverId;
        const servers = state.servers.filter((s) => s.id !== payload.serverId);
        const activeServerId = deletingActive ? (servers[0]?.id || null) : state.activeServerId;
        state = await saveState({ servers, activeServerId });
        if (state.connected) {
          if (!activeServerId) {
            state = await disconnectTunnel('Активный сервер удалён, VPN отключён');
          } else if (deletingActive) {
            try {
              state = await connectSafely(state, { forceRestartCore: true });
            } catch (err) {
              sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
              return;
            }
          }
        }
        await appendLog('warn', 'Сервер удалён');
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'IMPORT_SUBSCRIPTION') {
        const result = await importSubscriptionUrl(payload.url, payload.fileName || '');
        state = await getState();
        sendResponse({ ok: true, state, added: result.added });
        return;
      }

      if (type === 'DELETE_SUBSCRIPTION') {
        const subId = payload.subscriptionId;
        const subUrl = payload.url;
        const subscriptions = (state.subscriptions || []).filter(
          (s) => s.id !== subId && (!subUrl || s.url !== subUrl)
        );
        let servers = state.servers.filter((s) => !subId || s.subscriptionId !== subId);
        if (subscriptions.length === 0) {
          servers = servers.filter((s) => s.isManual === true);
        }
        const activeStillPresent = servers.some((s) => s.id === state.activeServerId);
        const activeServerId = activeStillPresent ? state.activeServerId : servers[0]?.id || null;
        state = await saveState({ subscriptions, servers, activeServerId });

        if (state.connected && !activeServerId) {
          state = await disconnectTunnel('Подписка удалена, VPN отключён');
        } else if (state.connected && !activeStillPresent) {
          try {
            state = await connectSafely(state, { forceRestartCore: true });
          } catch (err) {
            sendResponse({ ok: false, error: err.message, state: err.state || (await getState()) });
            return;
          }
        }
        await appendLog('warn', 'Подписка и её серверы удалены');
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'PING_SERVERS') {
        state = await pingAllServers();
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'CHECK_SITES') {
        const siteStatus = await checkAllSites();
        state = await getState();
        sendResponse({ ok: true, state, siteStatus });
        return;
      }

      if (type === 'CHECK_IP') {
        await checkExitIp();
        state = await getState();
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'CLEAR_LOGS') {
        state = await saveState({ logs: [], lastError: null });
        sendResponse({ ok: true, state });
        return;
      }

      if (type === 'OPEN_DASHBOARD_TAB') {
        await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
        sendResponse({ ok: true });
        return;
      }

      if (type === 'OPEN_SIDE_PANEL') {
        const win = await chrome.windows.getCurrent();
        if (win?.id) {
          await chrome.sidePanel.open({ windowId: win.id });
        }
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'Неизвестная команда' });
    } catch (err) {
      await appendLog('err', `Ошибка: ${err.message}`);
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});
