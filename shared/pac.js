// shared/pac.js — ASCII-безопасный генератор PAC-скрипта для chrome.proxy

import { DEFAULT_RU_BYPASS_DOMAINS, DEFAULT_SELECTIVE_DOMAINS, normalizeDomainRule } from './defaults.js';

function sanitizeHostForPac(host) {
  const clean = normalizeDomainRule(host);
  if (clean && /^[\x21-\x7e]+$/.test(clean)) return clean;
  const raw = String(host || '').trim().replace(/^\[|\]$/g, '');
  if (/^[\x21-\x7e]+$/.test(raw)) return raw;
  return '127.0.0.1';
}

function formatProxyDirective(server, killSwitch = true) {
  const proto = String(server.protocol || 'SOCKS5').toUpperCase();
  const host = sanitizeHostForPac(server.effectiveHost || server.host);
  const port = Number(server.effectivePort || server.port) || 10818;
  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const target = `${formattedHost}:${port}`;
  const suffix = killSwitch ? '' : '; DIRECT';

  if (proto === 'SOCKS5') return `SOCKS5 ${target}; SOCKS ${target}${suffix}`;
  if (proto === 'SOCKS4') return `SOCKS ${target}${suffix}`;
  if (proto === 'HTTPS') return `HTTPS ${target}${suffix}`;
  return `PROXY ${target}${suffix}`;
}

function normalizeDomainList(list) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const norm = normalizeDomainRule(item);
    if (!norm || !/^[\x21-\x7e]+$/.test(norm)) continue;
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/**
 * Генерирует строго ASCII-совместимый PAC-скрипт без dnsResolve() (без утечек DNS и подмены провайдера)
 */
export function buildPacScript({
  server,
  routingMode = 'bypass_ru',
  customBypassDomains = [],
  customProxyDomains = [],
  killSwitch = true
}) {
  const proxyLine = formatProxyDirective(server, killSwitch);
  const customBypass = normalizeDomainList(customBypassDomains);
  const defaultRuBypass = normalizeDomainList(DEFAULT_RU_BYPASS_DOMAINS);
  const customProxy = normalizeDomainList(customProxyDomains);
  const selectiveList = normalizeDomainList([...DEFAULT_SELECTIVE_DOMAINS, ...customProxy]);

  const rawPac = `
function matchDomainList(list, host) {
  for (var i = 0; i < list.length; i++) {
    var d = list[i];
    if (host === d || dnsDomainIs(host, "." + d)) {
      return true;
    }
  }
  return false;
}

function isLocalOrPrivateHost(host) {
  if (isPlainHostName(host) || host === "localhost" || dnsDomainIs(host, ".localhost") || dnsDomainIs(host, ".local")) {
    return true;
  }
  if (/^(127\\.|10\\.|192\\.168\\.|169\\.254\\.|0\\.|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.|172\\.(1[6-9]|2\\d|3[01])\\.)/.test(host)) {
    return true;
  }
  var cleanHost = host;
  if (cleanHost.charAt(0) === "[" && cleanHost.charAt(cleanHost.length - 1) === "]") {
    cleanHost = cleanHost.slice(1, -1);
  }
  if (cleanHost.indexOf(":") !== -1) {
    if (cleanHost === "::1" || /^(::|fe[89ab]|f[cd])[0-9a-f:]*$/i.test(cleanHost)) {
      return true;
    }
  }
  return false;
}

function FindProxyForURL(url, host) {
  host = String(host || "").toLowerCase();
  if (!host || isLocalOrPrivateHost(host)) {
    return "DIRECT";
  }

  var mode = ${JSON.stringify(String(routingMode || 'bypass_ru'))};
  var proxyTarget = ${JSON.stringify(proxyLine)};
  var customBypass = ${JSON.stringify(customBypass)};
  var customProxy = ${JSON.stringify(customProxy)};

  if (mode === "global") {
    return proxyTarget;
  }

  if (matchDomainList(customBypass, host)) {
    return "DIRECT";
  }

  if (matchDomainList(customProxy, host)) {
    return proxyTarget;
  }

  if (mode === "selective") {
    var selectiveDomains = ${JSON.stringify(selectiveList)};
    if (matchDomainList(selectiveDomains, host)) {
      return proxyTarget;
    }
    return "DIRECT";
  }

  var defaultBypassDomains = ${JSON.stringify(defaultRuBypass)};
  if (matchDomainList(defaultBypassDomains, host)) {
    return "DIRECT";
  }

  return proxyTarget;
}
`.trim();

  // Guarantee strict 7-bit ASCII for Chrome pacScript.data
  return rawPac.replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}
