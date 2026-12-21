(() => {
  const hw = JSON.parse(document.getElementById('rig-spec').textContent);
  const dialog = document.getElementById('lab');
  const nav = dialog.querySelector('nav');
  const body = dialog.querySelector('section');
  const notice = dialog.querySelector('output');
  const launch = document.getElementById('lab-launch');
  const dock = document.getElementById('dock-lab');
  const panels = new Map();
  const adapters = {};
  const listeners = new Map();
  const wide = matchMedia('(min-width: 821px)');
  let adapter, frame, lastTick, failure = '';
  let resetting = false;

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem('cd93.lab.' + key)) ?? fallback; }
    catch { return fallback; }
  }
  function write(key, value) {
    if (resetting) return false;
    try {
      localStorage.setItem('cd93.lab.' + key, JSON.stringify(value));
      return true;
    } catch { return false; }
  }
  function reset() {
    if (!confirm('Restore the factory configuration and erase local lab history? Achievements will be kept.')) return;
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('cd93.lab.') || key === 'rig-nv' || key === 'rig-state') localStorage.removeItem(key);
      }
    } catch {}
    resetting = true;
    location.reload();
  }
  function on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    const group = listeners.get(type);
    group.add(fn);
    return () => group.delete(fn);
  }
  const changes = new Set(['ready', 'power', 'part', 'post', 'fault', 'thermal', 'load', 'bios', 'cable', 'raid', 'replace', 'reassembled']);
  function emit(type, data = {}) {
    const e = { ...data, type, at: Date.now() };
    if (type === 'power') failure = '';
    if (type === 'post') failure = e.ok ? '' : e.reason;
    if (e.message && type !== 'tick') {
      notice.textContent = e.message;
      notice.className = ['warn', 'err'].includes(e.level) ? 'lab-warn' : '';
      adapter?.log?.(e);
    }
    listeners.get(type)?.forEach(fn => fn(e));
    listeners.get('*')?.forEach(fn => fn(e));
    if (['cable', 'raid', 'thermal', 'fault', 'replace'].includes(type)) adapter?.sync();
    if (changes.has(type)) {
      launch.toggleAttribute('data-fault', !!failure || lab.raid.state() !== 'clean' || ac() < 2);
      refresh();
    }
  }
  function el(tag, text = '', className = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  }
  function button(text, fn) {
    const node = el('button', text);
    node.type = 'button';
    node.onclick = fn;
    return node;
  }
  function panel(id, label, render) {
    const tab = button(label, () => open(id));
    tab.dataset.tab = id;
    nav.append(tab);
    panels.set(id, { tab, label, render });
  }
  function active() { return dialog.open ? body.dataset.panel : ''; }
  function paint() {
    const view = panels.get(active());
    if (!view || !adapter) return;
    const focus = document.activeElement;
    const selector = 'button,input,select,summary,a';
    const i = Array.from(body.querySelectorAll(selector)).indexOf(focus);
    const top = body.scrollTop;
    const opened = Array.from(body.querySelectorAll('details'), d => d.open);
    body.replaceChildren();
    view.render(body);
    body.querySelectorAll('details').forEach((d, j) => { if (j < opened.length) d.open = opened[j]; });
    if (i !== -1) body.querySelectorAll(selector)[i]?.focus({ preventScroll: true });
    body.scrollTop = top;
  }
  function refresh() {
    if (!active() || frame) return;
    frame = requestAnimationFrame(() => { frame = null; paint(); });
  }
  function open(id = 'host') {
    if (!panels.has(id) || !adapter) return;
    if (!dialog.open) dialog.showModal();
    if (id !== body.dataset.panel) body.replaceChildren();
    body.dataset.panel = id;
    body.setAttribute('aria-label', panels.get(id).label);
    for (const [key, { tab }] of panels) tab.setAttribute('aria-pressed', String(key === id));
    paint();
    body.scrollTop = 0;
  }
  launch.onclick = dock.onclick = () => open();
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
  });
  window.addEventListener('keydown', e => { if (dialog.open) e.stopPropagation(); }, true);

  const host = () => adapter?.host() ?? null;
  function ac(h = host()) {
    if (!h) return 0;
    return [1, 2].filter(id => !h.missing.psu.includes(id) && lab.net.feed(id)).length;
  }
  function bmc() { return !!ac() && lab.net.up('bmc') && !adapter?.resetting?.(); }
  function signature(h) {
    const slots = ['cpu', 'dimm', 'disk', 'riser', 'fan', 'psu', 'sink'].map(k => h.missing[k].slice().sort());
    const serials = hw.bay.filter(b => !b.filler && !h.missing.disk.includes(b.bay)).map(b => lab.raid.drive(b.bay).serial);
    return JSON.stringify([hw.board.model, slots, serials]);
  }
  function crash(reason) {
    if (failure || !host()?.powered) return;
    failure = reason;
    emit('fault', { reason, level: 'err', message: reason === 'mce' ? 'Machine Check Exception · host halted' : 'Root volume unavailable · host halted' });
  }
  function activate() {
    const next = adapters[wide.matches ? 'desktop' : 'mobile'];
    if (!next || next === adapter) return;
    const previous = host();
    adapter = next;
    const saved = previous || read('chassis', null);
    if (typeof saved?.powered === 'boolean' && saved.missing) {
      adapter.restore(saved);
      if (!previous && saved.powered && ['mce', 'storage', 'config', 'memory'].includes(saved.failure)) failure = saved.failure;
    }
    lastTick = performance.now();
    launch.hidden = dock.hidden = false;
    emit('ready');
    const h = host();
    if (h.powered && !failure) {
      if (!lab.machine.training(h).ok) failure = 'memory';
      else if (!lab.raid.bootable()) failure = 'storage';
      else if (h.nv.mode === 'Legacy' && !(h.nv.netStack === 'Enabled' && h.nv.pxe === 'Enabled' && lab.net.pxe()) && h.nv.vmedia !== 'Attached') failure = 'config';
    }
    adapter.sync();
  }
  function connect(name, driver) {
    adapters[name] = driver;
    activate();
  }
  const lab = window.lab = {
    hw, on, emit, read, write, reset, el, button, panel, active, open, close: () => dialog.close(), refresh,
    connect, host, ac, bmc, crash, signature, hung: () => !!failure,
    part: (kind, id) => adapter.part(kind, id),
    power: (on, reason = 'button') => (reason !== 'bmc' || bmc()) && adapter.power(on, reason),
    load: on => adapter.load(on), bios: patch => adapter.bios(patch), inspect: source => adapter.inspect(source)
  };
  for (const type of ['part', 'power', 'post', 'fault']) on(type, () => {
    const h = host();
    if (h) write('chassis', { powered: h.powered, lid: h.lid, missing: h.missing, failure });
  });
  on('raid', e => { if (e.state === 'failed' && host()?.running) crash('storage'); });
  wide.addEventListener('change', activate);
  setInterval(() => {
    if (!adapter) return;
    const now = performance.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    emit('tick', { host: host(), dt });
  }, 1000);

  let recover = '', service = '', verification = '', previousPart = '', repetitions = 0;
  const cables = new Set();
  function interrupt() {
    cables.clear();
    service = verification = previousPart = '';
    repetitions = 0;
  }
  on('fault', e => { interrupt(); recover = e.reason === 'mce' ? 'halt' : ''; });
  on('power', e => {
    interrupt();
    if (e.reason === 'bmc' && bmc() && !e.on && recover === 'halt') recover = 'off';
    else if (e.reason === 'bmc' && bmc() && e.on && recover === 'off') recover = 'post';
    else recover = '';
  });
  on('post', e => {
    if (e.ok && recover === 'post' && bmc()) emit('bmc-recovery');
    recover = '';
  });
  on('bios', () => { interrupt(); recover = ''; });
  on('reassembled', interrupt);
  on('part', e => {
    recover = '';
    if (!e.powered || !host().running || !['fan', 'psu'].includes(e.kind)) return;
    const id = e.kind + e.id;
    const healthy = !host().missing.fan.length && ac() === hw.psu.n;
    if (e.out) {
      service = !service && (e.kind === 'fan' ? host().missing.fan.length === 1 && ac() === hw.psu.n : ac() === hw.psu.n - 1 && lab.net.feed(e.id)) ? id : '';
      verification = '';
    } else {
      if (service === id && healthy) {
        verification = id;
        repetitions = previousPart === id ? repetitions + 1 : 1;
        previousPart = id;
        if (repetitions === 3) emit('reseat', { kind: e.kind, id: e.id });
      }
      service = '';
    }
  });
  function verify() {
    if (verification && host().running && ac() === hw.psu.n && !host().missing.fan.length) {
      emit('maintenance', { unit: verification });
      verification = '';
    }
  }
  on('sel', verify);
  on('inventory', verify);
  on('cable', e => {
    if (!host()?.running) return;
    const key = e.port + ':' + e.kind;
    if (!e.connected) cables.add(key);
    else if (cables.delete(key) && (e.kind === 'feed' ? ac() === hw.psu.n : lab.net.up(e.port))) emit('readonly');
  });
})();
