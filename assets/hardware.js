(() => {
  'use strict';
  const L = window.lab;
  const { cpu, dimm, fan } = L.hw;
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
  let degrees = 42, limited = false, previous;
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
  });
})();
