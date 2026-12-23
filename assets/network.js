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
      handled: old?.handled === true,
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

  function inspect(port, physical = false) {
    if (!ports.includes(port)) return;
    const line = lines[port];
    if (line.dirt && (physical || rx(port) !== -40)) {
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
      if (!optics.includes(port) || line.connected) return;
      connected = true;
      line.handled = false;
      line.dirt = 0;
      message = 'LC end face cleaned';
    } else if (kind === 'optic') {
      if (line.connected) return;
      connected = line.installed = !line.installed;
      message = connected ? 'SFP+ inserted' : 'SFP+ removed';
    } else {
      if (!line.installed) return;
      connected = line.connected = !line.connected;
      message = (kind === 'feed' ? 'AC feed' : 'patch') + (connected ? ' connected' : ' unplugged');
      if (optics.includes(port) && !connected) {
        if (line.handled && !line.dirt) line.dirt = 1;
        line.handled = true;
      }
    }
    inspected = '';
    L.write('network', lines);
    L.emit('cable', { port, kind, connected, message: `${port}: ${message}`, level: connected ? 'ok' : 'warn' });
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
      render();
    },
  };

  for (const type of ['ready', 'power', 'part', 'bios', 'cable', 'reassembled']) L.on(type, () => {
    reconcile();
    render();
  });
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
      render();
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

  const dialog = L.el('dialog');
  dialog.id = 'rear';
  dialog.setAttribute('aria-labelledby', 'rear-title');
  const header = L.el('div', '', 'rear-row');
  const title = L.el('h2', 'Rear I/O');
  title.id = 'rear-title';
  header.append(title, L.button('Close', () => dialog.close()));
  const chassis = L.el('div', '', 'rear-chassis');
  const detail = L.el('h3');
  const note = L.el('p');
  note.setAttribute('role', 'status');
  const actions = L.el('div', '', 'rear-row');
  dialog.append(header, chassis, detail, actions, note);
  document.body.append(dialog);

  function socket(name) {
    const ac = feeds.includes(name);
    const optical = optics.includes(name);
    const jack = L.button('', () => select(name));
    jack.dataset.port = name;
    const label = ac ? `AC ${name}` : name === 'bmc' ? 'BMC' : name;
    const cutout = ac ? 'M19 48L30 36H70L81 48V84H19Z' : optical ? 'M11 39H89V81H11Z' : 'M19 42H38V35H62V42H81V85H19Z';
    const cable = optical ? 'M44 86C44 135 17 130 17 181M56 86C56 135 29 130 29 181' : 'M50 86C50 136 78 132 78 181';
    const width = ac ? 21 : optical ? 8 : 14;
    jack.innerHTML = `<span>${label}</span><svg aria-hidden="true" viewBox="0 0 100 160">
      <rect x="3" y="23" width="94" height="75" rx="4" fill="#34434a" stroke="#b4c1c4"/>
      <path d="${cutout}" fill="#04090e" stroke="#121c21" stroke-width="6"/>
      <path d="${cutout}" fill="none" stroke="#87939a"/>
      ${ac ? '<path stroke="#bbc4c6" stroke-width="5" d="M35 59v15M50 46v15M65 59v15"/>' : optical ? `
        <g class="rear-module"><rect x="12" y="40" width="76" height="40" rx="2" fill="#b2bdbe"/>
        <path fill="#0c1a21" d="M18 45h30v27H18zM52 45h30v27H52z"/>
        <path d="M14 53v33h72V53" fill="none" stroke="#42c9b9" stroke-width="5"/></g>` :
        '<path stroke="#e9b55e" stroke-width="15" stroke-dasharray="3 3" d="M27 72h47"/>'}
      <g class="rear-cord">
        <path d="${cable}" fill="none" stroke="#060b10" stroke-width="${width + 3}"/>
        <path d="${cable}" fill="none" stroke="currentColor" stroke-width="${width}"/>
        <path d="${cable}" transform="translate(-2)" fill="none" stroke="#ffffff36" stroke-width="2"/>
        ${optical ? '<path fill="#c8e8ec" d="M21 48h23v26H21zM56 48h23v26H56z"/><path fill="currentColor" d="M20 61h26l2 41H34zM54 61h26l-14 41H52z"/>' :
          '<path d="M23 48H77V83L63 94V108H37V94L23 83Z" fill="currentColor" stroke="#08121b" stroke-width="3"/>'}
        <path d="M26 56h48M30 62h40" stroke="#ffffff45" stroke-width="3"/>
        <path d="M36 87h28M36 92h28M36 97h28" stroke="#03111e88" stroke-width="3"/>
      </g>
      <circle cx="83" cy="12" r="7" fill="var(--lamp)" stroke="#070a0e" stroke-width="2"/>
    </svg>`;
    chassis.append(jack);
    return h => {
      const missing = ac && h.missing.psu.includes(feeds.indexOf(name) + 1);
      const live = ac ? !missing && lines[name].connected : up(name, h);
      const state = ac ? missing ? 'No PSU' : live ? 'Live' : 'Open' : status(name, h);
      jack.setAttribute('aria-label', `${label} · ${state}`);
      jack.setAttribute('aria-pressed', String(name === selected));
      jack.classList.toggle('live', live);
      jack.classList.toggle('alert', optical && lines[name].connected && !!lines[name].dirt && h.powered && card(h));
      jack.classList.toggle('locate', locating.has(name));
      jack.classList.toggle('unplugged', !lines[name].connected);
      jack.classList.toggle('empty', !lines[name].installed);
    };
  }

  const sockets = [...feeds, ...ports].map(socket);
  const cord = L.button('', () => change(selected, feeds.includes(selected) ? 'feed' : 'patch'));
  const optic = L.button('', () => change(selected, 'optic'));
  const check = L.button('Inspect', () => {
    inspected = selected;
    inspect(selected, true);
    render();
  });
  const clean = L.button('Clean LC', () => change(selected, 'dirt'));
  actions.append(cord, optic, check, clean);

  function render() {
    const h = L.host();
    if (!dialog.open || !h) return;
    for (const update of sockets) update(h);
    const name = selected;
    const line = lines[name];
    const ac = feeds.includes(name);
    const optical = optics.includes(name);
    const seated = line.connected;
    cord.textContent = ac ? seated ? 'Unplug AC' : 'Connect AC' : seated ? 'Unplug patch' : 'Plug patch';
    cord.disabled = !line.installed;
    optic.hidden = clean.hidden = !optical;
    check.hidden = ac;
    optic.disabled = clean.disabled = seated;
    optic.textContent = line.installed ? 'Remove SFP+' : 'Insert SFP+';
    if (ac) {
      const id = feeds.indexOf(name) + 1;
      const missing = h.missing.psu.includes(id);
      detail.textContent = `AC ${name} · PSU ${id} ${missing ? 'removed' : seated ? 'live' : 'unplugged'}`;
      note.textContent = h.powered && seated && !missing && L.ac(h) === 1 ? 'Last live feed — unplugging cuts host power.' : `${L.ac(h)} of 2 supplies live.`;
      return;
    }
    const role = optical ? 'SFP+ / duplex LC' : name === 'bmc' ? 'Management / RJ45' : 'RJ45';
    detail.textContent = `${name} · ${role} · ${status(name, h)}`;
    const notes = [seated ? 'Patch seated.' : 'Patch disconnected.'];
    if (inspected === name) {
      if (optical) {
        notes.push(line.dirt ? 'Contaminated LC.' : 'Clean LC.');
        const signal = rx(name, h);
        notes.push(!line.installed ? 'Empty SFP+ cage.' : signal === -40 ? 'RX dark.' : `RX ${signal.toFixed(2)} dBm.`);
      }
      notes.push(up(name, h) ? 'Carrier present.' : 'No carrier.');
    }
    if (optical) {
      if (line.dirt) notes.push(seated ? 'Inspect, then unplug the patch to clean the LC.' : 'Inspect and clean the LC before reconnecting.');
      else if (!line.installed) notes.push('Insert the SFP+ before plugging in the patch.');
      else if (line.verify) notes.push(seated ? 'Inspect with the host powered to verify RX.' : 'Reconnect and inspect to verify RX.');
      else notes.push(seated ? 'Unplug before removing the SFP+.' : 'Repeated handling can contaminate the LC end face.');
    }
    const text = notes.join(' ');
    if (note.textContent !== text) note.textContent = text;
  }

  function select(name) {
    selected = name;
    inspected = '';
    render();
  }

  L.rear = port => {
    if (!L.host()) return;
    if (!dialog.open) dialog.showModal();
    select([...feeds, ...ports].includes(port) ? port : selected);
    chassis.querySelector('[aria-pressed="true"]').focus();
  };
})(window.lab);
