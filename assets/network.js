(function (L) {
  'use strict';

  const optics = ['sfp0', 'sfp1'];
  const ports = [...optics, 'eth0', 'eth1', 'bmc'];
  const feeds = ['A', 'B'];
  const saved = L.read('network', {});
  const lines = {};
  for (const name of [...feeds, ...ports]) {
    const old = saved?.[name];
    const installed = !optics.includes(name) || old?.installed !== false;
    lines[name] = {
      connected: installed && old?.connected !== false,
      installed,
      dirt: optics.includes(name) && Number.isFinite(old?.dirt) ? Math.min(20, Math.max(0, old.dirt)) : 0,
      crc: Number.isSafeInteger(old?.crc) && old.crc > 0 ? old.crc : 0,
      verify: old?.verify === true,
    };
  }

  let selected = 'sfp0';
  let primary = '';
  let inspected = '';
  const locating = new Set();
  const feed = id => lines[feeds[id - 1]]?.connected === true;
  const patch = name => ports.includes(name) && lines[name].connected;
  const installed = name => optics.includes(name) && lines[name].installed;
  const card = h => !h.missing.riser.includes(1) && h.nv.above4g !== 'Disabled';

  function rx(name, h = L.host()) {
    if (!h?.powered || !installed(name) || !patch(name) || !card(h)) return -40;
    const dirt = lines[name].dirt;
    return dirt ? -8 - dirt / 4 : name === 'sfp0' ? -4.1 : -4.4;
  }

  function path(name, h) {
    return patch(name) && (!optics.includes(name) || (card(h) && installed(name) && lines[name].dirt < 16));
  }

  function up(name, h = L.host()) {
    return !!h && (name === 'bmc' ? L.ac(h) > 0 : h.powered) && path(name, h);
  }

  function pxePort() {
    const h = L.host();
    return h && ports.find(name => name !== 'bmc' && path(name, h)) || '';
  }

  function loss(name, h = L.host()) {
    if (!up(name, h)) return 100;
    const dirt = lines[name].dirt;
    return dirt ? Math.round(dirt * dirt / 4 + 1) : 0;
  }

  function active(h = L.host()) {
    return primary && up(primary, h) ? primary : optics.find(name => up(name, h)) || '';
  }

  function reconcile() {
    const h = L.host();
    const from = primary;
    primary = active(h);
    if (from && primary && primary !== from && h.running) {
      L.emit('failover', { from, to: primary, message: `bond0: ${from} lost carrier · switched to ${primary}` });
    }
  }

  function inspect(port) {
    if (!ports.includes(port)) return;
    const line = lines[port];
    const signal = rx(port);
    if (line.dirt && signal < -7.5 && signal !== -40) {
      line.verify = true;
      L.write('network', lines);
    }
    L.emit('link-check', { port, disconnected: !patch(port) });
    if (line.verify && !line.dirt && rx(port) > -7.5) {
      line.verify = false;
      L.write('network', lines);
      L.emit('optic-fixed', { port, message: `${port}: RX restored to ${rx(port).toFixed(2)} dBm` });
    }
  }

  function change(port, kind) {
    const line = lines[port];
    let connected;
    let message;
    if (kind === 'dirt') {
      if (!installed(port) || !!line.dirt === line.connected) return;
      connected = !!line.dirt;
      line.dirt = connected ? 0 : 1;
      message = connected ? 'LC end face cleaned' : 'LC contamination · low RX power';
    } else if (kind === 'optic') {
      if (line.connected) return;
      connected = line.installed = !line.installed;
      message = connected ? 'SFP+ inserted' : 'SFP+ removed';
    } else {
      if (!line.installed) return;
      connected = line.connected = !line.connected;
      message = (kind === 'feed' ? 'AC feed' : 'patch') + (connected ? ' connected' : ' unplugged');
    }
    inspected = '';
    L.write('network', lines);
    L.emit('cable', { port, kind, connected, message: `${port}: ${message}`, level: connected ? 'ok' : 'warn' });
    L.refresh();
  }

  L.net = {
    feed, patch, active, inspect, pxePort,
    up: name => up(name), loss: name => loss(name), rx: name => rx(name),
    pxe: () => !!pxePort(),
    crc: name => ports.includes(name) ? lines[name].crc : 0,
    module: installed,
    locate(name, on) {
      if (on) locating.add(name);
      else locating.delete(name);
      if (L.active() === 'network') L.refresh();
    },
  };

  for (const type of ['ready', 'power', 'part', 'bios', 'cable', 'reassembled']) L.on(type, reconcile);
  L.on('tick', ({ host, dt }) => {
    let dirty = false;
    for (const port of optics) {
      const line = lines[port];
      if (!line.dirt || !up(port, host)) continue;
      line.crc += Math.ceil(loss(port, host) * (1 + host.load * 8) * dt);
      line.dirt = Math.min(20, line.dirt + dt);
      dirty = true;
      if (!up(port, host)) L.emit('cable', { port, kind: 'dirt', connected: false, level: 'warn', message: `${port}: RX below sensitivity · carrier lost` });
    }
    reconcile();
    if (dirty) {
      L.write('network', lines);
      if (L.active() === 'network') L.refresh();
    }
  });

  function status(name, h) {
    if (name === 'bmc' && !L.ac(h)) return 'No AC';
    if (name !== 'bmc' && !h.powered) return 'Off';
    if (optics.includes(name) && !card(h)) return 'No NIC';
    if (!lines[name].installed) return 'Empty';
    if (!patch(name)) return 'Open';
    if (!up(name, h)) return 'LOS';
    if (loss(name, h)) return 'Low RX';
    if (optics.includes(name)) return active(h) === name ? 'Active' : 'Backup';
    return 'Up';
  }

  function jack(name, label, state, live, h) {
    const button = L.button('', () => {
      selected = name;
      inspected = '';
      L.refresh();
    });
    button.className = 'net-jack';
    button.dataset.port = name;
    button.setAttribute('aria-pressed', String(selected === name));
    button.classList.toggle('net-live', live);
    button.classList.toggle('net-plug', lines[name].connected);
    button.classList.toggle('net-identify', locating.has(name));
    button.classList.toggle('net-alert', live && ports.includes(name) && loss(name, h) > 0);
    button.append(L.el('span', label), L.el('i'), L.el('span', state));
    return button;
  }

  L.panel('network', 'Rear I/O', root => {
    const h = L.host();
    if (!h) return;
    const name = selected;
    const line = lines[name];
    const optical = optics.includes(name);
    const board = L.el('div', '', 'net-board');
    for (const [i, id] of feeds.entries()) {
      const present = !h.missing.psu.includes(i + 1);
      const live = present && feed(i + 1);
      board.append(jack(id, `AC ${id}`, !present ? 'Empty' : live ? 'Live' : 'Open', live, h));
    }
    for (const id of ports) board.append(jack(id, id === 'bmc' ? 'BMC' : id, status(id, h), up(id, h), h));
    root.append(L.el('h3', 'Rear I/O'), board, L.el('p', `${L.ac(h)}/2 PSU live · bond0 / active-backup: ${active(h) || 'down'}`));
    const detail = L.el('div', '', 'lab-card');
    const actions = L.el('div', '', 'lab-row');
    const control = (label, kind, disabled = false) => {
      const button = L.button(label, () => change(name, kind));
      button.disabled = disabled;
      actions.append(button);
    };
    root.append(detail);
    if (feeds.includes(name)) {
      const id = feeds.indexOf(name) + 1;
      detail.append(L.el('h4', `Feed ${name} → PSU ${id}`), L.el('p', `Cord ${line.connected ? 'connected' : 'unplugged'} · supply ${h.missing.psu.includes(id) ? 'removed' : 'installed'}`));
      if (h.powered && feed(id) && !h.missing.psu.includes(id) && L.ac(h) === 1) detail.append(L.el('p', 'Last live feed — unplugging cuts host power.', 'lab-warn'));
      control(line.connected ? 'Unplug AC' : 'Connect AC', 'feed');
      detail.append(actions);
      return;
    }
    const role = optical ? '10GBASE-SR' : name === 'bmc' ? 'Management' : '1000BASE-T';
    detail.append(L.el('h4', `${name} · ${role} · ${status(name, h)}`));
    const signal = rx(name, h);
    if (optical) {
      const reading = !installed(name) ? 'SFP+ absent' : !h.powered || !card(h) ? 'DOM unavailable' : signal === -40 ? 'RX dark' : `RX ${signal.toFixed(2)} dBm`;
      detail.append(L.el('p', `${reading} · ${L.net.crc(name)} CRC · ${loss(name, h)}% loss`, up(name, h) && !line.dirt ? 'lab-ok' : 'lab-warn'));
    }
    control(line.connected ? 'Unplug patch' : 'Plug patch', 'patch', !line.installed);
    if (optical) control(line.installed ? 'Remove SFP+' : 'Insert SFP+', 'optic', line.connected);
    actions.append(L.button('Inspect', () => {
      inspected = name;
      inspect(name);
      L.refresh();
    }));
    detail.append(actions);
    if (optical && line.installed) {
      if (!line.dirt && line.connected) control('Simulate dirt', 'dirt');
      if (line.dirt) control('Clean LC', 'dirt', line.connected);
      detail.append(L.el('p', line.dirt ? 'Inspect RX, unplug the patch, clean the LC end face, reconnect and inspect again.' : 'Unplug the patch before removing the optic. Inspect to check the light level.'));
    }
    if (inspected === name) {
      const notes = [line.connected ? 'Patch seated' : 'Patch disconnected'];
      if (optical) {
        notes.push(!line.installed ? 'Empty SFP+ cage' : line.dirt ? 'Contaminated LC' : 'Clean LC');
        if (h.powered && installed(name) && card(h)) notes.push(`RX alarm (< −7.5 dBm): ${signal < -7.5 ? 'ON' : 'off'}`);
      }
      notes.push(up(name, h) ? 'Carrier present' : 'No carrier');
      detail.append(L.el('p', notes.join(' · ')));
    }
    root.append(L.el('small', `PXE path: ${pxePort() || 'none'} · BMC uses standby AC. Select a socket to service it.`));
  });
})(window.lab);
