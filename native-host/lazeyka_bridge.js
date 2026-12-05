// native-host/lazeyka_bridge.js — Native Messaging мост LAZEYKA для запуска xray / sing-box
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const RUNTIME_DIR = path.join(os.tmpdir(), 'lazeyka-ext-core');
const CONFIG_PATH = path.join(RUNTIME_DIR, 'config.json');
const LOG_PATH = path.join(RUNTIME_DIR, 'core.log');
const STATE_PATH = path.join(RUNTIME_DIR, 'bridge-state.json');

let activeChild = null;
let activeMeta = null;

const DNS_IPS = {
  cloudflare: '1.1.1.1',
  adguard: '94.140.14.14',
  google: '8.8.8.8',
  quad9: '9.9.9.9',
  system: '1.1.1.1'
};

function ensureRuntimeDir() {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
}

function sendFrame(obj) {
  const json = JSON.stringify(obj);
  const body = Buffer.from(json, 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
}

function findCoreBinaries() {
  const appData = process.env.APPDATA || '';
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const candidates = [
    path.join(appData, 'lazeyka', 'runtime', 'incy'),
    path.join(programFiles, 'LAZEYKA', 'resources', 'incy'),
    path.join(localAppData, 'Programs', 'LAZEYKA', 'resources', 'incy'),
    path.join(__dirname, 'bin')
  ];

  const findExe = (name) => {
    for (const dir of candidates) {
      if (!dir) continue;
      const full = path.join(dir, name);
      if (fs.existsSync(full)) return full;
    }
    const pathEnv = (process.env.PATH || '').split(path.delimiter);
    for (const dir of pathEnv) {
      if (!dir) continue;
      const full = path.join(dir, name);
      if (fs.existsSync(full)) return full;
    }
    return null;
  };

  return {
    singBox: findExe('sing-box.exe'),
    xray: findExe('xray.exe')
  };
}

function isTcpPortOpen(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const started = Date.now();
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve({ ok, ms: ok ? Math.max(1, Date.now() - started) : null });
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(Number(port), host);
  });
}

function canListenPort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => {
      const addr = srv.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      srv.close(() => resolve(boundPort));
    });
  });
}

async function pickFreePort(preferred = 10818) {
  const start = Number(preferred) > 1024 && Number(preferred) < 65000 ? Number(preferred) : 10818;
  for (let p = start; p < start + 15; p++) {
    const bound = await canListenPort(p);
    if (bound) return bound;
  }
  const ephemeral = await canListenPort(0);
  if (!ephemeral) throw new Error('Не удалось выделить свободный локальный порт');
  return ephemeral;
}

function killPidTree(pid) {
  if (!pid || !Number.isFinite(Number(pid))) return;
  try {
    process.kill(Number(pid), 'SIGTERM');
  } catch {}
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } catch {}
}

function cleanupStalePid() {
  try {
    if (!fs.existsSync(STATE_PATH)) return;
    const prev = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (prev?.pid) killPidTree(prev.pid);
    fs.unlinkSync(STATE_PATH);
  } catch {}
}

async function stopActiveCore() {
  if (activeChild) {
    const child = activeChild;
    child._intentionalStop = true;
    activeChild = null;
    killPidTree(child.pid);
  }
  activeMeta = null;
  cleanupStalePid();
}

function splitHostPort(endpoint) {
  const raw = String(endpoint || '').trim();
  if (raw.startsWith('[')) {
    const endIdx = raw.indexOf(']');
    if (endIdx !== -1) {
      const host = raw.slice(1, endIdx);
      const portStr = raw.slice(endIdx + 1).replace(/^:/, '');
      return { host, port: Number(portStr) || 51820 };
    }
  }
  const lastColon = raw.lastIndexOf(':');
  if (lastColon === -1) return { host: raw, port: 51820 };
  return {
    host: raw.slice(0, lastColon),
    port: Number(raw.slice(lastColon + 1)) || 51820
  };
}

function parseReserved(val) {
  if (!val) return undefined;
  if (Array.isArray(val)) return val.map(Number).filter((n) => Number.isFinite(n));
  const parts = String(val).split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n));
  return parts.length === 3 ? parts : undefined;
}

function decodeBase64(str) {
  let b64 = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  return Buffer.from(b64, 'base64').toString('utf8');
}

function buildXrayConfigFromRaw(rawConfig, port, dnsProvider) {
  const cfg = JSON.parse(JSON.stringify(rawConfig));
  const oldInbounds = Array.isArray(cfg.inbounds) ? cfg.inbounds : [];
  const primaryIn = oldInbounds.find((i) => i.protocol === 'socks' || i.protocol === 'mixed') || oldInbounds[0];
  const inTag = primaryIn?.tag || 'socks-in';

  cfg.log = { loglevel: 'warning' };
  cfg.inbounds = [
    {
      tag: inTag,
      listen: '127.0.0.1',
      port,
      protocol: 'socks',
      settings: { auth: 'noauth', udp: true },
      sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] }
    }
  ];

  // If routing rules explicitly targeted old removed inbounds (e.g. http-in), remap to socks-in
  if (Array.isArray(cfg.routing?.rules)) {
    const oldTags = new Set(oldInbounds.map((i) => i.tag).filter(Boolean));
    for (const rule of cfg.routing.rules) {
      if (Array.isArray(rule.inboundTag) && rule.inboundTag.some((t) => oldTags.has(t))) {
        if (!rule.inboundTag.includes(inTag)) rule.inboundTag = [inTag];
      }
    }
  }

  if (dnsProvider && dnsProvider !== 'system') {
    const dnsIp = DNS_IPS[dnsProvider] || '1.1.1.1';
    cfg.dns = cfg.dns || {};
    cfg.dns.servers = [dnsIp, '8.8.8.8'];
  }
  return { engine: 'xray', config: cfg };
}

function buildSingBoxConfigFromRaw(rawConfig, port, dnsProvider) {
  const cfg = JSON.parse(JSON.stringify(rawConfig));
  if (cfg.experimental?.clash_api) delete cfg.experimental.clash_api;
  cfg.log = { level: 'warn' };

  const oldInbounds = Array.isArray(cfg.inbounds) ? cfg.inbounds : [];
  const nonTun = oldInbounds.find((i) => i.type !== 'tun');
  const inTag = nonTun?.tag || 'socks-in';

  cfg.inbounds = [
    {
      type: 'socks',
      tag: inTag,
      listen: '127.0.0.1',
      listen_port: port
    }
  ];

  if (cfg.route && Array.isArray(cfg.route.rule_set)) {
    const missingTags = new Set();
    cfg.route.rule_set = cfg.route.rule_set.filter((rs) => {
      if (rs.type === 'local' && rs.path && !fs.existsSync(rs.path)) {
        if (rs.tag) missingTags.add(rs.tag);
        return false;
      }
      return true;
    });
    if (missingTags.size > 0) {
      if (Array.isArray(cfg.route.rules)) {
        cfg.route.rules = cfg.route.rules.filter(
          (r) => !Array.isArray(r.rule_set) || !r.rule_set.some((t) => missingTags.has(t))
        );
      }
      if (Array.isArray(cfg.dns?.rules)) {
        cfg.dns.rules = cfg.dns.rules.filter(
          (r) => !Array.isArray(r.rule_set) || !r.rule_set.some((t) => missingTags.has(t))
        );
      }
    }
  }

  // Remap inbound references if rules checked a removed tun/mixed tag
  if (Array.isArray(cfg.route?.rules)) {
    for (const r of cfg.route.rules) {
      if (Array.isArray(r.inbound)) {
        r.inbound = [inTag];
      }
    }
  }

  if (dnsProvider && dnsProvider !== 'system' && Array.isArray(cfg.dns?.servers)) {
    const dnsIp = DNS_IPS[dnsProvider] || '1.1.1.1';
    for (const s of cfg.dns.servers) {
      if (s.type === 'udp' && s.tag !== 'local-dns' && s.tag !== 'dns-bootstrap') {
        s.server = dnsIp;
      }
    }
  }

  return { engine: 'sing-box', config: cfg };
}

function buildSingBoxFromWireGuardConf(confText, port, dnsProvider) {
  const lines = String(confText || '').split(/\r?\n/);
  let section = '';
  const iface = {};
  const peer = {};

  for (const raw of lines) {
    const line = raw.split('#')[0].split(';')[0].trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const k = line.slice(0, eqIdx).trim().toLowerCase();
    const v = line.slice(eqIdx + 1).trim();
    if (section === 'interface') iface[k] = v;
    else if (section === 'peer') peer[k] = v;
  }

  if (!iface.privatekey || !peer.publickey || !peer.endpoint) {
    throw new Error('Некорректный WireGuard .conf: отсутствует PrivateKey, PublicKey или Endpoint');
  }

  const ep = splitHostPort(peer.endpoint);
  const address = (iface.address || '172.16.0.2/32')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((a) => (a.includes('/') ? a : `${a}/${a.includes(':') ? 128 : 32}`));

  const allowedIps = (peer.allowedips || '0.0.0.0/0, ::/0')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const peerObj = {
    address: ep.host,
    port: ep.port,
    public_key: peer.publickey,
    allowed_ips: allowedIps
  };
  if (peer.presharedkey) peerObj.pre_shared_key = peer.presharedkey;
  const reserved = parseReserved(peer.reserved || iface.reserved);
  if (reserved) peerObj.reserved = reserved;
  if (peer.persistentkeepalive && Number(peer.persistentkeepalive) > 0) {
    peerObj.persistent_keepalive_interval = Number(peer.persistentkeepalive);
  }

  const endpointObj = {
    type: 'wireguard',
    tag: 'proxy',
    address,
    private_key: iface.privatekey,
    peers: [peerObj]
  };

  if (iface.mtu && Number(iface.mtu) >= 576 && Number(iface.mtu) <= 1500) {
    endpointObj.mtu = Number(iface.mtu);
  }

  const intKeys = ['jc', 'jmin', 'jmax', 's1', 's2', 's3', 's4'];
  const rangeOrIntKeys = ['h1', 'h2', 'h3', 'h4'];
  const strKeys = ['i1', 'i2', 'i3', 'i4', 'i5', 'itime'];

  for (const k of intKeys) {
    if (iface[k] !== undefined && /^\d+$/.test(iface[k])) endpointObj[k] = Number(iface[k]);
  }
  for (const k of rangeOrIntKeys) {
    if (iface[k] !== undefined) {
      endpointObj[k] = /^\d+$/.test(iface[k]) ? Number(iface[k]) : iface[k];
    }
  }
  for (const k of strKeys) {
    if (iface[k] !== undefined && iface[k] !== '') endpointObj[k] = iface[k];
  }

  const dnsIp = DNS_IPS[dnsProvider] || '1.1.1.1';
  const cfg = {
    log: { level: 'warn' },
    dns: {
      servers: [
        { tag: 'local-dns', type: 'udp', server: dnsIp },
        { tag: 'remote-dns', type: 'udp', server: dnsIp, detour: 'proxy' }
      ],
      strategy: 'ipv4_only'
    },
    inbounds: [
      { type: 'socks', tag: 'socks-in', listen: '127.0.0.1', listen_port: port }
    ],
    endpoints: [endpointObj],
    outbounds: [
      { type: 'direct', tag: 'direct' }
    ],
    route: {
      default_domain_resolver: 'local-dns',
      rules: [
        { inbound: ['socks-in'], action: 'sniff' },
        { ip_is_private: true, outbound: 'direct' }
      ],
      final: 'proxy'
    }
  };

  return { engine: 'sing-box', config: cfg };
}

function buildTransportSingBox(params) {
  const netType = (params.type || params.net || 'tcp').toLowerCase();
  if (netType === 'ws') {
    const tr = { type: 'ws', path: params.path || '/' };
    if (params.host) tr.headers = { Host: params.host };
    return tr;
  }
  if (netType === 'grpc') {
    return { type: 'grpc', service_name: params.serviceName || params.path || '' };
  }
  if (netType === 'httpupgrade') {
    const tr = { type: 'httpupgrade', path: params.path || '/' };
    if (params.host) tr.host = params.host;
    return tr;
  }
  if (netType === 'http' || netType === 'h2') {
    const tr = { type: 'http', path: params.path || '/' };
    if (params.host) tr.host = params.host.split(',').map((s) => s.trim()).filter(Boolean);
    return tr;
  }
  return undefined;
}

function buildTlsSingBox(params, fallbackServer, defaultFp = 'chrome') {
  const sec = (params.security || '').toLowerCase();
  if (!sec || sec === 'none') return undefined;
  const tls = {
    enabled: true,
    server_name: params.sni || params.host || fallbackServer
  };
  if (params.alpn) {
    tls.alpn = String(params.alpn).split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (params.allowInsecure === '1' || params.insecure === '1' || params.insecure === 'true') {
    tls.insecure = true;
  }
  const fp = params.fp || defaultFp;
  if (fp) {
    tls.utls = { enabled: true, fingerprint: fp };
  }
  if (sec === 'reality') {
    tls.reality = {
      enabled: true,
      public_key: params.pbk || '',
      short_id: params.sid || ''
    };
  }
  return tls;
}

function wrapSingBoxOutbound(outbound, port, dnsProvider) {
  const dnsIp = DNS_IPS[dnsProvider] || '1.1.1.1';
  return {
    engine: 'sing-box',
    config: {
      log: { level: 'warn' },
      dns: {
        servers: [
          { tag: 'local-dns', type: 'udp', server: dnsIp },
          { tag: 'remote-dns', type: 'udp', server: dnsIp, detour: 'proxy' }
        ],
        strategy: 'ipv4_only'
      },
      inbounds: [
        { type: 'socks', tag: 'socks-in', listen: '127.0.0.1', listen_port: port }
      ],
      outbounds: [
        outbound,
        { type: 'direct', tag: 'direct' }
      ],
      route: {
        default_domain_resolver: 'local-dns',
        rules: [
          { inbound: ['socks-in'], action: 'sniff' },
          { ip_is_private: true, outbound: 'direct' }
        ],
        final: 'proxy'
      }
    }
  };
}

function buildConfigFromUri(rawUri, port, dnsProvider) {
  const uri = String(rawUri || '').trim();
  const scheme = uri.split('://')[0].toLowerCase();

  if (scheme === 'vmess') {
    const jsonStr = decodeBase64(uri.slice('vmess://'.length).split('#')[0]);
    const v = JSON.parse(jsonStr);
    const params = {
      type: v.net || 'tcp',
      path: v.path || '/',
      host: v.host || '',
      security: v.tls === 'tls' ? 'tls' : 'none',
      sni: v.sni || v.host || v.add,
      alpn: v.alpn || '',
      fp: v.fp || 'chrome'
    };
    const out = {
      type: 'vmess',
      tag: 'proxy',
      server: v.add,
      server_port: Number(v.port),
      uuid: v.id,
      security: v.scy || 'auto',
      alter_id: Number(v.aid || 0)
    };
    const tls = buildTlsSingBox(params, v.add);
    if (tls) out.tls = tls;
    const tr = buildTransportSingBox(params);
    if (tr) out.transport = tr;
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (scheme === 'ss') {
    const clean = uri.slice('ss://'.length).split('#')[0];
    let method = '';
    let password = '';
    let server = '';
    let serverPort = 443;
    const [mainPart] = clean.split('?');
    if (mainPart.includes('@')) {
      const atIdx = mainPart.lastIndexOf('@');
      const credRaw = mainPart.slice(0, atIdx);
      const hostRaw = mainPart.slice(atIdx + 1);
      const ep = splitHostPort(hostRaw);
      server = ep.host;
      serverPort = ep.port;
      const decodedCred = credRaw.includes(':') ? credRaw : decodeBase64(credRaw);
      const colonIdx = decodedCred.indexOf(':');
      method = decodedCred.slice(0, colonIdx);
      password = decodedCred.slice(colonIdx + 1);
    } else {
      const decoded = decodeBase64(mainPart);
      const atIdx = decoded.lastIndexOf('@');
      const cred = decoded.slice(0, atIdx);
      const hostRaw = decoded.slice(atIdx + 1);
      const ep = splitHostPort(hostRaw);
      server = ep.host;
      serverPort = ep.port;
      const colonIdx = cred.indexOf(':');
      method = cred.slice(0, colonIdx);
      password = cred.slice(colonIdx + 1);
    }
    return wrapSingBoxOutbound({
      type: 'shadowsocks',
      tag: 'proxy',
      server,
      server_port: serverPort,
      method,
      password
    }, port, dnsProvider);
  }

  const u = new URL(uri);
  const params = Object.fromEntries(u.searchParams.entries());
  const server = u.hostname.replace(/^\[|\]$/g, '');
  const serverPort = Number(u.port) || 443;
  const user = decodeURIComponent(u.username || '');
  const pass = decodeURIComponent(u.password || '');

  if (scheme === 'socks' || scheme === 'socks5' || scheme === 'socks5h') {
    const out = {
      type: 'socks',
      tag: 'proxy',
      server,
      server_port: serverPort || 1080,
      version: '5'
    };
    if (user) out.username = user;
    if (pass) out.password = pass;
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (scheme === 'vless') {
    const netType = (params.type || 'tcp').toLowerCase();
    if (netType === 'xhttp' || netType === 'splithttp') {
      const streamSettings = {
        network: 'xhttp',
        security: params.security || 'none',
        xhttpSettings: {
          path: params.path || '/',
          host: params.host || '',
          mode: params.mode || 'auto'
        }
      };
      if (params.security === 'reality') {
        streamSettings.realitySettings = {
          serverName: params.sni || server,
          fingerprint: params.fp || 'chrome',
          publicKey: params.pbk || '',
          shortId: params.sid || '',
          spiderX: params.spx || ''
        };
      } else if (params.security === 'tls') {
        streamSettings.tlsSettings = {
          serverName: params.sni || server,
          fingerprint: params.fp || 'chrome',
          allowInsecure: params.allowInsecure === '1'
        };
      }
      const dnsIp = DNS_IPS[dnsProvider] || '1.1.1.1';
      return {
        engine: 'xray',
        config: {
          log: { loglevel: 'warning' },
          dns: { servers: [dnsIp, '8.8.8.8'] },
          inbounds: [{
            tag: 'socks-in',
            listen: '127.0.0.1',
            port,
            protocol: 'socks',
            settings: { auth: 'noauth', udp: true },
            sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] }
          }],
          outbounds: [{
            tag: 'proxy',
            protocol: 'vless',
            settings: {
              vnext: [{
                address: server,
                port: serverPort,
                users: [{ id: user, encryption: params.encryption || 'none', flow: params.flow || '' }]
              }]
            },
            streamSettings
          }],
          routing: {
            domainStrategy: 'IPIfNonMatch',
            rules: [{ type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }]
          }
        }
      };
    }

    const out = {
      type: 'vless',
      tag: 'proxy',
      server,
      server_port: serverPort,
      uuid: user
    };
    if (params.flow) out.flow = params.flow;
    const tls = buildTlsSingBox(params, server);
    if (tls) out.tls = tls;
    const tr = buildTransportSingBox(params);
    if (tr) out.transport = tr;
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (scheme === 'trojan') {
    const out = {
      type: 'trojan',
      tag: 'proxy',
      server,
      server_port: serverPort,
      password: user
    };
    const tls = buildTlsSingBox({ security: 'tls', ...params }, server);
    if (tls) out.tls = tls;
    const tr = buildTransportSingBox(params);
    if (tr) out.transport = tr;
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (scheme === 'hy2' || scheme === 'hysteria2') {
    const out = {
      type: 'hysteria2',
      tag: 'proxy',
      server,
      password: user || pass,
      tls: {
        enabled: true,
        server_name: params.sni || server,
        alpn: params.alpn ? params.alpn.split(',') : ['h3'],
        ...(params.insecure === '1' || params.allowInsecure === '1' ? { insecure: true } : {})
      }
    };
    if (params.mport) {
      out.server_ports = params.mport.split(',').map((s) => s.trim().replace('-', ':')).filter(Boolean);
    } else {
      out.server_port = serverPort;
    }
    if (params.obfs === 'salamander' && params['obfs-password']) {
      out.obfs = { type: 'salamander', password: params['obfs-password'] };
    }
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (scheme === 'tuic') {
    const out = {
      type: 'tuic',
      tag: 'proxy',
      server,
      server_port: serverPort,
      uuid: user,
      password: pass,
      congestion_control: params.congestion_control || 'bbr',
      udp_relay_mode: params.udp_relay_mode || 'native',
      tls: {
        enabled: true,
        server_name: params.sni || server,
        alpn: params.alpn ? params.alpn.split(',') : ['h3'],
        ...(params.allow_insecure === '1' || params.insecure === '1' ? { insecure: true } : {})
      }
    };
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  throw new Error(`Неподдерживаемая схема URI для локального ядра: ${scheme}`);
}

function buildSingBoxFromClashObj(obj, port, dnsProvider) {
  const t = String(obj.type || '').toLowerCase();
  const server = obj.server;
  const serverPort = Number(obj.port);

  if (t === 'vless') {
    const out = {
      type: 'vless',
      tag: 'proxy',
      server,
      server_port: serverPort,
      uuid: obj.uuid
    };
    if (obj.flow) out.flow = obj.flow;
    if (obj.tls || obj['reality-opts']) {
      out.tls = {
        enabled: true,
        server_name: obj.servername || obj.sni || server,
        ...(obj['skip-cert-verify'] ? { insecure: true } : {}),
        utls: { enabled: true, fingerprint: obj['client-fingerprint'] || 'chrome' }
      };
      if (obj['reality-opts']) {
        out.tls.reality = {
          enabled: true,
          public_key: obj['reality-opts']['public-key'] || '',
          short_id: obj['reality-opts']['short-id'] || ''
        };
      }
    }
    if (obj.network === 'ws') {
      out.transport = {
        type: 'ws',
        path: obj['ws-opts']?.path || '/',
        ...(obj['ws-opts']?.headers ? { headers: obj['ws-opts'].headers } : {})
      };
    } else if (obj.network === 'grpc') {
      out.transport = {
        type: 'grpc',
        service_name: obj['grpc-opts']?.['grpc-service-name'] || ''
      };
    }
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (t === 'vmess') {
    const out = {
      type: 'vmess',
      tag: 'proxy',
      server,
      server_port: serverPort,
      uuid: obj.uuid,
      security: obj.cipher || 'auto',
      alter_id: Number(obj.alterId || 0)
    };
    if (obj.tls) {
      out.tls = {
        enabled: true,
        server_name: obj.servername || obj.sni || server,
        ...(obj['skip-cert-verify'] ? { insecure: true } : {})
      };
    }
    if (obj.network === 'ws') {
      out.transport = {
        type: 'ws',
        path: obj['ws-opts']?.path || '/',
        ...(obj['ws-opts']?.headers ? { headers: obj['ws-opts'].headers } : {})
      };
    }
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (t === 'trojan') {
    const out = {
      type: 'trojan',
      tag: 'proxy',
      server,
      server_port: serverPort,
      password: obj.password,
      tls: {
        enabled: true,
        server_name: obj.sni || obj.servername || server,
        ...(obj['skip-cert-verify'] ? { insecure: true } : {})
      }
    };
    if (obj.network === 'ws') {
      out.transport = { type: 'ws', path: obj['ws-opts']?.path || '/' };
    } else if (obj.network === 'grpc') {
      out.transport = { type: 'grpc', service_name: obj['grpc-opts']?.['grpc-service-name'] || '' };
    }
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (t === 'ss') {
    return wrapSingBoxOutbound({
      type: 'shadowsocks',
      tag: 'proxy',
      server,
      server_port: serverPort,
      method: obj.cipher,
      password: obj.password
    }, port, dnsProvider);
  }

  if (t === 'hysteria2' || t === 'hysteria') {
    const out = {
      type: 'hysteria2',
      tag: 'proxy',
      server,
      server_port: serverPort,
      password: obj.password || obj['auth-str'] || '',
      tls: {
        enabled: true,
        server_name: obj.sni || server,
        alpn: ['h3'],
        ...(obj['skip-cert-verify'] ? { insecure: true } : {})
      }
    };
    if (obj.obfs === 'salamander' && obj['obfs-password']) {
      out.obfs = { type: 'salamander', password: obj['obfs-password'] };
    }
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  if (t === 'tuic') {
    return wrapSingBoxOutbound({
      type: 'tuic',
      tag: 'proxy',
      server,
      server_port: serverPort,
      uuid: obj.uuid,
      password: obj.password || '',
      tls: {
        enabled: true,
        server_name: obj.sni || server,
        alpn: ['h3'],
        ...(obj['skip-cert-verify'] ? { insecure: true } : {})
      }
    }, port, dnsProvider);
  }

  throw new Error(`Неподдерживаемый Clash-тип узла: ${t}`);
}

function buildCoreSpecForNode(node, port, dnsProvider) {
  if (!node) throw new Error('Узел не передан');

  if (node.rawConfig && typeof node.rawConfig === 'object' && !Array.isArray(node.rawConfig)) {
    // Full Xray JSON
    if (Array.isArray(node.rawConfig.outbounds) && node.rawConfig.outbounds.some((o) => o.protocol)) {
      return buildXrayConfigFromRaw(node.rawConfig, port, dnsProvider);
    }
    // Full sing-box JSON
    if (Array.isArray(node.rawConfig.outbounds) || Array.isArray(node.rawConfig.endpoints)) {
      return buildSingBoxConfigFromRaw(node.rawConfig, port, dnsProvider);
    }
    // Clash YAML proxy object
    if (node.rawConfig.type && node.rawConfig.server) {
      return buildSingBoxFromClashObj(node.rawConfig, port, dnsProvider);
    }
  }

  if (typeof node.rawConfig === 'string' && /\[Peer\]/i.test(node.rawConfig)) {
    return buildSingBoxFromWireGuardConf(node.rawConfig, port, dnsProvider);
  }

  if (node.rawUri) {
    return buildConfigFromUri(node.rawUri, port, dnsProvider);
  }

  if (node.protocol === 'SOCKS5' && node.host && node.port && node.username) {
    const out = {
      type: 'socks',
      tag: 'proxy',
      server: node.host,
      server_port: Number(node.port),
      version: '5',
      username: node.username,
      password: node.password || ''
    };
    return wrapSingBoxOutbound(out, port, dnsProvider);
  }

  throw new Error('Для запуска локального туннеля нужен исходный конфиг или URI узла. Переимпортируйте файл или ссылку.');
}

async function handleStart(msg) {
  await stopActiveCore();
  ensureRuntimeDir();

  const binaries = findCoreBinaries();
  const port = await pickFreePort(msg.preferredPort || 10818);
  const spec = buildCoreSpecForNode(msg.node, port, msg.dnsProvider || 'cloudflare');

  let exePath = spec.engine === 'xray' ? binaries.xray : binaries.singBox;
  if (!exePath) {
    exePath = binaries.singBox || binaries.xray;
  }
  if (!exePath) {
    throw new Error('Не найдено ядро xray.exe или sing-box.exe. Установите LAZEYKA или поместите бинарник в native-host/bin.');
  }

  fs.writeFileSync(CONFIG_PATH, JSON.stringify(spec.config, null, 2), 'utf8');
  const logFd = fs.openSync(LOG_PATH, 'w');
  const args = spec.engine === 'xray' ? ['run', '-c', CONFIG_PATH] : ['run', '-c', CONFIG_PATH];

  const child = spawn(exePath, args, {
    windowsHide: true,
    stdio: ['ignore', logFd, logFd]
  });
  fs.closeSync(logFd);

  activeChild = child;
  activeMeta = {
    pid: child.pid,
    port,
    engine: spec.engine,
    nodeId: msg.node?.id || null,
    nodeName: msg.node?.name || ''
  };
  fs.writeFileSync(STATE_PATH, JSON.stringify(activeMeta), 'utf8');

  let exitedEarly = null;
  child.once('exit', (code, signal) => {
    const wasIntentional = Boolean(child._intentionalStop);
    if (activeChild === child) {
      activeChild = null;
      activeMeta = null;
      cleanupStalePid();
    }
    exitedEarly = { code, signal };
    if (!wasIntentional) {
      sendFrame({
        event: 'core_exit',
        code,
        signal,
        error: readLogTail(600)
      });
    }
  });

  // Wait up to 4.5s for local SOCKS5 port to accept TCP connections
  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    if (exitedEarly) {
      throw new Error(`Ядро ${spec.engine} завершилось при запуске (${exitedEarly.code}): ${readLogTail(400)}`);
    }
    const probe = await isTcpPortOpen('127.0.0.1', port, 250);
    if (probe.ok) {
      return {
        ok: true,
        port,
        engine: spec.engine,
        pid: child.pid,
        binaries: { xray: Boolean(binaries.xray), singBox: Boolean(binaries.singBox) }
      };
    }
    await new Promise((r) => setTimeout(r, 90));
  }

  await stopActiveCore();
  throw new Error(`Локальный SOCKS5-порт 127.0.0.1:${port} не открылся вовремя. Лог: ${readLogTail(400)}`);
}

function readLogTail(maxChars = 500) {
  try {
    if (!fs.existsSync(LOG_PATH)) return '';
    const txt = fs.readFileSync(LOG_PATH, 'utf8').trim();
    return txt.length > maxChars ? txt.slice(-maxChars) : txt;
  } catch {
    return '';
  }
}

async function handleProbe(msg) {
  const targets = Array.isArray(msg.targets) ? msg.targets : [];
  const results = {};
  await Promise.all(
    targets.slice(0, 25).map(async (t) => {
      if (!t?.host || !t?.port) return;
      results[t.id] = await isTcpPortOpen(t.host, Number(t.port), 1800);
    })
  );
  return { ok: true, results };
}

async function handleMessage(msg) {
  const reqId = msg?.reqId;
  const reply = (payload) => sendFrame({ ...(reqId ? { reqId } : {}), ...payload });
  try {
    const cmd = msg?.cmd;
    if (cmd === 'ping' || cmd === 'status') {
      const binaries = findCoreBinaries();
      const running = Boolean(activeChild && activeChild.exitCode === null && activeMeta?.port);
      const portOpen = running ? (await isTcpPortOpen('127.0.0.1', activeMeta.port, 300)).ok : false;
      reply({
        ok: true,
        running: running && portOpen,
        port: activeMeta?.port || null,
        engine: activeMeta?.engine || null,
        nodeId: activeMeta?.nodeId || null,
        binaries: { xray: Boolean(binaries.xray), singBox: Boolean(binaries.singBox) }
      });
      return;
    }

    if (cmd === 'start') {
      const res = await handleStart(msg);
      reply(res);
      return;
    }

    if (cmd === 'stop') {
      await stopActiveCore();
      reply({ ok: true, stopped: true });
      return;
    }

    if (cmd === 'probe') {
      const res = await handleProbe(msg);
      reply(res);
      return;
    }

    reply({ ok: false, error: `Неизвестная команда: ${cmd}` });
  } catch (err) {
    reply({ ok: false, error: err?.message || String(err) });
  }
}

if (require.main === module) {
  if (process.argv.includes('--check-binaries')) {
    console.log(JSON.stringify(findCoreBinaries(), null, 2));
    process.exit(0);
  }

  // Chrome Native Messaging framing loop
  let recvBuf = Buffer.alloc(0);
  process.stdin.on('data', (chunk) => {
    recvBuf = Buffer.concat([recvBuf, chunk]);
    while (recvBuf.length >= 4) {
      const len = recvBuf.readUInt32LE(0);
      if (len === 0 || len > 16 * 1024 * 1024) {
        process.exit(1);
      }
      if (recvBuf.length < 4 + len) break;
      const payloadBuf = recvBuf.subarray(4, 4 + len);
      recvBuf = recvBuf.subarray(4 + len);
      try {
        const msg = JSON.parse(payloadBuf.toString('utf8'));
        void handleMessage(msg);
      } catch (e) {
        sendFrame({ ok: false, error: e.message });
      }
    }
  });

  process.stdin.on('end', () => {
    void stopActiveCore().finally(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    void stopActiveCore().finally(() => process.exit(0));
  });
  process.on('SIGINT', () => {
    void stopActiveCore().finally(() => process.exit(0));
  });
}

module.exports = { buildCoreSpecForNode, findCoreBinaries };
