(() => {
  'use strict';
  const L = window.lab;
  const { cpu, dimm, fan, psu } = L.hw;
  const ids = n => Array.from({ length: n }, (_, i) => i);
  const sockets = ids(cpu.n);
  const slots = sockets.map(() => []);
  for (const bank of dimm.banks) {
    for (const i of ids(bank.n)) {
      const owner = bank.cpu === 'split' ? Number(i >= bank.n / 2) : bank.cpu;
      slots[owner].push(bank.code + i);
    }
  }
  const out = (h, kind, id) => h.missing[kind].includes(id);
  const installed = (h, n) => slots[n].filter(id => !out(h, 'dimm', id));

  function topology(h) {
    const counts = sockets.map(n => installed(h, n).length);
    const present = sockets.filter(n => !out(h, 'cpu', n));
    const problems = [];
    if (!present.includes(0)) problems.push('CPU0 is required.');
    for (const n of sockets) {
      if (present.includes(n)) {
        if (!counts[n]) problems.push(`Fit local memory for CPU${n}.`);
      } else if (counts[n]) problems.push(`Remove orphan DIMMs or fit CPU${n}.`);
    }
    const ok = !problems.length;
    const minimal = ok && present.length === 1 && counts[0] === 1;
    const slow = ok && present.some(n => counts[n] < slots[n].length);
    return { counts, problems, result: { ok, minimal, slow } };
  }

  const limit = 90, release = 84, trip = 103;
  let degrees = 42, limited = false, previous, meters;
  const bare = h => sockets.some(n => !out(h, 'cpu', n) && out(h, 'sink', n));
  const airflow = h => (1 - h.missing.fan.length / fan.n) * (h.lid ? 0.68 : 1);
  L.machine = {
    temp: () => degrees,
    throttled: () => limited,
    training: h => topology(h).result
  };

  function observe(h, removal = false) {
    if (!h) return;
    const lost = h.powered && previous && ['cpu', 'dimm'].some(kind =>
      h.missing[kind].some(id => !previous[kind].includes(id)));
    previous = h.powered ? { cpu: [...h.missing.cpu], dimm: [...h.missing.dimm] } : null;
    if ((removal || lost) && !L.hung()) L.crash('mce');
  }

  L.on('ready', () => {
    previous = null;
    const h = L.host();
    if (!h?.powered) limited = false;
    observe(h);
  });
  L.on('part', e => observe(L.host(), e.powered && e.out && ['cpu', 'dimm'].includes(e.kind)));
  L.on('power', e => {
    previous = null;
    limited = false;
    if (e.on) observe(L.host());
  });

  function thermal(h, dt) {
    const loaded = h.running && h.load > 0;
    const demand = h.running ? Math.max(h.load, h.heat) : 0;
    const loss = 1 - airflow(h);
    const exposed = bare(h);
    const target = !h.powered ? 24 : exposed ? 142 + 20 * demand :
      42 + 37 * demand + loss * (21 + 34 * demand + 48 * loss) - (limited ? 5 * demand : 0);
    const tau = !h.powered ? 18 : target < degrees ? 8 : exposed ? 3 : 6;
    degrees += (target - degrees) * -Math.expm1(-dt / tau);
    if (!h.powered) return;
    let state;
    if (degrees >= trip) state = 'trip';
    else if (!limited && degrees >= limit) state = 'throttled';
    else if (limited && degrees <= release) state = 'normal';
    else return;
    limited = state === 'throttled';
    const label = { throttled: 'CPU throttled', normal: 'CPU clock restored', trip: 'Thermal shutdown' };
    L.emit('thermal', { state, loaded, message: `${label[state]} · ${Math.round(degrees)} °C`,
      level: state === 'trip' ? 'err' : limited ? 'warn' : undefined });
    if (state === 'trip') L.power(false, 'thermal');
  }

  L.on('tick', ({ host, dt }) => {
    observe(host);
    thermal(host, dt);
    if (L.active() === 'host' && meters?.isConnected) updateMeters(host);
  });

  function updateMeters(h) {
    const pct = x => Math.round(x * 100) + '%';
    const text = `${degrees.toFixed(1)} °C${limited ? ' · throttled' : ''} · ${pct(h.load)} load · ${Math.round(h.watts)} W\n` +
      `${pct(h.powered ? airflow(h) : 0)} airflow · ${Math.round(h.rpm)} rpm · ${L.ac(h)}/${psu.n} AC`;
    if (meters.textContent !== text) meters.textContent = text;
    meters.classList.toggle('lab-warn', limited || bare(h) || airflow(h) < 0.7);
  }

  function action(row, label, fn, disabled = false) {
    const button = L.button(label, () => { fn(); L.refresh(); });
    button.disabled = disabled;
    row.append(button);
    return button;
  }

  function section(root, title) {
    const card = L.el('section', '', 'lab-card');
    card.append(L.el('h4', title));
    root.append(card);
    return card;
  }

  function line(parent, style = 'lab-row') {
    const row = L.el('div', '', style);
    parent.append(row);
    return row;
  }

  function controls(root, h) {
    const hung = L.hung(), bmc = L.bmc();
    const card = section(root, `${h.powered ? hung ? 'Halted' : 'Powered on' : 'Powered off'} · BMC ${bmc ? 'online' : 'offline'}`);
    meters = L.el('p', '', 'host-meters');
    updateMeters(h);
    card.append(meters);
    if (hung) card.append(L.el('p', 'Check hardware and boot settings, then cycle power.', 'lab-warn'));
    const row = line(card);
    action(row, h.powered ? 'Power off' : 'Power on', () => L.power(!h.powered, 'button'), hung || !L.ac(h));
    action(row, h.load ? 'Stop load' : 'Start load', () => L.load(!h.load), !h.running || hung);
    action(row, 'Force off', () => L.power(false, 'forced'), !h.powered);
    action(row, 'BMC power cycle', () => {
      if (!L.bmc()) return;
      L.power(false, 'bmc');
      if (L.bmc() && !L.host().powered) L.power(true, 'bmc');
    }, !bmc || !h.powered);
    card.append(L.el('small', `Throttle at ${limit} °C · resume at ${release} °C · trip at ${trip} °C`));
  }

  function toggle(row, h, kind, id, label, disabled = false) {
    const missing = out(h, kind, id);
    const b = action(row, label, () => L.part(kind, id), disabled);
    b.setAttribute('aria-pressed', String(!missing));
    const prefix = kind === 'dimm' ? 'DIMM ' : kind === 'fan' ? 'fan ' : '';
    b.setAttribute('aria-label', `${missing ? 'Fit' : 'Remove'} ${prefix}${label}`);
  }

  function cooling(root, h) {
    const card = section(root, 'Airflow & power');
    const row = line(card);
    action(row, h.lid ? 'Close lid' : 'Open lid', () => L.part('lid', 0));
    for (const n of ids(psu.n)) toggle(row, h, 'psu', n + 1, `PSU ${n + 1}`);
    for (const { slot } of L.hw.riser) toggle(row, h, 'riser', slot, 'Riser ' + slot, !h.lid || h.powered);
    card.append(L.el('p', 'Fan modules · amber = removed'));
    const fans = line(card, 'host-grid');
    for (const n of ids(fan.n)) toggle(fans, h, 'fan', n, String(n), !h.lid);
    card.append(L.el('small', h.lid ? 'Open lid reduces duct pressure. Close after service.' : 'Open the lid to service internal parts.'));
  }

  function fit(kind, id, wanted) {
    const h = L.host();
    if (!h.powered && h.lid && out(h, kind, id) === wanted) L.part(kind, id);
  }

  function populate(minimum) {
    for (const n of sockets) {
      const wanted = !minimum || n === 0;
      if (!wanted) fit('sink', n, false);
      fit('cpu', n, wanted);
      if (wanted) fit('sink', n, true);
      for (const id of slots[n]) fit('dimm', id, !minimum || id === slots[0][0]);
    }
  }

  function memory(root, h) {
    const { counts, problems, result } = topology(h);
    const status = !result.ok ? 'POST blocked' : result.minimal ? 'Minimum build' : result.slow ? 'Extended training' : 'Ready';
    const card = section(root, `CPU & memory · ${status}`);
    if (problems.length) card.append(L.el('p', problems.join(' '), 'lab-warn'));
    if (bare(h)) card.append(L.el('p', 'Exposed CPU: fit the heatsink before powering on.', 'lab-warn'));
    card.append(L.el('p', 'Power off before CPU or DIMM service. Live removal halts execution.', h.powered ? 'lab-warn' : ''));
    const row = line(card);
    action(row, 'Fit minimum', () => populate(true), h.powered || !h.lid || (result.minimal && !bare(h)));
    action(row, 'Fit full set', () => populate(false), h.powered || !h.lid);
    card.append(L.el('small', `Cold build: CPU0 + ${slots[0][0]}. Close the lid, then power on.`));
    for (const n of sockets) {
      const absent = out(h, 'cpu', n);
      const controls = line(card);
      toggle(controls, h, 'sink', n, `Sink ${n}`, !h.lid || absent);
      toggle(controls, h, 'cpu', n, `CPU${n}`, !h.lid || !out(h, 'sink', n));
      controls.append(L.el('small', `${counts[n]}/${slots[n].length} · ${counts[n] * dimm.size_gb} GB`));
      const grid = line(card, 'host-grid');
      for (const id of slots[n]) toggle(grid, h, 'dimm', id, id, !h.lid);
    }
  }

  const snapshots = new Map();
  function firmware(root, h) {
    const card = section(root, 'Boot & inventory');
    card.append(L.el('p', `${h.nv.mode} · PXE ${h.nv.pxe} · local volume ${L.raid.bootable() ? 'bootable' : 'unavailable'}`));
    const settings = line(card);
    for (const [mode, pxe] of [['Legacy', 'Disabled'], ['UEFI', 'Enabled']]) {
      action(settings, `${mode} · PXE ${pxe === 'Enabled' ? 'on' : 'off'}`, () => L.bios({ mode, pxe }),
        h.nv.mode === mode && h.nv.pxe === pxe);
    }
    card.append(L.el('small', 'Applies at next POST. Legacy with PXE off has no boot path.'));
    card.append(L.el('p', 'Compare inventory snapshots'));
    const row = line(card);
    for (const source of ['bios', 'os', 'bmc']) {
      action(row, `Read ${source.toUpperCase()}`, () => {
        const text = L.inspect(source);
        if (text) snapshots.set(source, text);
      }, source === 'bmc' ? !L.bmc() : source === 'os' ? !h.running || L.hung() : !h.powered);
    }
    for (const [source, text] of snapshots) {
      card.append(L.el('h4', source.toUpperCase()), L.el('pre', text));
    }
  }

  L.panel('host', 'Host', root => {
    const h = L.host();
    if (!h) return;
    controls(root, h);
    cooling(root, h);
    memory(root, h);
    firmware(root, h);
  });
})();
