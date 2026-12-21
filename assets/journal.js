(() => {
  'use strict';
  const L = window.lab;
  const { hw, el } = L;
  const range = n => Array.from({ length: n }, (_, i) => i);
  const parts = {
    disk: hw.bay.filter(b => !b.filler).map(b => b.bay),
    psu: range(hw.psu.n).map(i => i + 1),
    fan: range(hw.fan.n), cpu: range(hw.cpu.n), sink: range(hw.cpu.n),
    riser: hw.riser.map(r => r.slot),
    dimm: hw.dimm.banks.flatMap(b => range(b.n).map(i => b.code + i))
  };
  const slots = Object.entries(parts).flatMap(([kind, ids]) => ids.map(id => ({ kind, id, key: `${kind}:${id}` })));
  const validTime = n => Number.isSafeInteger(n) && n >= 0 && n < 8640000000000000;
  const count = n => Number.isSafeInteger(n) && n >= 0 && n < 1e12 ? n : 0;
  const duration = n => Number.isFinite(n) && n >= 0 && n < 1e12 ? n : 0;
  const serial = s => typeof s === 'string' && /^[a-z0-9._-]{1,48}$/i.test(s);
  const biosKeys = new Set(('ht cores numa memfreq power cstates determinism powerLimit memMode patrol above4g sriov iommu pcieSpeed mode secureBoot quietBoot bootOrder netStack pxe sbKeys tpm acRestore wol watchdog watchdogMin sol solBaud fanPolicy immNic vmedia ipMode ip mask gw').split(' '));
  const actions = new Map([
    ['sel', 'Read system event log'], ['smart', 'Read SMART'], ['inventory', 'Inspected inventory'],
    ['link-check', 'Checked link'], ['discovery', 'Read engineering file'], ['reassembled', 'Reseated components']
  ]);
  const limits = { bios: 24, replace: 24, activity: 120 };
  const group = type => type === 'bios' || type === 'replace' ? type : 'activity';
  const sampleLimit = 180;
  const validSample = s => Array.isArray(s) && s.length === 3 && validTime(s[0]) &&
    Number.isFinite(s[1]) && s[1] >= -50 && s[1] <= 250 && Number.isFinite(s[2]) && s[2] >= 0 && s[2] <= 10000;

  function record(e) {
    if (!validTime(e?.at) || typeof e.type !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(e.type)) return null;
    const { type, at } = e;
    const entry = { type, at };
    if (e.level === 'warn' || e.level === 'err') entry.level = e.level;
    if (type === 'bios') {
      entry.keys = Array.isArray(e.keys) ? [...new Set(e.keys.slice(0, 64).filter(k => biosKeys.has(k)))] : [];
      entry.message = entry.keys.length ? `BIOS changed: ${entry.keys.join(', ')}` : 'BIOS changed';
    } else if (type === 'replace') {
      const { kind, id, old, serial: next } = e;
      if (!slots.some(s => s.kind === kind && s.id === id) || !serial(old) || !serial(next) || old === next) return null;
      Object.assign(entry, { kind, id, old, serial: next, seconds: duration(e.seconds) });
      entry.message = `${kind.toUpperCase()} ${id}: ${old} → ${next} · ${elapsed(entry.seconds)} retired`;
    } else {
      if (['tick', 'ready', 'terminal', 'command', 'input', 'password'].includes(type)) return null;
      const message = typeof e.message === 'string' && e.message.trim() || actions.get(type);
      if (!message) return null;
      entry.message = message.slice(0, 240).replace(/[\x00-\x1f\x7f]/g, ' ');
    }
    return entry;
  }

  function elapsed(seconds) {
    return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${Math.floor(seconds) % 60}s`;
  }

  let sessionOnly = false;
  let saved;
  try { saved = L.read('journal', null); } catch { sessionOnly = true; }
  const seconds = Object.fromEntries(slots.map(({ key }) => [key, duration(saved?.seconds?.[key])]));
  const events = [];
  const samples = Array.isArray(saved?.samples) ? saved.samples.slice(-sampleLimit).filter(validSample) : [];
  const state = {
    seconds, events, samples, powered: duration(saved?.powered),
    restarts: count(saved?.restarts), unsafe: count(saved?.unsafe), replacements: count(saved?.replacements)
  };
  function insert(entry) {
    const category = group(entry.type);
    events.unshift(entry);
    let n = 0;
    const excess = events.findIndex(e => group(e.type) === category && ++n > limits[category]);
    if (excess >= 0) events.splice(excess, 1);
  }
  if (Array.isArray(saved?.events)) {
    saved.events.slice(0, limits.activity + limits.bios + limits.replace).reverse().map(record).filter(Boolean).forEach(insert);
  }
  saved = null;
  L.journal = {
    hours: (kind, id) => Math.floor((seconds[`${kind}:${id}`] || 0) / 3600),
    events: () => events.map(e => e.keys ? { ...e, keys: [...e.keys] } : { ...e })
  };

  let pending = 0;
  let update;
  function save() {
    pending = 0;
    try { sessionOnly = L.write('journal', state) === false; } catch { sessionOnly = true; }
  }
  window.addEventListener('pagehide', () => { if (pending) save(); });
  L.on('tick', ({ host, at, dt }) => {
    if (!host || !validTime(at) || !Number.isFinite(dt) || dt <= 0 || dt > 86400) return;
    if (host.powered) {
      state.powered += dt;
      for (const { kind, id, key } of slots) {
        if (host.missing[kind]?.includes(id) || (kind === 'psu' && !L.net.feed(id))) continue;
        seconds[key] += dt;
      }
    }
    const sample = [at, L.machine.temp(host), host.watts];
    if (validSample(sample)) {
      samples.push(sample);
      if (samples.length > sampleLimit) samples.shift();
    }
    if (++pending >= 10 || dt >= 10 || samples.length === 1) save();
    if (dialog.open) update?.();
  });
  L.on('*', e => {
    if (e.type === 'tick' || e.type === 'ready') return;
    let entry;
    if (e.type === 'power') {
      if (typeof e.on !== 'boolean') return;
      if (e.on) state.restarts++;
      else if (['ac', 'forced', 'thermal'].includes(e.reason)) state.unsafe++;
      entry = record({ ...e, message: e.message || (e.on ? 'Power on' : 'Power off') });
    } else if (e.type === 'replace') {
      const key = `${e.kind}:${e.id}`;
      entry = record({ ...e, seconds: seconds[key] });
      if (!entry) return;
      seconds[key] = 0;
      state.replacements++;
    } else if (e.type === 'inventory' && ['os', 'bios', 'bmc'].includes(e.source)) {
      entry = record({ ...e, message: `Inspected ${e.source.toUpperCase()} inventory` });
    } else if (e.type === 'smart' && parts.disk.includes(e.id)) {
      entry = record({ ...e, message: `Read SMART · bay ${e.id}` });
    } else entry = record(e);
    if (!entry) return;
    insert(entry);
    save();
  });

  function chart(root, field, title, unit, color) {
    const label = el('p');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 360 52');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svg.namespaceURI, 'polyline');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', '2');
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(line);
    root.append(label, svg);
    return () => {
      const values = samples.map(s => s[field]);
      const lo = Math.min(...values), hi = Math.max(...values);
      const format = n => `${Math.round(n)} ${unit}`;
      label.textContent = values.length ? `${title} · ${format(values[0])} → ${format(values.at(-1))} · range ${format(lo)} – ${format(hi)}` : `${title} · awaiting sample`;
      line.setAttribute('points', values.map((v, i) => `${i * 360 / Math.max(1, values.length - 1)},${hi === lo ? 26 : 49 - 46 * (v - lo) / (hi - lo)}`).join(' '));
    };
  }

  const expanded = new Set();
  function section(root, name) {
    const box = el('details');
    box.open = expanded.has(name);
    box.append(el('summary', name));
    box.addEventListener('toggle', () => {
      if (box.open) expanded.add(name);
      else expanded.delete(name);
    });
    root.append(box);
    return box;
  }
  function history(root, category) {
    const rows = events.filter(e => group(e.type) === category);
    if (!rows.length) root.append(el('p', 'No entries yet.'));
    for (const e of rows) {
      const row = el('p', '', e.level ? 'warning' : '');
      row.append(el('small', new Date(e.at).toLocaleString('en-GB')), ' ', e.message);
      root.append(row);
    }
  }
  const dialog = document.getElementById('management');
  const root = dialog.querySelector('section');
  dialog.querySelector('small').textContent = hw.board.model + ' / ' + hw.fw.bmc_chip + ' ' + hw.fw.bmc;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.addEventListener('close', () => { update = null; root.replaceChildren(); });
  L.management = () => {
    root.replaceChildren();
    if (!dialog.open) dialog.showModal();
    if (!L.bmc()) {
      root.append(el('p', 'Management controller unreachable. Check standby power and the management cable.', 'warning'));
      return;
    }
    const status = el('p', '', 'status');
    const controls = el('div', '', 'commands');
    const powerButton = L.button('', () => L.power(!L.host().powered, 'bmc'));
    const cycle = L.button('Power cycle', () => {
      if (!L.bmc() || !L.host().powered) return;
      L.power(false, 'bmc');
      if (!L.host().powered) L.power(true, 'bmc');
    });
    const inventory = el('pre');
    inventory.hidden = true;
    controls.append(powerButton, cycle, L.button('Inventory', () => {
      if (!L.bmc()) return;
      inventory.hidden = false;
      inventory.textContent = L.inspect('bmc');
    }));
    root.append(status, controls, inventory);
    function telemetry() {
      const h = L.host();
      const state = !h.powered ? 'Standby' : !h.running ? 'Halted' : L.machine.throttled() ? 'Throttled' : 'Running';
      status.textContent = [state, L.ac() + '/2 AC', Math.round(h.watts) + ' W', Math.round(L.machine.temp()) + ' °C', h.rpm + ' RPM'].join(' · ');
      powerButton.textContent = h.powered ? 'Power off' : 'Power on';
      cycle.disabled = !h.powered;
    }
    const warning = el('p', 'Storage unavailable. Changes are session-only.', 'warning');
    const total = el('h3');
    const trends = el('div', '', 'journal-trends');
    const span = el('small');
    trends.append(span);
    const temperature = chart(trends, 1, 'Temperature', '°C', '#f7be68');
    const power = chart(trends, 2, 'Power', 'W', '#52d9cb');
    root.append(warning, total, el('p', `${state.restarts} restarts · ${state.unsafe} unsafe shutdowns · ${state.replacements} replacements`), trends);
    const partsBox = section(root, 'Component hours');
    partsBox.append(el('p', 'Powered time, excluding factory hours. Replacement starts at zero.'));
    const grid = el('div', '', 'journal-hours');
    partsBox.append(grid);
    const meters = slots.map(({ kind, id, key }) => {
      const meter = el('span');
      const cell = el('div');
      cell.append(el('small', `${kind.toUpperCase()} ${id}`), meter);
      grid.append(cell);
      return () => { meter.textContent = elapsed(seconds[key]); };
    });
    history(section(root, 'Replacement history'), 'replace');
    history(section(root, 'BIOS changes'), 'bios');
    const activity = section(root, 'System event log (SEL)');
    const log = el('div');
    activity.append(log);
    function refreshLog() {
      log.replaceChildren();
      history(log, 'activity');
      const serial = hw.bay.find(b => b.bay === 5).serial;
      log.append(el('p', 'RMA closed · bay 4 retired · bay 5 installed ' + serial));
    }
    activity.addEventListener('toggle', () => {
      if (!activity.open || !L.bmc()) return;
      refreshLog();
      window.unlockBadge?.('logs');
      L.emit('sel', { serial: hw.bay.find(b => b.bay === 5).serial });
    });
    const resetBox = section(root, 'Maintenance');
    resetBox.append(el('p', 'Restore factory settings and clear local service history. Achievements are kept.'), L.button('Factory reset…', () => {
      if (pending) save();
      L.reset();
    }));
    let newest;
    update = () => {
      if (!L.bmc()) return dialog.close();
      telemetry();
      if (newest !== events[0] && activity.open) refreshLog();
      newest = events[0];
      warning.hidden = !sessionOnly;
      total.textContent = `Power-on time · ${elapsed(state.powered)}`;
      const stamp = s => new Date(s[0]).toLocaleTimeString('en-GB');
      span.textContent = samples.length ? `${samples.length} samples · ${stamp(samples[0])} → ${stamp(samples.at(-1))}` : 'Waiting for telemetry';
      temperature();
      power();
      if (partsBox.open) meters.forEach(draw => draw());
    };
    partsBox.addEventListener('toggle', () => { if (partsBox.open) meters.forEach(draw => draw()); });
    update();
    root.scrollTop = 0;
  };
  L.on('*', e => {
    if (dialog.open && e.type !== 'tick' && e.type !== 'ready') update?.();
  });
})();
