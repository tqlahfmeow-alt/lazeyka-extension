// dashboard.js — логика полноразмерной панели LAZEYKA v2.1.0
import { DEFAULT_BRIDGE_PORT, SITE_CHECKS, DEFAULT_RU_BYPASS_DOMAINS, parseProxyUri, parseSubscriptionDetailed, normalizeDomainRule } from './shared/defaults.js';

let state = null;
let inspectedServerId = null;
let serverSort = 'default';
let serverQuery = '';
let transientError = '';
let staleServiceWorker = false;

const VIEW_TITLES = {
  home: 'Главная',
  servers: 'Серверы',
  subscriptions: 'Подписки',
  rules: 'Правила маршрутизации',
  settings: 'Настройки',
  logs: 'Журнал'
};

const MODE_LABELS = {
  bypass_ru: 'Обход РФ',
  selective: 'Только список',
  global: 'Весь трафик'
};

async function sendMsg(type, payload = {}) {
  return await chrome.runtime.sendMessage({ type, payload });
}

function formatUptime(ms) {
  if (!ms || ms < 0) return '00:00';
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h} ч ${m} мин`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function applyTheme(theme) {
  if (!theme) return;
  document.documentElement.setAttribute('data-accent', theme.accent || 'emerald');
  document.querySelectorAll('.accent-dot').forEach((d) => {
    d.classList.toggle('active', d.dataset.accent === (theme.accent || 'emerald'));
  });
}

function switchView(viewId) {
  document.querySelectorAll('.nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.view === viewId);
  });
  document.querySelectorAll('.view').forEach((el) => {
    el.classList.toggle('active', el.id === `view-${viewId}`);
  });
  document.getElementById('viewTitle').textContent = VIEW_TITLES[viewId] || 'LAZEYKA';
}

function isLegacyNode(srv) {
  if (!srv) return false;
  if (srv.rawConfig || srv.rawUri) return false;
  const isLocal = srv.host === '127.0.0.1' || srv.host === 'localhost';
  const noteHasBridge = String(srv.note || '').includes('→');
  return isLocal && noteHasBridge;
}

function renderErrorBanner(msg) {
  const text = staleServiceWorker
    ? 'Фоновый модуль Chrome остался от прошлой версии. Нажмите «Перезагрузить» (или ↻ на chrome://extensions).'
    : (msg || '');
  const banner = document.getElementById('dashErrorBanner');
  const textEl = document.getElementById('dashErrorText');
  const reloadBtn = document.getElementById('dashBtnReloadExt');
  if (text) {
    textEl.textContent = text;
    banner.hidden = false;
    reloadBtn.hidden = !staleServiceWorker;
  } else {
    banner.hidden = true;
    reloadBtn.hidden = true;
  }
}

function renderAll(nextState) {
  state = nextState;
  if (!inspectedServerId || !state.servers.some((s) => s.id === inspectedServerId)) {
    inspectedServerId = state.activeServerId || state.servers[0]?.id || null;
  }
  applyTheme(state.theme);
  renderErrorBanner(transientError || state.lastError || '');

  document.body.classList.toggle('is-connected', Boolean(state.connected));
  document.getElementById('sidebarStatusText').textContent = state.connected ? 'В сети · Защищено' : 'Отключено';

  const activeCount = (state.connected ? 1 : 0) + (state.killSwitch !== false ? 1 : 0) + (state.webrtcProtection ? 1 : 0);
  document.getElementById('ringCount').textContent = activeCount;
  const dashOffset = 314 - (314 * activeCount) / 3;
  document.getElementById('ringProgress').style.strokeDashoffset = String(dashOffset);

  document.getElementById('homeHeroTitle').textContent = state.connected
    ? 'LAZEYKA работает'
    : 'LAZEYKA отключена';
  document.getElementById('homeHeroDesc').textContent = state.connected
    ? (state.tunnelInfo ? `Туннель (${state.tunnelInfo.engine}) · ${state.tunnelInfo.host}:${state.tunnelInfo.port}` : 'Трафик маршрутизируется по активным правилам')
    : 'Выберите узел и включите туннель для обхода блокировок';

  const btnPower = document.getElementById('btnHomePower');
  btnPower.textContent = state.connected ? 'Отключить LAZEYKA' : 'Включить LAZEYKA';

  document.getElementById('chipMode').textContent = `🌐 ${MODE_LABELS[state.routingMode]}`;
  document.getElementById('chipUptime').textContent =
    state.connected && state.connectedSince
      ? `⏱ ${formatUptime(Date.now() - state.connectedSince)}`
      : '⏱ 00:00';

  const okSites = Object.values(state.siteStatus || {}).filter((s) => s.status === 'ok').length;
  document.getElementById('chipSites').textContent =
    Object.keys(state.siteStatus || {}).length > 0
      ? `🩺 Открыто ${okSites} из ${SITE_CHECKS.length}`
      : '🩺 Не проверялись';

  const chipIp = document.getElementById('chipIp');
  if (state.connected && state.exitIpInfo?.ip) {
    chipIp.hidden = false;
    chipIp.textContent = state.exitIpInfo.country
      ? `🌍 ${state.exitIpInfo.ip} (${state.exitIpInfo.country})`
      : `🌍 ${state.exitIpInfo.ip}`;
  } else {
    chipIp.hidden = true;
  }

  document.getElementById('modProxyBadge').textContent = state.connected ? 'Вкл' : 'Выкл';
  document.getElementById('modProxyBadge').className = state.connected ? 'badge badge-ok' : 'badge';
  document.getElementById('modProxyStatus').textContent = state.connected && state.tunnelInfo
    ? `${state.tunnelInfo.engine} · ${state.tunnelInfo.host}:${state.tunnelInfo.port}`
    : (state.connected ? 'Работает' : 'Отключено');
  document.getElementById('modWebrtcTag').textContent = state.webrtcProtection ? 'WebRTC: Защита' : 'WebRTC: Стандарт';

  document.getElementById('modRouteStatus').textContent = MODE_LABELS[state.routingMode];
  const totalBypass = DEFAULT_RU_BYPASS_DOMAINS.length + (state.customBypassDomains?.length || 0);
  document.getElementById('modRulesCount').textContent = `${totalBypass} прямых доменов`;

  const activeSrv = state.servers.find((s) => s.id === state.activeServerId) || state.servers[0];
  if (activeSrv) {
    document.getElementById('modNodeName').textContent = `${activeSrv.flag || '🌐'} ${activeSrv.name}`;
    document.getElementById('modNodeEndpoint').textContent = activeSrv.remoteHost
      ? `${activeSrv.remoteHost} · ${activeSrv.displayProto || activeSrv.protocol}`
      : `${activeSrv.host}:${activeSrv.port} · ${activeSrv.protocol}`;
    document.getElementById('modNodeProto').textContent = activeSrv.displayProto || activeSrv.protocol;
  } else {
    document.getElementById('modNodeName').textContent = 'Не выбран';
    document.getElementById('modNodeEndpoint').textContent = 'Добавьте сервер или подписку';
    document.getElementById('modNodeProto').textContent = '—';
  }
  document.getElementById('modNodeTotal').textContent = `Серверов: ${state.servers.length}`;

  const homeSitesGrid = document.getElementById('homeSitesGrid');
  homeSitesGrid.innerHTML = '';
  for (const site of SITE_CHECKS) {
    const info = state.siteStatus?.[site.id];
    const card = document.createElement('div');
    card.className = 'site-card';
    const left = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'site-card-title';
    title.textContent = site.name;
    const sub = document.createElement('div');
    sub.className = 'site-card-sub';
    sub.textContent = !info ? 'не проверялся' : info.status === 'ok' ? `открыт · ${info.ms} мс` : info.status === 'timeout' ? 'таймаут' : 'недоступен';
    left.append(title, sub);

    const badge = document.createElement('span');
    if (!info) {
      badge.className = 'badge';
      badge.textContent = '—';
    } else if (info.status === 'ok') {
      badge.className = 'badge badge-ok';
      badge.textContent = 'OK';
    } else {
      badge.className = 'badge badge-err';
      badge.textContent = 'ERR';
    }
    card.append(left, badge);
    homeSitesGrid.appendChild(card);
  }

  if (state.lastSiteCheckAt) {
    document.getElementById('lastCheckTime').textContent = `Последняя проверка: ${state.lastSiteCheckAt}`;
  }

  renderServers();
  renderSubscriptions();
  renderRules();
  renderSettings();
  renderLogs();
}

function renderServers() {
  const grid = document.getElementById('serversGrid');
  grid.innerHTML = '';

  let list = [...state.servers];
  if (serverQuery.trim()) {
    const q = serverQuery.toLowerCase();
    list = list.filter((s) => s.name.toLowerCase().includes(q) || (s.displayProto || s.protocol).toLowerCase().includes(q));
  }
  if (serverSort === 'ping') {
    list.sort((a, b) => (a.latency ?? 9999) - (b.latency ?? 9999));
  } else if (serverSort === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'Список серверов пуст. Нажмите «+ Добавить» или импортируйте подписку/файл.';
    grid.appendChild(empty);
  }

  for (const srv of list) {
    const btn = document.createElement('button');
    btn.className = `server-item${srv.id === inspectedServerId ? ' selected' : ''}`;

    const left = document.createElement('div');
    left.className = 'srv-left';
    const flagSpan = document.createElement('span');
    flagSpan.className = 'srv-flag';
    flagSpan.textContent = srv.flag || '🌐';

    const textBox = document.createElement('div');
    const nameDiv = document.createElement('div');
    nameDiv.className = 'srv-name';
    nameDiv.textContent = srv.name;
    const protoDiv = document.createElement('div');
    protoDiv.className = 'srv-proto';
    const activeSuffix = srv.id === state.activeServerId ? ' · Активный' : '';
    const legacySuffix = isLegacyNode(srv) ? ' · нужен переимпорт' : '';
    protoDiv.textContent = `${srv.displayProto || srv.protocol}${activeSuffix}${legacySuffix}`;
    textBox.append(nameDiv, protoDiv);
    left.append(flagSpan, textBox);

    const pingSpan = document.createElement('span');
    pingSpan.className = 'srv-ping';
    pingSpan.textContent = srv.latency ? `${srv.latency} мс` : '—';

    btn.append(left, pingSpan);
    btn.addEventListener('click', () => {
      inspectedServerId = srv.id;
      renderServers();
    });
    grid.appendChild(btn);
  }

  const insp = state.servers.find((s) => s.id === inspectedServerId) || state.servers[0];
  if (insp) {
    document.getElementById('inspFlag').textContent = insp.flag || '🌐';
    document.getElementById('inspName').textContent = insp.name;
    document.getElementById('inspProto').textContent = insp.displayProto || insp.protocol;
    document.getElementById('inspPing').textContent = insp.latency ?? '—';
    document.getElementById('inspAddr').textContent = insp.remoteHost || `${insp.host}:${insp.port}`;
    document.getElementById('inspMode').textContent = MODE_LABELS[state.routingMode];
    document.getElementById('inspNote').textContent = isLegacyNode(insp)
      ? 'Старый формат без конфига — переимпортируйте файл'
      : (insp.note || 'Готов к работе');

    const btnConn = document.getElementById('btnInspConnect');
    const isCurrentActive = state.connected && state.activeServerId === insp.id;
    btnConn.textContent = isCurrentActive ? 'Отключиться' : 'Подключиться к узлу';
  } else {
    document.getElementById('inspFlag').textContent = '⚡';
    document.getElementById('inspName').textContent = 'Выберите узел';
    document.getElementById('inspProto').textContent = '—';
    document.getElementById('inspPing').textContent = '—';
    document.getElementById('inspAddr').textContent = '—';
    document.getElementById('inspNote').textContent = '—';
  }
}

function renderSubscriptions() {
  const list = document.getElementById('subList');
  list.innerHTML = '';
  if (!state.subscriptions?.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'Подписки пока не добавлены.';
    list.appendChild(empty);
    return;
  }
  for (const sub of state.subscriptions) {
    const row = document.createElement('div');
    row.className = 'sub-card';
    const left = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = sub.title || sub.url;
    const meta = document.createElement('div');
    meta.className = 'muted';
    meta.textContent = `Узлов: ${sub.count} · Обновлено: ${sub.updatedAt}`;
    left.append(strong, meta);

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-danger btn-xs';
    delBtn.textContent = 'Удалить';
    delBtn.addEventListener('click', async () => {
      const r = await sendMsg('DELETE_SUBSCRIPTION', { subscriptionId: sub.id, url: sub.url });
      if (r?.ok) renderAll(r.state);
    });
    row.append(left, delBtn);
    list.appendChild(row);
  }
}

function renderRules() {
  document.querySelectorAll('#rulesModeBar .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.routingMode);
  });

  const bypassWrap = document.getElementById('bypassChips');
  bypassWrap.innerHTML = '';
  for (const domain of state.customBypassDomains || []) {
    const chip = document.createElement('span');
    chip.className = 'domain-chip';
    const label = document.createElement('span');
    label.textContent = domain;
    const btn = document.createElement('button');
    btn.title = 'Удалить';
    btn.textContent = '×';
    btn.addEventListener('click', async () => {
      const next = state.customBypassDomains.filter((d) => d !== domain);
      const r = await sendMsg('UPDATE_SETTINGS', { customBypassDomains: next });
      if (r?.state) renderAll(r.state);
    });
    chip.append(label, btn);
    bypassWrap.appendChild(chip);
  }

  const proxyWrap = document.getElementById('proxyChips');
  proxyWrap.innerHTML = '';
  for (const domain of state.customProxyDomains || []) {
    const chip = document.createElement('span');
    chip.className = 'domain-chip';
    const label = document.createElement('span');
    label.textContent = domain;
    const btn = document.createElement('button');
    btn.title = 'Удалить';
    btn.textContent = '×';
    btn.addEventListener('click', async () => {
      const next = state.customProxyDomains.filter((d) => d !== domain);
      const r = await sendMsg('UPDATE_SETTINGS', { customProxyDomains: next });
      if (r?.state) renderAll(r.state);
    });
    chip.append(label, btn);
    proxyWrap.appendChild(chip);
  }
}

function renderSettings() {
  document.getElementById('swKillSwitch').setAttribute('aria-checked', String(state.killSwitch !== false));
  document.getElementById('swWebrtc').setAttribute('aria-checked', String(Boolean(state.webrtcProtection)));
  document.getElementById('dnsSelect').value = state.dnsProvider || 'cloudflare';
}

function renderLogs() {
  const list = document.getElementById('logsList');
  list.innerHTML = '';
  for (const entry of state.logs || []) {
    const row = document.createElement('div');
    row.className = 'log-row';
    const t = document.createElement('span');
    t.className = 'log-time';
    t.textContent = `[${entry.time}]`;
    const lvl = document.createElement('span');
    lvl.className = `log-lvl-${entry.level}`;
    lvl.textContent = String(entry.level || 'info').toUpperCase();
    const msg = document.createElement('span');
    msg.textContent = entry.message;
    row.append(t, lvl, msg);
    list.appendChild(row);
  }
}

async function refreshBridgeStatus() {
  try {
    const r = await sendMsg('GET_BRIDGE_STATUS');
    const txtEl = document.getElementById('dashBridgeStatus');
    const badgeEl = document.getElementById('dashBridgeBadge');
    if (r?.nativeAvailable) {
      const cores = [];
      if (r.info?.binaries?.xray) cores.push('Xray');
      if (r.info?.binaries?.singBox) cores.push('sing-box');
      const desktopHint = r.desktopProxyOpen ? ' · Десктоп LAZEYKA :20808 открыт' : '';
      txtEl.textContent = cores.length
        ? `Активны ядра: ${cores.join(' + ')}${desktopHint}`
        : `Мост готов, но xray.exe / sing-box.exe не найдены${desktopHint}`;
      badgeEl.textContent = cores.length ? 'Готово' : 'Нет ядра';
      badgeEl.className = cores.length ? 'badge badge-ok' : 'badge badge-err';
    } else {
      txtEl.textContent = 'Нативный мост не установлен. Запустите native-host/install.ps1 для Xray/VLESS/WireGuard.';
      badgeEl.textContent = 'Только прокси';
      badgeEl.className = 'badge';
    }
  } catch {
    // ignore
  }
}

async function init() {
  const res = await sendMsg('GET_STATE');
  if (res?.ok) {
    staleServiceWorker = res.swVersion !== '2.1.0';
    renderAll(res.state);
  }
  void refreshBridgeStatus();

  document.getElementById('dashBtnReloadExt').addEventListener('click', () => {
    chrome.runtime.reload();
  });

  if (window.location.hash === '#subs') {
    switchView('subscriptions');
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.lazeyka_state?.newValue) {
      renderAll(changes.lazeyka_state.newValue);
    }
  });

  document.getElementById('dashErrorClose').addEventListener('click', async () => {
    transientError = '';
    renderErrorBanner('');
    if (state?.lastError) {
      const r = await sendMsg('UPDATE_SETTINGS', { lastError: null });
      if (r?.state) renderAll(r.state);
    }
  });

  document.querySelectorAll('.nav-item, [data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view || btn.dataset.jump);
    });
  });

  document.getElementById('btnHomePower').addEventListener('click', async () => {
    transientError = '';
    const r = await sendMsg('TOGGLE_CONNECTION');
    if (!r?.ok) transientError = r?.error || 'Ошибка подключения';
    if (r?.state) renderAll(r.state);
    else if (state) renderAll(state);
  });

  document.getElementById('btnTopRestart').addEventListener('click', async () => {
    transientError = '';
    await sendMsg('TOGGLE_CONNECTION', { force: false });
    const r = await sendMsg('TOGGLE_CONNECTION', { force: true, restart: true });
    if (!r?.ok) transientError = r?.error || 'Ошибка переподключения';
    if (r?.state) renderAll(r.state);
  });

  const runSitesCheck = async () => {
    const r = await sendMsg('CHECK_SITES');
    if (r?.ok) renderAll(r.state);
  };
  document.getElementById('btnCheckAllSites').addEventListener('click', runSitesCheck);
  document.getElementById('btnTopCheck').addEventListener('click', runSitesCheck);

  document.getElementById('serverSearch').addEventListener('input', (e) => {
    serverQuery = e.target.value;
    renderServers();
  });

  document.querySelectorAll('.sort-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      serverSort = btn.dataset.sort;
      document.querySelectorAll('.sort-pill').forEach((p) => p.classList.toggle('active', p === btn));
      renderServers();
    });
  });

  document.getElementById('btnPingServers').addEventListener('click', async () => {
    const btn = document.getElementById('btnPingServers');
    btn.disabled = true;
    btn.textContent = 'Проверка...';
    const r = await sendMsg('PING_SERVERS');
    btn.disabled = false;
    btn.textContent = '⚡ Пинг';
    if (!r?.ok) {
      transientError = r?.error || 'Не удалось измерить задержку';
      renderErrorBanner(transientError);
    } else if (r?.state) {
      renderAll(r.state);
    }
  });

  document.getElementById('btnShowAddServer').addEventListener('click', () => {
    document.getElementById('addServerDrawer').hidden = false;
  });
  document.getElementById('btnResetServers').addEventListener('click', async () => {
    await sendMsg('TOGGLE_CONNECTION', { force: false });
    const r = await sendMsg('UPDATE_SETTINGS', {
      connected: false,
      connectedSince: null,
      servers: [],
      activeServerId: null,
      tunnelInfo: null,
      exitIpInfo: null,
      lastError: null
    });
    if (r?.ok) {
      inspectedServerId = null;
      renderAll(r.state);
    }
  });
  document.getElementById('btnCloseDrawer').addEventListener('click', () => {
    document.getElementById('addServerDrawer').hidden = true;
  });

  document.getElementById('btnParseUri').addEventListener('click', async () => {
    const raw = document.getElementById('uriQuickInput').value;
    const node = parseProxyUri(raw, DEFAULT_BRIDGE_PORT);
    if (!node) {
      transientError = 'Не удалось распознать ссылку. Поддерживаются socks5://, http://, https://, vless://, hy2://, vmess://, trojan://, ss://';
      renderErrorBanner(transientError);
      return;
    }
    transientError = '';
    const r = await sendMsg('ADD_SERVER', { server: node });
    if (r?.ok) {
      inspectedServerId = node.id;
      document.getElementById('uriQuickInput').value = '';
      document.getElementById('addServerDrawer').hidden = true;
      renderAll(r.state);
    } else {
      transientError = r?.error || 'Ошибка добавления узла';
      if (r?.state) renderAll(r.state);
    }
  });

  document.getElementById('btnSaveManualServer').addEventListener('click', async () => {
    const name = document.getElementById('srvNameInput').value.trim() || 'Новый сервер';
    const protocol = document.getElementById('srvProtoInput').value;
    const host = document.getElementById('srvHostInput').value.trim() || '127.0.0.1';
    const port = Number(document.getElementById('srvPortInput').value) || DEFAULT_BRIDGE_PORT;
    const username = document.getElementById('srvUserInput').value.trim();
    const password = document.getElementById('srvPassInput').value;
    const requiresBridge = protocol === 'SOCKS5' && Boolean(username);
    const server = {
      id: `srv-${Date.now()}`,
      name,
      flag: '🌐',
      protocol,
      displayProto: protocol === 'PROXY' ? 'HTTP' : protocol,
      host,
      port,
      remoteHost: `${host}:${port}`,
      username,
      password,
      requiresBridge,
      coreType: requiresBridge ? 'sing-box' : 'direct',
      latency: null
    };
    const r = await sendMsg('ADD_SERVER', { server });
    if (r?.ok) {
      inspectedServerId = server.id;
      document.getElementById('addServerDrawer').hidden = true;
      renderAll(r.state);
    }
  });

  document.getElementById('btnAddDesktopBridge').addEventListener('click', async () => {
    const server = {
      id: `srv-desktop-${Date.now()}`,
      name: 'LAZEYKA Desktop (локальный мост)',
      flag: '🖥️',
      protocol: 'SOCKS5',
      displayProto: 'LAZEYKA',
      host: '127.0.0.1',
      port: 20808,
      remoteHost: '127.0.0.1:20808',
      username: '',
      password: '',
      requiresBridge: false,
      coreType: 'direct',
      latency: null,
      note: 'Использует активное соединение клиента LAZEYKA (:20808)'
    };
    const r = await sendMsg('ADD_SERVER', { server });
    if (r?.ok) {
      inspectedServerId = server.id;
      document.getElementById('addServerDrawer').hidden = true;
      renderAll(r.state);
    }
  });

  document.getElementById('btnInspConnect').addEventListener('click', async () => {
    if (!inspectedServerId) return;
    transientError = '';
    const isSame = state.connected && state.activeServerId === inspectedServerId;
    if (isSame) {
      const r = await sendMsg('TOGGLE_CONNECTION', { force: false });
      if (r?.state) renderAll(r.state);
    } else {
      await sendMsg('SELECT_SERVER', { serverId: inspectedServerId });
      const r = await sendMsg('TOGGLE_CONNECTION', { force: true });
      if (!r?.ok) transientError = r?.error || 'Не удалось подключиться к узлу';
      if (r?.state) renderAll(r.state);
    }
  });

  document.getElementById('btnInspDelete').addEventListener('click', async () => {
    if (!inspectedServerId) return;
    const r = await sendMsg('DELETE_SERVER', { serverId: inspectedServerId });
    if (r?.ok) {
      inspectedServerId = r.state.activeServerId;
      renderAll(r.state);
    }
  });

  document.getElementById('btnImportSub').addEventListener('click', async () => {
    const inputEl = document.getElementById('subUrlInput');
    const feedbackEl = document.getElementById('subFeedback');
    const url = inputEl.value.trim();
    if (!url) return;

    const btn = document.getElementById('btnImportSub');
    btn.disabled = true;
    btn.textContent = 'Загрузка...';
    feedbackEl.hidden = true;

    const r = await sendMsg('IMPORT_SUBSCRIPTION', { url });
    btn.disabled = false;
    btn.textContent = 'Загрузить подписку';

    if (r?.ok) {
      inputEl.value = '';
      feedbackEl.hidden = false;
      feedbackEl.style.color = 'var(--accent)';
      feedbackEl.textContent = `Успешно добавлено узлов: ${r.added}`;
      renderAll(r.state);
    } else {
      feedbackEl.hidden = false;
      feedbackEl.style.color = 'var(--danger)';
      feedbackEl.textContent = `Ошибка импорта: ${r?.error || 'неизвестная ошибка'}`;
    }
  });

  document.getElementById('btnImportSubFile').addEventListener('click', () => {
    document.getElementById('subFileInput').click();
  });

  document.getElementById('subFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const feedbackEl = document.getElementById('subFeedback');
    feedbackEl.hidden = false;
    feedbackEl.style.color = 'var(--text-secondary)';
    feedbackEl.textContent = `Импортирую «${file.name}»...`;

    try {
      const content = await file.text();
      e.target.value = '';
      const bgRes = await sendMsg('IMPORT_SUBSCRIPTION', { url: content, fileName: file.name });
      if (bgRes?.ok) {
        feedbackEl.style.color = 'var(--accent)';
        feedbackEl.textContent = `Файл «${file.name}»: добавлено узлов — ${bgRes.added}`;
        renderAll(bgRes.state);
        return;
      }

      const { nodes } = parseSubscriptionDetailed(content, DEFAULT_BRIDGE_PORT, file.name);
      if (nodes.length === 0) {
        feedbackEl.style.color = 'var(--danger)';
        feedbackEl.textContent = `В файле «${file.name}» не найдено поддерживаемых узлов`;
        return;
      }
      const subId = `sub-${Date.now()}`;
      const tagged = nodes.map((s) => ({ ...s, subscriptionId: subId }));
      const fileUrl = `file://${file.name}`;
      const nextServers = [...(state.servers || []), ...tagged];
      const nextSubs = [
        { id: subId, url: fileUrl, title: `📄 ${file.name}`, count: tagged.length, updatedAt: new Date().toLocaleString('ru-RU') },
        ...(state.subscriptions || []).filter((s) => s.url !== fileUrl)
      ];
      const r = await sendMsg('UPDATE_SETTINGS', {
        servers: nextServers,
        subscriptions: nextSubs,
        activeServerId: state.activeServerId || tagged[0].id
      });
      if (r?.ok) {
        feedbackEl.style.color = 'var(--accent)';
        feedbackEl.textContent = `Файл «${file.name}»: добавлено узлов — ${tagged.length}`;
        renderAll(r.state);
      }
    } catch (err) {
      feedbackEl.style.color = 'var(--danger)';
      feedbackEl.textContent = `Ошибка файла: ${err.message}`;
    }
  });

  document.querySelectorAll('#rulesModeBar .seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      transientError = '';
      const r = await sendMsg('SET_ROUTING_MODE', { mode: btn.dataset.mode });
      if (!r?.ok) transientError = r?.error || 'Ошибка смены режима';
      if (r?.state) renderAll(r.state);
    });
  });

  document.getElementById('btnAddBypass').addEventListener('click', async () => {
    const val = normalizeDomainRule(document.getElementById('bypassDomainInput').value);
    if (!val) return;
    const next = Array.from(new Set([...(state.customBypassDomains || []), val]));
    document.getElementById('bypassDomainInput').value = '';
    const r = await sendMsg('UPDATE_SETTINGS', { customBypassDomains: next });
    if (r?.state) renderAll(r.state);
  });

  document.getElementById('btnAddProxy').addEventListener('click', async () => {
    const val = normalizeDomainRule(document.getElementById('proxyDomainInput').value);
    if (!val) return;
    const next = Array.from(new Set([...(state.customProxyDomains || []), val]));
    document.getElementById('proxyDomainInput').value = '';
    const r = await sendMsg('UPDATE_SETTINGS', { customProxyDomains: next });
    if (r?.state) renderAll(r.state);
  });

  document.getElementById('swKillSwitch').addEventListener('click', async () => {
    const r = await sendMsg('UPDATE_SETTINGS', { killSwitch: !(state.killSwitch !== false) });
    if (r?.state) renderAll(r.state);
  });

  document.getElementById('swWebrtc').addEventListener('click', async () => {
    const r = await sendMsg('UPDATE_SETTINGS', { webrtcProtection: !state.webrtcProtection });
    if (r?.state) renderAll(r.state);
  });

  document.getElementById('dnsSelect').addEventListener('change', async (e) => {
    const r = await sendMsg('UPDATE_SETTINGS', { dnsProvider: e.target.value });
    if (r?.state) renderAll(r.state);
  });

  document.querySelectorAll('.accent-dot').forEach((dot) => {
    dot.addEventListener('click', async () => {
      const r = await sendMsg('UPDATE_SETTINGS', {
        theme: { ...state.theme, accent: dot.dataset.accent }
      });
      if (r?.state) renderAll(r.state);
    });
  });

  document.getElementById('btnClearLogs').addEventListener('click', async () => {
    const r = await sendMsg('CLEAR_LOGS');
    if (r?.ok) renderAll(r.state);
  });

  setInterval(() => {
    if (state?.connected && state?.connectedSince) {
      document.getElementById('chipUptime').textContent = `⏱ ${formatUptime(Date.now() - state.connectedSince)}`;
    }
  }, 1000);

  window.addEventListener('pointermove', (e) => {
    const x = `${Math.round((e.clientX / window.innerWidth) * 100)}%`;
    const y = `${Math.round((e.clientY / window.innerHeight) * 100)}%`;
    document.documentElement.style.setProperty('--mx', x);
    document.documentElement.style.setProperty('--my', y);
  }, { passive: true });
}

init();
