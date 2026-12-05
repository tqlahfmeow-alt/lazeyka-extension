// popup.js — логика компактного и единого расширенного окна LAZEYKA v2.1.0
import { DEFAULT_BRIDGE_PORT, SITE_CHECKS, parseProxyUri, parseSubscriptionDetailed, normalizeDomainRule } from './shared/defaults.js';

let currentState = null;
let uptimeTimer = null;
let popServerLimit = 200;
let popServerQuery = '';
let transientError = '';
let staleServiceWorker = false;

const TAB_TITLES = {
  home: 'Главная',
  servers: 'Серверы',
  subs: 'Подписки',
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
  if (h > 0) return `${h}ч ${String(m).padStart(2, '0')}м`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function applyTheme(theme) {
  if (!theme) return;
  document.documentElement.setAttribute('data-accent', theme.accent || 'emerald');
  document.querySelectorAll('.accent-dot').forEach((d) => {
    d.classList.toggle('active', d.dataset.accent === (theme.accent || 'emerald'));
  });
}

function setExpanded(expanded) {
  document.body.classList.toggle('is-expanded', expanded);
  document.getElementById('btnExpand').setAttribute('aria-expanded', String(expanded));
  document.getElementById('fullView').setAttribute('aria-hidden', String(!expanded));
}

function switchTab(tabName) {
  document.querySelectorAll('.fv-nav-item').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === tabName);
  });
  document.querySelectorAll('.fv-pane').forEach((p) => {
    p.classList.toggle('active', p.id === `fv-pane-${tabName}`);
  });
  document.getElementById('fvTitle').textContent = TAB_TITLES[tabName] || 'LAZEYKA';
}

function isLegacyNode(srv) {
  if (!srv) return false;
  if (srv.rawConfig || srv.rawUri) return false;
  const isLocal = srv.host === '127.0.0.1' || srv.host === 'localhost';
  const noteHasBridge = String(srv.note || '').includes('→');
  return isLocal && noteHasBridge;
}

function renderErrors(errMsg) {
  const text = staleServiceWorker
    ? 'Фоновый модуль Chrome остался от прошлой версии. Нажмите «Перезагрузить» (или ↻ на chrome://extensions).'
    : (errMsg || '');
  const popBanner = document.getElementById('popErrorBanner');
  const popText = document.getElementById('popErrorText');
  const popReload = document.getElementById('popBtnReloadExt');
  const fvBanner = document.getElementById('fvErrorBanner');
  const fvText = document.getElementById('fvErrorText');
  const fvReload = document.getElementById('fvBtnReloadExt');

  if (text) {
    popText.textContent = text;
    popBanner.hidden = false;
    popReload.hidden = !staleServiceWorker;
    fvText.textContent = text;
    fvBanner.hidden = false;
    fvReload.hidden = !staleServiceWorker;
  } else {
    popBanner.hidden = true;
    popReload.hidden = true;
    fvBanner.hidden = true;
    fvReload.hidden = true;
  }
}

function render(state) {
  currentState = state;
  applyTheme(state.theme);

  renderErrors(transientError || state.lastError || '');

  document.body.classList.toggle('is-connected', Boolean(state.connected));
  document.getElementById('statusTitle').textContent = state.connected ? 'Подключено' : 'Отключено';
  document.getElementById('statusSub').textContent = state.connected
    ? (state.tunnelInfo?.engine ? `Туннель (${state.tunnelInfo.engine})` : 'Туннель активен')
    : 'Готов к подключению';

  const uptimeText = state.connected && state.connectedSince
    ? formatUptime(Date.now() - state.connectedSince)
    : '00:00';

  const uptimeEl = document.getElementById('uptimeLabel');
  if (state.connected) {
    uptimeEl.hidden = false;
    uptimeEl.textContent = `В сети: ${uptimeText}`;
  } else {
    uptimeEl.hidden = true;
    uptimeEl.textContent = '';
  }

  document.querySelectorAll('.mode-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.routingMode);
  });

  const select = document.getElementById('serverSelect');
  select.innerHTML = '';
  if (state.servers.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Нет добавленных серверов';
    select.appendChild(opt);
  } else {
    for (const srv of state.servers) {
      const opt = document.createElement('option');
      opt.value = srv.id;
      opt.textContent = `${srv.flag || '🌐'} ${srv.name}${isLegacyNode(srv) ? ' (переимпортируйте)' : ''}`;
      if (srv.id === state.activeServerId) opt.selected = true;
      select.appendChild(opt);
    }
  }

  const activeSrv = state.servers.find((s) => s.id === state.activeServerId) || state.servers[0];
  const ipBadge = document.getElementById('ipBadge');
  if (activeSrv) {
    document.getElementById('protoBadge').textContent = activeSrv.displayProto || activeSrv.protocol;
    if (state.connected && state.tunnelInfo) {
      document.getElementById('endpointBadge').textContent = `${state.tunnelInfo.engine} · ${state.tunnelInfo.host}:${state.tunnelInfo.port}`;
    } else if (activeSrv.remoteHost) {
      document.getElementById('endpointBadge').textContent = activeSrv.remoteHost;
    } else {
      document.getElementById('endpointBadge').textContent = `${activeSrv.host}:${activeSrv.port}`;
    }
    document.getElementById('latencyBadge').textContent = activeSrv.latency ? `${activeSrv.latency} мс` : '— мс';
  } else {
    document.getElementById('protoBadge').textContent = '—';
    document.getElementById('endpointBadge').textContent = 'Добавьте сервер';
    document.getElementById('latencyBadge').textContent = '— мс';
  }

  if (state.connected && state.exitIpInfo?.ip) {
    ipBadge.hidden = false;
    ipBadge.textContent = state.exitIpInfo.countryCode
      ? `${state.exitIpInfo.countryCode} · ${state.exitIpInfo.ip}`
      : `IP: ${state.exitIpInfo.ip}`;
  } else {
    ipBadge.hidden = true;
  }

  // Компактная сетка сайтов
  const grid = document.getElementById('sitesGrid');
  grid.innerHTML = '';
  for (const site of SITE_CHECKS) {
    const info = state.siteStatus?.[site.id];
    const chip = document.createElement('div');
    chip.className = 'site-chip';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'site-name';
    nameSpan.textContent = site.name;
    const stateSpan = document.createElement('span');
    if (!info) {
      stateSpan.className = 'site-state idle';
      stateSpan.textContent = '—';
    } else if (info.status === 'ok') {
      stateSpan.className = 'site-state ok';
      stateSpan.textContent = `${info.ms} мс`;
    } else if (info.status === 'timeout') {
      stateSpan.className = 'site-state timeout';
      stateSpan.textContent = 'таймаут';
    } else {
      stateSpan.className = 'site-state blocked';
      stateSpan.textContent = 'закрыт';
    }
    chip.append(nameSpan, stateSpan);
    grid.appendChild(chip);
  }

  renderFullView(state, activeSrv, uptimeText);
}

function renderFullView(state, activeSrv, uptimeText) {
  document.getElementById('fvStatusText').textContent = state.connected ? 'В сети' : 'Отключено';
  const activeCount = (state.connected ? 1 : 0) + (state.killSwitch !== false ? 1 : 0) + (state.webrtcProtection ? 1 : 0);
  document.getElementById('fvRingCount').textContent = activeCount;
  document.getElementById('fvRingProgress').style.strokeDashoffset = String(314 - (314 * activeCount) / 3);

  document.getElementById('fvHeroTitle').textContent = state.connected ? 'LAZEYKA работает' : 'LAZEYKA отключена';
  document.getElementById('fvHeroDesc').textContent = state.connected
    ? 'Трафик маршрутизируется по правилам'
    : 'Готово к запуску туннеля';
  document.getElementById('fvBtnPower').textContent = state.connected ? 'Отключить' : 'Включить';
  document.getElementById('fvChipUptime').textContent = `⏱ ${uptimeText}`;
  document.getElementById('fvChipMode').textContent = `🌐 ${MODE_LABELS[state.routingMode]}`;

  const fvChipIp = document.getElementById('fvChipIp');
  if (state.connected && state.exitIpInfo?.ip) {
    fvChipIp.hidden = false;
    fvChipIp.textContent = state.exitIpInfo.countryCode
      ? `${state.exitIpInfo.countryCode} · ${state.exitIpInfo.ip}`
      : state.exitIpInfo.ip;
  } else {
    fvChipIp.hidden = true;
  }

  document.getElementById('fvModProxy').textContent = state.connected ? 'Вкл' : 'Выкл';
  document.getElementById('fvModProxy').className = state.connected ? 'badge badge-ok' : 'badge';
  document.getElementById('fvModProxySub').textContent = state.connected && state.tunnelInfo
    ? `${state.tunnelInfo.engine} · :${state.tunnelInfo.port}`
    : 'Отключено';
  document.getElementById('fvModRoute').textContent = MODE_LABELS[state.routingMode];
  document.getElementById('fvModNode').textContent = activeSrv ? `${activeSrv.flag || '🌐'} ${activeSrv.name}` : '—';

  const fvSites = document.getElementById('fvSitesGrid');
  fvSites.innerHTML = '';
  for (const site of SITE_CHECKS) {
    const info = state.siteStatus?.[site.id];
    const card = document.createElement('div');
    card.className = 'fv-site-mini';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'site-name';
    nameSpan.textContent = site.name;
    const statusText = !info ? '—' : info.status === 'ok' ? `${info.ms} мс` : info.status === 'timeout' ? 'таймаут' : 'закрыт';
    const cls = !info ? 'idle' : info.status;
    const stSpan = document.createElement('span');
    stSpan.className = `site-state ${cls}`;
    stSpan.textContent = statusText;
    card.append(nameSpan, stSpan);
    fvSites.appendChild(card);
  }
  if (state.lastSiteCheckAt) {
    document.getElementById('fvLastCheck').textContent = `Проверено: ${state.lastSiteCheckAt}`;
  }

  // Серверы
  const srvList = document.getElementById('popServersList');
  srvList.innerHTML = '';
  const filteredServers = popServerQuery.trim()
    ? state.servers.filter((s) =>
        s.name.toLowerCase().includes(popServerQuery) ||
        (s.displayProto || s.protocol).toLowerCase().includes(popServerQuery)
      )
    : state.servers;
  const visibleServers = filteredServers.slice(0, popServerLimit);
  if (visibleServers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.style.padding = '12px 0';
    empty.textContent = 'Серверы не добавлены. Вставьте ссылку или импортируйте подписку/файл.';
    srvList.appendChild(empty);
  }
  for (const srv of visibleServers) {
    const row = document.createElement('div');
    row.className = `exp-srv-item${srv.id === state.activeServerId ? ' active' : ''}`;

    const infoDiv = document.createElement('div');
    infoDiv.className = 'exp-srv-info';
    infoDiv.setAttribute('role', 'button');
    infoDiv.setAttribute('tabindex', '0');

    const nameDiv = document.createElement('div');
    nameDiv.className = 'exp-srv-name';
    nameDiv.textContent = `${srv.flag || '🌐'} ${srv.name}`;

    const subDiv = document.createElement('div');
    subDiv.className = 'exp-srv-sub';
    const legacyTag = isLegacyNode(srv) ? ' · нужен переимпорт' : '';
    const ep = srv.remoteHost || `${srv.host}:${srv.port}`;
    subDiv.textContent = `${srv.displayProto || srv.protocol} · ${ep}${legacyTag}`;

    infoDiv.append(nameDiv, subDiv);
    infoDiv.addEventListener('click', async () => {
      transientError = '';
      const r = await sendMsg('SELECT_SERVER', { serverId: srv.id });
      if (!r?.ok) transientError = r?.error || 'Не удалось переключить сервер';
      if (r?.state) render(r.state);
      else render(currentState);
    });

    const pingSpan = document.createElement('span');
    pingSpan.className = 'exp-srv-ping';
    pingSpan.textContent = srv.latency ? `${srv.latency} мс` : '';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'exp-srv-del';
    delBtn.title = 'Удалить';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = await sendMsg('DELETE_SERVER', { serverId: srv.id });
      if (r?.ok) render(r.state);
    });

    row.append(infoDiv, pingSpan, delBtn);
    srvList.appendChild(row);
  }
  if (filteredServers.length > visibleServers.length) {
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn-glass btn-xs';
    moreBtn.style.width = '100%';
    moreBtn.textContent = `Показать ещё (${visibleServers.length} из ${filteredServers.length})`;
    moreBtn.addEventListener('click', () => {
      popServerLimit += 300;
      renderFullView(currentState, activeSrv, uptimeText);
    });
    srvList.appendChild(moreBtn);
  }

  // Подписки
  const subList = document.getElementById('popSubList');
  subList.innerHTML = '';
  for (const sub of state.subscriptions || []) {
    const item = document.createElement('div');
    item.className = 'exp-srv-item';

    const infoDiv = document.createElement('div');
    infoDiv.className = 'exp-srv-info';
    const titleDiv = document.createElement('div');
    titleDiv.className = 'exp-srv-name';
    titleDiv.textContent = sub.title || sub.url;
    const subDiv = document.createElement('div');
    subDiv.className = 'exp-srv-sub';
    subDiv.textContent = `Узлов: ${sub.count} · ${sub.updatedAt}`;
    infoDiv.append(titleDiv, subDiv);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'exp-srv-del';
    delBtn.title = 'Удалить подписку и её узлы';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const fb = document.getElementById('popSubFeedback');
      const r = await sendMsg('DELETE_SUBSCRIPTION', { subscriptionId: sub.id, url: sub.url });
      if (r?.ok) {
        fb.hidden = true;
        render(r.state);
      } else {
        fb.hidden = false;
        fb.style.color = 'var(--danger)';
        fb.textContent = `Не удалось удалить: ${r?.error || 'ошибка'}`;
      }
    });
    item.append(infoDiv, delBtn);
    subList.appendChild(item);
  }

  // Правила
  const bypassWrap = document.getElementById('popBypassChips');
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
      if (r?.state) render(r.state);
    });
    chip.append(label, btn);
    bypassWrap.appendChild(chip);
  }

  const proxyWrap = document.getElementById('popProxyChips');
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
      if (r?.state) render(r.state);
    });
    chip.append(label, btn);
    proxyWrap.appendChild(chip);
  }

  // Настройки
  document.getElementById('popSwKillSwitch').setAttribute('aria-checked', String(state.killSwitch !== false));
  document.getElementById('popSwWebrtc').setAttribute('aria-checked', String(Boolean(state.webrtcProtection)));
  document.getElementById('popDnsSelect').value = state.dnsProvider || 'cloudflare';

  // Логи
  const logsList = document.getElementById('popLogsList');
  logsList.innerHTML = '';
  for (const entry of (state.logs || []).slice(0, 50)) {
    const row = document.createElement('div');
    row.className = 'log-row';
    const timeSpan = document.createElement('span');
    timeSpan.className = 'log-time';
    timeSpan.textContent = `[${entry.time}]`;
    const lvlSpan = document.createElement('span');
    lvlSpan.className = `log-lvl-${entry.level}`;
    lvlSpan.textContent = String(entry.level || 'info').toUpperCase();
    const msgSpan = document.createElement('span');
    msgSpan.textContent = entry.message;
    row.append(timeSpan, lvlSpan, msgSpan);
    logsList.appendChild(row);
  }
}

async function refreshBridgeStatus() {
  try {
    const r = await sendMsg('GET_BRIDGE_STATUS');
    const txtEl = document.getElementById('popBridgeStatus');
    const badgeEl = document.getElementById('popBridgeBadge');
    if (r?.nativeAvailable) {
      const cores = [];
      if (r.info?.binaries?.xray) cores.push('Xray');
      if (r.info?.binaries?.singBox) cores.push('sing-box');
      txtEl.textContent = cores.length
        ? `Доступные ядра: ${cores.join(' + ')}`
        : 'Мост подключён, но не найдены xray.exe / sing-box.exe';
      badgeEl.textContent = cores.length ? 'Готово' : 'Нет ядра';
      badgeEl.className = cores.length ? 'badge badge-ok' : 'badge badge-err';
    } else {
      txtEl.textContent = 'Нативный мост не установлен (работают HTTP/HTTPS/SOCKS5 прокси)';
      badgeEl.textContent = 'Только прокси';
      badgeEl.className = 'badge';
    }
  } catch {
    // ignore
  }
}

function startUptimeLoop() {
  if (uptimeTimer) clearInterval(uptimeTimer);
  uptimeTimer = setInterval(() => {
    if (currentState?.connected && currentState?.connectedSince) {
      const t = formatUptime(Date.now() - currentState.connectedSince);
      document.getElementById('uptimeLabel').textContent = `В сети: ${t}`;
      document.getElementById('fvChipUptime').textContent = `⏱ ${t}`;
    }
  }, 1000);
}

async function init() {
  const res = await sendMsg('GET_STATE');
  if (res?.ok) {
    staleServiceWorker = res.swVersion !== '2.1.0';
    render(res.state);
    startUptimeLoop();
  }
  void refreshBridgeStatus();

  const doReloadExt = () => {
    chrome.runtime.reload();
  };
  document.getElementById('popBtnReloadExt').addEventListener('click', doReloadExt);
  document.getElementById('fvBtnReloadExt').addEventListener('click', doReloadExt);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.lazeyka_state?.newValue) {
      render(changes.lazeyka_state.newValue);
    }
  });

  const dismissError = async () => {
    transientError = '';
    renderErrors('');
    if (currentState?.lastError) {
      const r = await sendMsg('UPDATE_SETTINGS', { lastError: null });
      if (r?.state) render(r.state);
    }
  };
  document.getElementById('popErrorClose').addEventListener('click', dismissError);
  document.getElementById('fvErrorClose').addEventListener('click', dismissError);

  const toggleConn = async () => {
    transientError = '';
    const r = await sendMsg('TOGGLE_CONNECTION');
    if (!r?.ok) {
      transientError = r?.error || 'Не удалось включить VPN';
    }
    if (r?.state) render(r.state);
    else if (currentState) render(currentState);
  };
  document.getElementById('btnPower').addEventListener('click', toggleConn);
  document.getElementById('fvBtnPower').addEventListener('click', toggleConn);

  document.querySelectorAll('.mode-pill').forEach((btn) => {
    btn.addEventListener('click', async () => {
      transientError = '';
      const r = await sendMsg('SET_ROUTING_MODE', { mode: btn.dataset.mode });
      if (!r?.ok) transientError = r?.error || 'Ошибка смены режима';
      if (r?.state) render(r.state);
      else if (currentState) render(currentState);
    });
  });

  document.getElementById('serverSelect').addEventListener('change', async (e) => {
    transientError = '';
    const r = await sendMsg('SELECT_SERVER', { serverId: e.target.value });
    if (!r?.ok) transientError = r?.error || 'Ошибка переключения узла';
    if (r?.state) render(r.state);
    else if (currentState) render(currentState);
  });

  const checkSites = async () => {
    const r = await sendMsg('CHECK_SITES');
    if (r?.ok) render(r.state);
  };
  document.getElementById('btnCheckSites').addEventListener('click', checkSites);
  document.getElementById('fvBtnCheck').addEventListener('click', checkSites);

  document.getElementById('btnExpand').addEventListener('click', () => setExpanded(true));
  document.getElementById('btnCollapse').addEventListener('click', () => setExpanded(false));

  document.getElementById('btnManageServers').addEventListener('click', () => {
    setExpanded(true);
    switchTab('servers');
  });
  document.getElementById('fvJumpServers').addEventListener('click', () => switchTab('servers'));

  document.getElementById('fvBtnFullTab').addEventListener('click', () => sendMsg('OPEN_DASHBOARD_TAB'));
  document.getElementById('btnSidePanel').addEventListener('click', async () => {
    try {
      const win = await chrome.windows.getCurrent();
      if (win?.id && chrome.sidePanel?.open) {
        await chrome.sidePanel.open({ windowId: win.id });
        window.close();
        return;
      }
    } catch {
      // fallback via service worker
    }
    await sendMsg('OPEN_SIDE_PANEL');
    window.close();
  });

  document.querySelectorAll('.fv-nav-item').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  document.getElementById('popBtnAddUri').addEventListener('click', async () => {
    const input = document.getElementById('popUriInput');
    const node = parseProxyUri(input.value, DEFAULT_BRIDGE_PORT);
    if (!node) {
      transientError = 'Не удалось распознать ссылку (socks5://, http://, https://, vless://, hy2://, vmess://, trojan://, ss://)';
      renderErrors(transientError);
      return;
    }
    transientError = '';
    const r = await sendMsg('ADD_SERVER', { server: node });
    if (!r?.ok) transientError = r?.error || 'Ошибка добавления узла';
    else input.value = '';
    if (r?.state) render(r.state);
  });

  document.getElementById('popBtnPing').addEventListener('click', async () => {
    const btn = document.getElementById('popBtnPing');
    btn.disabled = true;
    btn.textContent = '...';
    const r = await sendMsg('PING_SERVERS');
    btn.disabled = false;
    btn.textContent = '⚡ Пинг';
    if (!r?.ok) {
      transientError = r?.error || 'Не удалось измерить пинг (проверьте нативный мост)';
      renderErrors(transientError);
    } else if (r?.state) {
      render(r.state);
    }
  });

  document.getElementById('popServerSearch').addEventListener('input', (e) => {
    popServerQuery = e.target.value.trim().toLowerCase();
    popServerLimit = 200;
    render(currentState);
  });

  document.getElementById('popBtnResetServers').addEventListener('click', async () => {
    const r = await sendMsg('TOGGLE_CONNECTION', { force: false });
    const r2 = await sendMsg('UPDATE_SETTINGS', {
      connected: false,
      connectedSince: null,
      servers: [],
      activeServerId: null,
      tunnelInfo: null,
      exitIpInfo: null,
      lastError: null
    });
    if (r2?.ok) render(r2.state);
    else if (r?.ok) render(r.state);
  });

  document.getElementById('popBtnImportSub').addEventListener('click', async () => {
    const input = document.getElementById('popSubInput');
    const fb = document.getElementById('popSubFeedback');
    const url = input.value.trim();
    if (!url) return;

    const btn = document.getElementById('popBtnImportSub');
    btn.disabled = true;
    btn.textContent = '...';
    fb.hidden = true;

    const r = await sendMsg('IMPORT_SUBSCRIPTION', { url });
    btn.disabled = false;
    btn.textContent = 'Загрузить';

    fb.hidden = false;
    if (r?.ok) {
      input.value = '';
      fb.style.color = 'var(--accent)';
      fb.textContent = `Добавлено узлов: ${r.added}`;
      render(r.state);
    } else {
      fb.style.color = 'var(--danger)';
      fb.textContent = `Ошибка: ${r?.error || 'неизвестная ошибка'}`;
    }
  });

  document.getElementById('popBtnSubFile').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html#subs') });
  });

  const dropZone = document.getElementById('popDropZone');
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
  });
  dropZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const fb = document.getElementById('popSubFeedback');
    fb.hidden = false;
    fb.style.color = 'var(--text-secondary)';
    fb.textContent = `Импортирую «${file.name}»...`;

    try {
      const content = await file.text();
      const bgRes = await sendMsg('IMPORT_SUBSCRIPTION', { url: content, fileName: file.name });
      if (bgRes?.ok) {
        fb.style.color = 'var(--accent)';
        fb.textContent = `Файл «${file.name}»: добавлено узлов — ${bgRes.added}`;
        render(bgRes.state);
        return;
      }

      const { nodes } = parseSubscriptionDetailed(content, DEFAULT_BRIDGE_PORT, file.name);
      if (nodes.length === 0) {
        fb.style.color = 'var(--danger)';
        fb.textContent = `В файле «${file.name}» не найдено поддерживаемых узлов`;
        return;
      }
      const subId = `sub-${Date.now()}`;
      const tagged = nodes.map((s) => ({ ...s, subscriptionId: subId }));
      const fileUrl = `file://${file.name}`;
      const nextServers = [...(currentState.servers || []), ...tagged];
      const nextSubs = [
        { id: subId, url: fileUrl, title: `📄 ${file.name}`, count: tagged.length, updatedAt: new Date().toLocaleString('ru-RU') },
        ...(currentState.subscriptions || []).filter((s) => s.url !== fileUrl)
      ];
      const r = await sendMsg('UPDATE_SETTINGS', {
        servers: nextServers,
        subscriptions: nextSubs,
        activeServerId: currentState.activeServerId || tagged[0].id
      });
      if (r?.ok) {
        fb.style.color = 'var(--accent)';
        fb.textContent = `Файл «${file.name}»: добавлено узлов — ${tagged.length}`;
        render(r.state);
      }
    } catch (err) {
      fb.style.color = 'var(--danger)';
      fb.textContent = `Ошибка файла: ${err.message}`;
    }
  });

  document.getElementById('popBtnAddBypass').addEventListener('click', async () => {
    const input = document.getElementById('popBypassInput');
    const val = normalizeDomainRule(input.value);
    if (!val) return;
    const next = Array.from(new Set([...(currentState.customBypassDomains || []), val]));
    input.value = '';
    const r = await sendMsg('UPDATE_SETTINGS', { customBypassDomains: next });
    if (r?.state) render(r.state);
  });

  document.getElementById('popBtnAddProxy').addEventListener('click', async () => {
    const input = document.getElementById('popProxyInput');
    const val = normalizeDomainRule(input.value);
    if (!val) return;
    const next = Array.from(new Set([...(currentState.customProxyDomains || []), val]));
    input.value = '';
    const r = await sendMsg('UPDATE_SETTINGS', { customProxyDomains: next });
    if (r?.state) render(r.state);
  });

  document.getElementById('popSwKillSwitch').addEventListener('click', async () => {
    const r = await sendMsg('UPDATE_SETTINGS', { killSwitch: !(currentState.killSwitch !== false) });
    if (r?.state) render(r.state);
  });

  document.getElementById('popSwWebrtc').addEventListener('click', async () => {
    const r = await sendMsg('UPDATE_SETTINGS', { webrtcProtection: !currentState.webrtcProtection });
    if (r?.state) render(r.state);
  });

  document.getElementById('popDnsSelect').addEventListener('change', async (e) => {
    const r = await sendMsg('UPDATE_SETTINGS', { dnsProvider: e.target.value });
    if (r?.state) render(r.state);
  });

  document.querySelectorAll('.accent-dot').forEach((dot) => {
    dot.addEventListener('click', async () => {
      const r = await sendMsg('UPDATE_SETTINGS', {
        theme: { ...currentState.theme, accent: dot.dataset.accent }
      });
      if (r?.state) render(r.state);
    });
  });

  document.getElementById('popBtnClearLogs').addEventListener('click', async () => {
    const r = await sendMsg('CLEAR_LOGS');
    if (r?.ok) render(r.state);
  });

  window.addEventListener('pointermove', (e) => {
    const x = `${Math.round((e.clientX / window.innerWidth) * 100)}%`;
    const y = `${Math.round((e.clientY / window.innerHeight) * 100)}%`;
    document.documentElement.style.setProperty('--mx', x);
    document.documentElement.style.setProperty('--my', y);
  }, { passive: true });
}

init();
