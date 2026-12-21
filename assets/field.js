(() => {
  window.loadFirstBoard = async (image, signal) => {
    const index = await fetch('history/index.json', { signal });
    if (!index.ok) throw new Error('Missing history');
    const [first] = await index.json();
    if (!/^[\w-]+\.svg$/.test(first.file) || !/^[a-f0-9]+$/.test(first.sha) ||
        !/^-?\d+ -?\d+ [1-9]\d* [1-9]\d*$/.test(first.viewBox)) throw new Error('Invalid revision');
    const res = await fetch('history/' + first.file, { signal });
    if (!res.ok) throw new Error('Missing board');
    const markup = await res.text();
    if (!markup.includes('<rect')) throw new Error('Invalid board');
    signal.throwIfAborted();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + first.viewBox + '">' +
      '<style>.callout,.fault,.fault-sys,.led-id{display:none}.lp{fill-opacity:.07}</style>' + markup + '</svg>';
    image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await image.decode();
    return first.sha;
  };
  const L = window.lab;
  const badges = {};
  function branch(name, goals) {
    for (const [id, [title, hint, rarity, art]] of Object.entries(goals)) {
      badges[id] = { name, title, hint, rarity, art: art || id };
    }
  }
  branch('Operations', {
    cycle: ['Have you tried turning it off and on again?', 'Restart a running host.', 'Common'],
    swap: ['Hot Swap', 'Remove and return a fan, drive or power supply while online.', 'Common'],
    uptime: ['Five Nines', 'Restore redundant power without taking the host offline.', 'Rare'],
    maintenance: ['Change Approved', 'Repair a fault without an outage.', 'Rare', 'swap'],
    readonly: ['Read Only Friday', 'Repair a fault without restarting or changing configuration.', 'Epic', 'logs'],
    recovery: ['Out of Band', 'Recover a crashed host using only BMC power controls.', 'Epic', 'cycle']
  });
  branch('Diagnostics', {
    logs: ['Read the Logs', 'Read the system event log (SEL).', 'Common'],
    rma: ['No Fault Found', 'Match the bay 5 RMA serial in the SEL with a SMART reading.', 'Rare', 'logs'],
    verify: ['Trust, But Verify', 'Compare matching inventories from BIOS, OS and BMC.', 'Epic', 'check'],
    minimal: ['Bare Minimum', 'Pass POST with the minimum supported hardware.', 'Epic', 'jumper'],
    cool: ['Cool Under Pressure', 'Recover from throttling without dropping the workload.', 'Epic', 'heat']
  });
  branch('Infrastructure', {
    dns: ['It Was DNS', 'Resolve bmc.cd93.test in the simulated network.', 'Common'],
    cable: ['Have You Checked the Cable?', 'Inspect a disconnected link.', 'Common', 'dns'],
    failover: ['Plan B', 'Keep the bond online through a live failover.', 'Rare', 'swap'],
    optic: ['Clear Signal', 'Restore optical receive power.', 'Rare', 'dns'],
    rebuild: ['Still Serving', 'Complete a RAID rebuild online.', 'Epic', 'disk']
  });
  const engineering = Object.keys(badges);
  branch('Field lessons', {
    reseat: ['Percussive Maintenance', 'Reseat the same healthy fan or power supply three times.', 'Rare', 'swap'],
    hot: ['Hot Potato', 'Drive the host into thermal throttling.', 'Common', 'heat'],
    wrong: ['Wrong Disk', 'Pull a second healthy RAID member during degradation or rebuild.', 'Rare', 'disk'],
    yesterday: ['It Worked Yesterday', 'Change BIOS boot settings and fail POST because of the configuration.', 'Rare', 'jumper']
  });
  branch('Exploration', {
    jumper: ['Warranty Void', 'Power down and move the J29 jumper to backup.', 'Rare'],
    archive: ['Archaeologist', 'Boot the first board revision from backup BIOS.', 'Epic']
  });
  branch('Secrets', {
    hidden: ['Dot Collector', 'Read the hidden file.', 'Rare', 'logs'],
    backup: ['Second Copy', 'Read the backup file.', 'Rare', 'archive'],
    note: ['Shift Handover', 'Read the handover note.', 'Rare', 'logs'],
    sample: ['Not for Resale', 'Discover the engineering sample.', 'Epic', 'jumper'],
    rarepost: ['Blink and You’ll Miss It', 'Witness a rare POST message.', 'Legendary', 'cycle']
  });
  branch('Mastery', {
    senior: ['Senior Engineer', 'Complete Operations, Diagnostics and Infrastructure.', 'Legendary', 'medal']
  });
  const scores = document.getElementById('scores');
  const dialog = document.getElementById('awards');
  const toast = document.getElementById('earned');
  const ids = Object.keys(badges);
  const key = id => 'cd93.badge.' + id;
  const earned = new Set();
  const list = dialog.querySelector('ol');
  list.tabIndex = 0;
  list.setAttribute('aria-label', 'Achievements');
  const filter = document.createElement('select');
  filter.setAttribute('aria-label', 'Achievement branch');
  const branches = new Set(ids.map(id => badges[id].name));
  for (const name of ['All branches', ...branches]) filter.add(new Option(name, name));
  dialog.insertBefore(filter, list);
  filter.onchange = () => {
    list.scrollTop = 0;
    update();
  };
  const icons = {
    secret: ['M3 2h2V1h6v1h2v5h-2v2H9v2H7V7h2V5h1V4H6v2H3zM7 13h2v2H7z', '#bbb'],
    heat: ['M6 1h4v8h2v5h-2v1H6v-1H4V9h2zM7 2v5h2V2zM12 2h3v1h-3zM12 5h2v1h-2z', '#ff865d'],
    disk: ['M2 1h12v14H2zM4 3v7h8V3zM6 5h4v3H6zM9 12v1h3v-1z', '#89bfff'],
    check: ['M1 7h3v2h2V7h2V5h2V3h2V1h3v4h-2v2h-2v2H9v2H7v2H5v-2H3V9H1z', '#94ed62'],
    medal: ['M2 1h4v2h4V1h4v2h-2v2h-2v1h2v2h1v5h-2v2H5v-2H3V8h1V6h2V5H4V3H2zM7 8v2H5v1h2v2h2v-2h2v-1H9V8z', '#ffdf51'],
    cycle: ['M7 1h2v8H7zM4 3h2v2H4v2H3v4h2v2h6v-2h2V7h-1V5h-2V3h2v1h2v2h1v6h-2v2h-2v1H5v-1H3v-2H1V6h1V4h2z', '#94ed62'],
    swap: ['M2 3h9V1h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1V6H2zM14 10H5V8H4v1H3v1H2v1H1v1h1v1h1v1h1v1h1v-2h9z', '#62edef'],
    logs: ['M3 1h8v1h1v1h1v1h1v11H3zM5 5v1h5V5zM5 8v1h7V8zM5 11v1h5v-1z', '#fff1be'],
    uptime: ['M8 1h4v2h-1v2h-1v1h4v2h-1v1h-1v1h-1v1h-1v1H9v1H8v1H7v1H5v-2h1v-3H2V8h1V7h1V6h1V5h1V4h1V2h1z', '#ffdb42'],
    archive: ['M1 2h12v1h1v1h1v11H1zM4 3v4h8V3h-2v3H8V3zM4 10v4h8v-4z', '#a8afff'],
    jumper: ['M2 3h9v8H2zM4 5v3h2V5zM7 5v3h2V5zM3 11h2v3H3zM8 11h2v3H8zM13 7h2v7h-2z', '#ff985c'],
    dns: ['M6 1h4v4H9v2h5v4h1v4h-4v-4h1V9H4v2h1v4H1v-4h1V7h5V5H6z', '#6ccaff']
  };
  function icon(id) {
    const [shape, color] = icons[badges[id]?.art || 'secret'];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', shape);
    path.setAttribute('fill', color);
    path.setAttribute('fill-rule', 'evenodd');
    svg.append(path);
    return svg;
  }
  const pending = [];
  const duration = 8000;
  toast.style.setProperty('--badge-duration', duration + 'ms');
  async function jingle(badge) {
    if (document.hidden) return;
    const ac = window.rigAudioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state !== 'running') await ac.resume();
    if (pending[0] !== badge || document.hidden) return;
    const notes = badge.complete
      ? [523, 659, 784, 1047, 988, 784, 1175, 1319, 1568]
      : [523, 659, 784, 1047];
    const start = ac.currentTime + (badge.id === 'cycle' && wide.matches ? .5 : .08);
    notes.forEach((hz, i) => {
      const at = start + i * .105;
      const end = at + (i === notes.length - 1 ? .32 : .095);
      const osc = ac.createOscillator();
      const env = ac.createGain();
      osc.type = 'square';
      osc.frequency.value = hz;
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(.026, at + .004);
      env.gain.linearRampToValueAtTime(.018, at + .035);
      env.gain.exponentialRampToValueAtTime(.0001, end);
      osc.connect(env).connect(ac.destination);
      osc.start(at);
      osc.stop(end);
    });
  }
  function announce() {
    jingle(pending[0]).catch(() => {});
    requestAnimationFrame(showBadge);
  }
  function showBadge() {
    const { id } = pending[0];
    const label = document.createElement('strong');
    label.textContent = 'Achievement unlocked!';
    const card = document.createElement('div');
    card.append(icon(id), label, badges[id].title);
    toast.replaceChildren(card);
    toast.showPopover?.();
    setTimeout(() => {
      toast.hidePopover?.();
      toast.replaceChildren();
      pending.shift();
      if (pending.length) announce();
    }, duration);
  }
  function update() {
    const count = earned.size + '/' + ids.length;
    scores.textContent = 'Achievements ' + count;
    dialog.querySelector('h2 span').textContent = count;
    dialog.querySelector('header div').replaceChildren(...ids.map((_, i) => {
      const segment = document.createElement('span');
      segment.classList.toggle('filled', i < earned.size);
      return segment;
    }));
    const progress = group => group.filter(id => earned.has(id)).length + '/' + group.length;
    for (const option of filter.options) {
      const group = option.index ? ids.filter(id => badges[id].name === option.value) : ids;
      option.text = option.value + ' · ' + progress(group);
    }
    list.replaceChildren(...ids.map(id => {
      const { name, title, hint, rarity } = badges[id];
      const unlocked = earned.has(id);
      const secret = name === 'Secrets' && !unlocked;
      const row = document.createElement('li');
      if (!secret) row.dataset.badge = id;
      row.hidden = filter.selectedIndex > 0 && name !== filter.value;
      row.classList.toggle('unlocked', unlocked);
      const meta = document.createElement('small');
      meta.textContent = name + ' · ' + (unlocked ? 'Earned' : 'Locked');
      if (!secret) {
        const rank = document.createElement('span');
        rank.className = rarity;
        rank.textContent = rarity;
        meta.append(' · ', rank);
      }
      const heading = document.createElement('strong');
      heading.textContent = secret ? 'Secret achievement' : title;
      row.append(icon(secret ? null : id), meta, heading);
      if (!secret) row.append(hint);
      if (id === 'senior') row.append(' ' + progress(engineering));
      const report = unlocked && L.caseReport(id);
      if (report) row.append(report);
      return row;
    }));
  }
  L.on('case-change', ({ id }) => {
    const report = list.querySelector(`[data-case="${id}"]`);
    if (report) report.replaceWith(L.caseReport(report.parentElement.dataset.badge));
  });
  function read() {
    try {
      for (const id of ids) if (localStorage.getItem(key(id))) earned.add(id);
    } catch {
      dialog.querySelector('p').textContent = 'Session only · storage unavailable';
    }
    update();
  }
  function award(id) {
    if (!ids.includes(id) || earned.has(id)) return;
    earned.add(id);
    try { localStorage.setItem(key(id), '1'); } catch {
      dialog.querySelector('p').textContent = 'Session only · storage unavailable';
    }
    update();
    pending.push({ id, complete: id === 'senior' || earned.size === ids.length });
    if (pending.length === 1) announce();
    if (engineering.includes(id) && engineering.every(goal => earned.has(goal))) award('senior');
  }
  window.unlockBadge = id => {
    if (['cycle', 'swap', 'logs', 'uptime', 'archive', 'jumper', 'dns'].includes(id)) award(id);
  };
  const outcomes = {
    'bmc-recovery': 'recovery', maintenance: 'maintenance', readonly: 'readonly', reseat: 'reseat',
    'wrong-disk': 'wrong', failover: 'failover', 'optic-fixed': 'optic', 'rare-post': 'rarepost'
  };
  for (const [event, id] of Object.entries(outcomes)) L.on(event, () => award(id));
  L.on('link-check', e => { if (e.disconnected) award('cable'); });
  L.on('rebuilt', e => { if (e.online) award('rebuild'); });
  L.on('discovery', e => {
    if (['hidden', 'backup', 'note', 'sample'].includes(e.kind)) award(e.kind);
  });
  let selSerial, smartSerial;
  function matchSerial() {
    if (selSerial && selSerial === smartSerial) award('rma');
  }
  L.on('sel', e => { selSerial = e.serial; matchSerial(); });
  L.on('smart', e => {
    if (e.id !== 5) return;
    smartSerial = e.serial;
    matchSerial();
  });
  L.on('replace', e => { if (e.kind === 'disk' && e.id === 5) smartSerial = null; });
  const sources = new Set();
  let signature;
  L.on('inventory', e => {
    if (!['bios', 'os', 'bmc'].includes(e.source) || !e.signature) return;
    if (signature !== e.signature) sources.clear();
    signature = e.signature;
    sources.add(e.source);
    if (sources.size === 3) award('verify');
  });
  let changedBoot = false;
  L.on('bios', e => {
    if (e.keys.some(k => ['mode', 'pxe', 'netStack', 'order', 'bootOrder'].includes(k))) changedBoot = true;
  });
  L.on('post', e => {
    if (e.ok && e.minimal) award('minimal');
    if (changedBoot && !e.ok && e.reason === 'config') award('yesterday');
    changedBoot = false;
  });
  let cooling = false;
  L.on('thermal', e => {
    if (e.state === 'throttled') award('hot');
    if (cooling && e.loaded && e.state === 'normal') award('cool');
    cooling = e.state === 'throttled' && e.loaded;
  });
  L.on('tick', e => { if (!e.host.running || !e.host.load) cooling = false; });
  L.on('load', e => { if (!e.on) cooling = false; });
  L.on('power', () => { cooling = false; });
  read();
  scores.hidden = false;
  scores.onclick = () => {
    filter.selectedIndex = 0;
    read();
    dialog.showModal();
    list.scrollTop = 0;
    dialog.classList.add('shown');
  };
  function dismiss(e) {
    e.preventDefault();
    if (!dialog.classList.contains('shown')) return;
    dialog.classList.remove('shown');
    const transitions = dialog.getAnimations();
    if (!transitions.length) return dialog.close();
    Promise.allSettled(transitions.map(a => a.finished)).then(() => dialog.close());
  }
  dialog.oncancel = dismiss;
  dialog.querySelector('button').onclick = dismiss;
  window.addEventListener('keydown', e => {
    if (dialog.open) e.stopPropagation();
  }, true);

  const src = document.currentScript.dataset.pocket;
  const wide = matchMedia('(min-width: 821px)');
  function start() {
    if (wide.matches) return;
    wide.removeEventListener('change', start);
    const script = document.createElement('script');
    script.src = src;
    document.head.append(script);
  }
  wide.addEventListener('change', start);
  start();
})();
