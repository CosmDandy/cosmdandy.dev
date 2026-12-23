(() => {
  const L = window.lab;
  const hw = L.hw;
  const desktop = matchMedia('(min-width: 821px)');
  const active = () => !desktop.matches && L.host()?.mobile;
  const root = document.getElementById('pocket');
  const get = id => root.querySelector('#' + id);
  const machine = get('machine');
  const svg = machine.querySelector('svg');
  const drives = hw.bay.filter(b => !b.filler);
  const rma = drives.find(d => d.bay === 5);
  let rear = false, panel = '', part = '', online = true, backup = false, uid = false;
  let loaded = false, heat = 0, lid = false, post = '', failed = false, restore = false;
  const ids = n => Array.from({ length: n }, (_, i) => i);
  const slots = {
    fan: ids(hw.fan.n), psu: [1, 2], disk: drives.map(d => d.bay), cpu: ids(hw.cpu.n),
    sink: ids(hw.cpu.n), riser: hw.riser.map(r => r.slot), lid: [0],
    dimm: hw.dimm.banks.flatMap(b => ids(b.n).map(i => b.code + i))
  };
  const missing = { fan: [], psu: [], disk: [], cpu: [], sink: [], riser: [], dimm: [] };
  const ports = ['bmc', 'eth0', 'eth1', 'sfp0', 'sfp1'];
  const swaps = new Set();
  const award = window.unlockBadge;
  const defaults = { mode: 'UEFI', pxe: 'Enabled', netStack: 'Enabled', above4g: 'Enabled', acRestore: 'Last State' };
  const choices = { mode: ['UEFI', 'Legacy'], acRestore: ['Last State', 'Always On', 'Always Off'] };
  const valid = (key, value) => (choices[key] || ['Disabled', 'Enabled']).includes(value);
  const nv = { ...defaults };
  function settings() {
    try {
      const value = JSON.parse(localStorage.getItem('rig-nv'));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {}
    return {};
  }
  function bios(patch) {
    const saved = settings();
    if (!active() || saved.adminPw || !patch) return false;
    const keys = Object.keys(defaults).filter(k => valid(k, patch[k]) && patch[k] !== nv[k]);
    if (!keys.length) return false;
    for (const key of keys) saved[key] = nv[key] = patch[key];
    try { localStorage.setItem('rig-nv', JSON.stringify(saved)); } catch {}
    L.emit('bios', { keys, message: 'BIOS updated: ' + keys.join(', ') });
    render();
    return true;
  }
  function host() {
    const running = online && !failed && !L.hung();
    const load = Number(running && loaded);
    const rpm = L.discoveries.sample() || missing.fan.length || heat > .75 ? hw.fan.rpm_max : hw.fan.rpm_nom;
    return {
      powered: online, running, mobile: true, lid, load, heat, nv: { ...nv },
      missing: Object.fromEntries(Object.entries(missing).map(([k, v]) => [k, [...v]])),
      watts: online ? 186 + 26 * missing.fan.length + load * (L.machine.throttled() ? .6 : 1) * (hw.cpu.n - missing.cpu.length) * hw.cpu.tdp : standby,
      rpm: online && missing.fan.length < hw.fan.n ? rpm : 0
    };
  }
  let standby = 9, redundantSwap = null;
  function toggle(kind, id) {
    if (!active() || !Object.hasOwn(slots, kind) || !slots[kind].includes(id)) return false;
    if (kind === 'sink' && missing.cpu.includes(id)) return false;
    if (kind === 'cpu' && !missing.sink.includes(id)) return false;
    const out = kind === 'lid' ? !lid : !missing[kind].includes(id);
    if (kind === 'lid') {
      lid = out;
      panel = lid ? 'inspect' : '';
      part = lid ? 'CPU' : '';
    } else if (out) missing[kind].push(id);
    else missing[kind].splice(missing[kind].indexOf(id), 1);
    const label = kind === 'lid' ? 'Cover' : `${kind.toUpperCase()} ${kind === 'fan' ? id + 1 : id}`;
    const key = kind + id;
    if (out && host().running && ['fan', 'disk', 'psu'].includes(kind)) {
      swaps.add(key);
      if (kind === 'psu' && L.net.feed(id) && L.ac(host()) === 1) redundantSwap = id;
    }
    L.emit('part', { kind, id, out, powered: online, message: label + (out ? ' removed' : ' installed') });
    if (kind === 'lid') {
      render();
      readings();
      return true;
    }
    sync();
    if (!out && swaps.delete(key) && host().running) {
      award('swap');
      if (kind === 'psu' && id === redundantSwap && L.ac(host()) === hw.psu.n) award('uptime');
    }
    if (!out && kind === 'psu') redundantSwap = null;
    return true;
  }
  function draw() {
    root.classList.toggle('rear', rear);
    root.classList.toggle('online', online);
    rearControls.hidden = !rear;
    get('pocket-power').hidden = rear;
    get('pocket-tag').hidden = rear;
    get('pocket-power').setAttribute('aria-label', online ? 'Power off' : 'Power on');
    get('turn').setAttribute('aria-label', rear ? 'Show front panel' : 'Show rear panel');
    window.drawChassis({ svg, hw, online, missing, rear, uid, ports, host, L });
    readings();
  }
  function readings() {
    const h = host();
    const degraded = missing.fan.length || L.ac(h) < 2 || L.raid.state() !== 'clean' || !L.net.active();
    const state = !h.running ? failed ? 'POST failed' : 'Hung' : L.machine.throttled() ? 'Throttled' : degraded ? 'Degraded' : loaded ? 'Loaded' : 'Online';
    const text = online ? `${state} · ${Math.round(L.machine.temp(h))} °C · ${h.watts} W` :
      `${standby ? 'Standby' : 'No AC'} · BMC ${L.bmc() ? 'online' : 'offline'} · ${standby} W`;
    const target = get('readings');
    const status = text + (post ? ' · ' + post : '');
    if (target.textContent !== status) target.textContent = status;
    target.dataset.state = !online ? 'off' : state === 'Online' || state === 'Loaded' ? 'ok' : 'warning';
  }
  const inspect = ['CPU', 'Memory', 'NVMe', 'Fans', 'Power', 'Risers', 'J29'];
  const bmc = ['Host', 'SEL', 'Network'];
  function button(parent, title, action, selected) {
    const btn = document.createElement('button');
    btn.textContent = title;
    if (selected !== undefined) btn.setAttribute('aria-pressed', selected);
    btn.onclick = () => { if (active()) action(); };
    parent.append(btn);
    return btn;
  }
  const actions = root.querySelector('.pocket-actions');
  root.querySelector('.service-heading samp').textContent = hw.board.model;
  const rearControls = button(root, 'Rear I/O', () => L.rear('A'));
  rearControls.id = 'pocket-rear';
  actions.before(rearControls);
  const component = get('component');
  for (const name of inspect) component.add(new Option(name, name));
  component.onchange = () => select('inspect', component.value);
  let slot = slots.dimm[0];
  for (const [name, title] of [['bios', 'BIOS'], ['terminal', 'Terminal']]) {
    button(actions, title, () => select(panel === name ? '' : name)).id = 'pocket-' + name;
  }
  function setup(info, line) {
    line(`${hw.fw.bios_vendor} · ${hw.fw.bios}`);
    if (!online) return line('Power on to enter BIOS Setup.');
    const locked = !!settings().adminPw;
    if (locked) line('Administrator lock · use desktop Setup to edit.');
    function setting(title, value, options) {
      const label = document.createElement('label');
      const control = document.createElement('select');
      label.textContent = title;
      control.setAttribute('aria-label', title);
      for (const choice of options) control.add(new Option(choice, choice));
      control.value = value;
      control.disabled = locked;
      label.append(control);
      info.append(label);
      return control;
    }
    const mode = setting('Boot mode', nv.mode, choices.mode);
    const pxe = setting('PXE', nv.pxe, ['Enabled', 'Disabled']);
    button(info, 'Inventory', () => line(L.inspect('bios')));
    button(info, 'Save', () => {
      if (settings().adminPw) return render();
      const changed = L.bios({ mode: mode.value, pxe: pxe.value });
      line(changed ? 'Saved · power cycle to boot with these settings.' : 'No changes.');
    }).disabled = locked;
  }
  let stressTimer;
  const terminal = document.createElement('form');
  terminal.id = 'pocket-shell';
  terminal.autocomplete = 'off';
  terminal.innerHTML = '<pre role="status"></pre><input id="pocket-command" aria-label="Terminal command" placeholder="$ help" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="160"><button>Run</button>';
  get('pocket-tools').append(terminal);
  const command = get('pocket-command');
  const output = terminal.querySelector('pre');
  const help = ['ls -a · cat FILE · fru · journalctl', 'cat /proc/mdstat', 'mdadm --detail /dev/md0', 'nvme smart-log /dev/nvme5n1', 'stress-ng --cpu 0 --timeout 20s', 'ethtool -m sfp0 · dig bmc.cd93.test'].join('\n');
  function execute(input) {
    const [cmd, ...args] = input.trim().split(/\s+/);
    const arg = args.join(' ');
    if (!L.raid.bootable() && (cmd === 'ls' || (cmd === 'cat' && arg !== '/proc/mdstat'))) return 'Home volume unavailable · check /proc/mdstat.';
    if (cmd === 'ls' && ['', '-a', '-la'].includes(arg)) {
      return Object.keys(L.discoveries.files()).filter(name => arg || !name.startsWith('.')).join('  ');
    }
    if (cmd === 'cat') {
      if (arg === '/proc/mdstat') return L.raid.mdstat().join('\n');
      const file = arg.replace(/^(?:~|\.|\/home\/cosmdandy)\//, '');
      return L.discoveries.read(file).join('\n') || 'No such service file.';
    }
    if (cmd === 'mdadm') return L.raid.mdadm(args).join('\n');
    if (cmd === 'nvme') {
      const match = /^smart-log \/dev\/nvme(\d+)(?:n1)?$/.exec(arg);
      if (!match) return 'Usage: nvme smart-log /dev/nvme5n1';
      const id = Number(match[1]);
      if (!slots.disk.includes(id) || missing.disk.includes(id)) return 'Drive unavailable.';
      const d = L.raid.drive(id);
      L.emit('smart', { id, serial: d.serial });
      return `Bay ${id} · ${d.serial}\nCritical warning: ${d.failed ? 'yes' : 'no'}\nLife remaining: ${d.life}%\nPower-on hours: ${d.power_on_hours}\nUnsafe shutdowns: ${d.unsafe_shutdowns}`;
    }
    if (cmd === 'stress-ng') {
      const seconds = Number(/^--cpu 0 --timeout (\d+)s$/.exec(arg)?.[1]);
      if (!seconds || seconds > 3600) return 'Usage: stress-ng --cpu 0 --timeout 20s (1–3600s)';
      if (loaded) return 'CPU load already running.';
      load(true);
      stressTimer = setTimeout(() => {
        if (active() && loaded) load(false);
      }, seconds * 1000);
      return `CPU load started for ${seconds}s.`;
    }
    if (cmd === 'ethtool') {
      const name = args.at(-1);
      if (!ports.includes(name) || !(args.length === 1 || (args.length === 2 && ['-m', '-S'].includes(args[0])))) return 'Usage: ethtool [-m|-S] sfp0';
      if (args[0] === '-m' && !L.net.module(name)) return 'No optical module.';
      L.net.inspect(name);
      const rx = L.net.module(name) ? `\nRX: ${L.net.rx(name).toFixed(2)} dBm` : '';
      return `${name} · Link detected: ${L.net.up(name) ? 'yes' : 'no'}${rx}\nCRC: ${L.net.crc(name)} · Loss: ${L.net.loss(name)}%`;
    }
    if (cmd === 'fru' && !arg) return L.inspect('os');
    if (cmd === 'dig') {
      if (!/^bmc\.cd93\.test\.?$/i.test(arg)) return 'Usage: dig bmc.cd93.test';
      if (!L.bmc()) return 'Management link unavailable.';
      award('dns');
      return `bmc.cd93.test. IN A ${hw.fw.ip}`;
    }
    if (cmd === 'journalctl') {
      const count = /^-n (\d+)$/.exec(arg)?.[1];
      return L.journal.events().filter(e => e.message).slice(0, Number(count || 20)).reverse().map(e => `${new Date(e.at).toLocaleTimeString()} ${e.message}`).join('\n') || 'No events.';
    }
    return help;
  }
  terminal.onsubmit = e => {
    e.preventDefault();
    if (!active() || panel !== 'terminal' || !host().running) return;
    const input = command.value;
    command.value = '';
    output.textContent = execute(input);
    output.scrollTop = 0;
  };
  function render() {
    root.classList.toggle('opened', lid);
    get('inspect').setAttribute('aria-expanded', panel === 'inspect');
    get('pocket-bmc').setAttribute('aria-expanded', panel === 'bmc');
    get('inspect').textContent = panel === 'inspect' ? 'Close lid' : lid ? 'Board' : 'Open lid';
    get('pocket-bios').setAttribute('aria-expanded', panel === 'bios');
    get('pocket-terminal').setAttribute('aria-expanded', panel === 'terminal');
    get('pocket-tools').hidden = !panel;
    terminal.hidden = panel !== 'terminal';
    if (!panel) return;
    const tabs = get('parts');
    const info = get('part-info');
    const focus = [...tabs.children].indexOf(document.activeElement);
    const action = [...info.children].indexOf(document.activeElement);
    tabs.replaceChildren();
    info.replaceChildren();
    component.hidden = panel !== 'inspect';
    if (!component.hidden) component.value = part;
    tabs.hidden = panel !== 'bmc';
    info.hidden = panel === 'terminal';
    if (panel === 'terminal') {
      command.disabled = terminal.querySelector('button').disabled = !host().running;
      if (command.disabled) output.textContent = 'Terminal unavailable · boot the host first.';
      else if (!output.textContent) output.textContent = help;
      return;
    }
    for (const name of panel === 'bmc' ? bmc : []) {
      button(tabs, name, () => {
        part = name;
        render();
        if (part === 'SEL' && L.bmc()) {
          award('logs');
          L.emit('sel', { serial: rma.serial });
        }
      }, name === part);
    }
    const line = text => {
      const p = document.createElement('p');
      p.textContent = text;
      info.append(p);
    };
    if (panel === 'bmc' && !L.bmc()) {
      line(standby ? 'BMC disconnected · check management link' : 'BMC offline · restore AC');
      line('Turn the chassis to inspect the rear connectors.');
      return;
    }
    if (panel === 'bios') setup(info, line);
    function service(kind, id, label) {
      button(info, (missing[kind].includes(id) ? 'Insert ' : 'Remove ') + label, () => L.part(kind, id));
    }
    if (part === 'CPU') {
      const n = hw.cpu.n - missing.cpu.length;
      line(`${n} × ${hw.cpu.model} · ${hw.cpu.socket} · ${hw.cpu.cores * n} cores`);
      if (missing.sink.length) line('Heatsinks out: ' + missing.sink.join(', '));
      line('Remove the heatsink first. Live CPU or DIMM removal halts the host.');
      for (const id of slots.cpu) {
        if (!missing.cpu.includes(id)) service('sink', id, `heatsink ${id}`);
        if (missing.sink.includes(id)) service('cpu', id, `CPU ${id}`);
      }
    }
    if (part === 'Memory') {
      line(`${hw.dimm.slots - missing.dimm.length} × ${hw.dimm.size_gb} GB ${hw.dimm.kind} · ${hw.dimm.speed} MT/s`);
      if (missing.dimm.length) line('Empty: ' + missing.dimm.join(', '));
      if (online) line('Live DIMM removal halts the host.');
      const bank = document.createElement('select');
      bank.setAttribute('aria-label', 'Memory slot');
      for (const id of slots.dimm) bank.add(new Option('DIMM ' + id + (missing.dimm.includes(id) ? ' · empty' : ''), id));
      bank.value = slot;
      bank.onchange = () => { slot = bank.value; render(); };
      info.append(bank);
      service('dimm', slot, 'DIMM ' + slot);
    }
    if (part === 'Risers') {
      for (const { slot, card } of hw.riser) service('riser', slot, `riser ${slot} · ${card || 'empty'}`);
    }
    if (part === 'NVMe') {
      line(`md0 · ${L.raid.state()} · ${drives.length - missing.disk.length} drives`);
      line('Bay 4 · filler after RMA');
      for (const id of slots.disk) {
        const d = L.raid.drive(id);
        const status = missing.disk.includes(id) ? 'empty' : d.failed ? 'failed' : d.life + '% life';
        service('disk', id, `bay ${id} · ${status}`);
        if (missing.disk.includes(id)) {
          line(`Carrier ${id} · ${d.serial}`);
          button(info, `Fit replacement SSD · bay ${id}`, () => {
            if (!L.raid.replace(id)) line('Keep this drive. The array needs it to recover.');
          });
        }
      }
      line('Read SMART and manage md0 in Terminal.');
    }
    if (part === 'Fans') {
      line(`${hw.fan.n - missing.fan.length} of ${hw.fan.n} fans · ${host().rpm} RPM`);
      for (const id of slots.fan) service('fan', id, `fan ${id + 1}`);
    }
    if (part === 'Power') {
      line(`${L.ac(host())} live × ${hw.psu.watt} W · ${L.ac(host()) === 2 ? 'Redundant' : 'No redundancy'}`);
      line('Hold front power for 2 seconds to force off.');
      for (const id of slots.psu) service('psu', id, `PSU ${id}`);
      if (!rear) button(info, 'Rear I/O', turn);
    }
    if (part === 'J29') {
      line(`J29 · ${backup ? '2–3 BACKUP' : '1–2 PRIMARY'}`);
      if (online) line('Power off to move the jumper.');
      else button(info, backup ? 'Select primary' : 'Select backup', () => {
        backup = !backup;
        if (backup) award('jumper');
        render();
      });
    }
    if (part === 'Host') {
      line(`Local simulator · ${hw.fw.bmc_chip} · ${hw.fw.bmc}`);
      button(info, online ? 'Power off' : 'Power on', () => L.power(!online, 'bmc'));
      if (online) button(info, 'Power cycle', () => {
        if (!L.bmc()) return;
        L.power(false, 'bmc');
        if (!online && L.bmc()) L.power(true, 'bmc');
      });
      button(info, 'Inventory', () => { if (L.bmc()) line(L.inspect('bmc')); });
      button(info, 'Logbook', () => L.management());
      button(info, 'Identify', () => { uid = !uid; rear = false; draw(); render(); }, uid);
    }
    if (part === 'SEL') {
      L.journal.events().filter(e => e.message).slice(0, 6).forEach(e => line(e.message));
      line(`Bay 5 installed · ${rma.serial} · RMA closed`);
      line('Bay 4 retired');
      button(info, 'Logbook', () => L.management());
    }
    if (part === 'Network') {
      line(ports.map(name => `${name} ${L.net.up(name) ? 'up' : 'down'}`).join(' · '));
      button(info, 'Resolve bmc.cd93.test', () => {
        if (!L.bmc()) return;
        info.querySelector('button').textContent = `A · ${hw.fw.ip}`;
        award('dns');
      });
    }
    (tabs.children[focus] || info.children[action])?.focus({ preventScroll: true });
  }
  async function showArchive() {
    const dialog = document.createElement('dialog');
    dialog.id = 'first-board';
    dialog.setAttribute('aria-label', 'Backup BIOS');
    dialog.innerHTML = '<p role="status">Loading first board…</p><img alt="First board revision"><form method="dialog"><button>Return to primary</button></form>';
    const image = dialog.querySelector('img');
    const status = dialog.querySelector('p');
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), 10000);
    dialog.onclose = () => {
      request.abort();
      if (image.src) URL.revokeObjectURL(image.src);
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    try {
      const sha = await window.loadFirstBoard(image, request.signal);
      if (!dialog.open || !active()) return;
      status.textContent = 'J29 · First board · ' + sha;
      award('archive');
    } catch {
      status.textContent = 'Archive unavailable';
    } finally {
      clearTimeout(timer);
    }
  }
  function boot() {
    const training = L.machine.training(host());
    const local = nv.mode === 'UEFI' && L.raid.bootable();
    const network = !local && nv.netStack === 'Enabled' && nv.pxe === 'Enabled' && L.net.pxe();
    const reason = !training.ok ? 'memory' : local || network ? 'ready' : nv.mode !== 'UEFI' ? 'config' : 'storage';
    failed = reason !== 'ready';
    const message = failed ? `POST failed: ${reason}` : `Booted via ${network ? 'PXE' : 'NVMe'}`;
    post = failed ? (reason === 'memory' ? 'Check CPU / memory' : reason === 'config' ? 'Check BIOS' : 'Check storage') :
      [training.slow ? 'Slow training' : '', network ? 'PXE' : '', L.discoveries.post()].filter(Boolean).join(' · ');
    L.emit('post', { ok: !failed, reason, minimal: training.minimal, message, level: failed ? 'err' : undefined });
    if (!failed) award('cycle');
  }
  function power(on, reason = 'button') {
    if (!active() || on === online || (reason === 'bmc' && !L.bmc())) return false;
    if (on && (!L.ac(host()) || settings().powerOnPw)) {
      post = standby ? 'Power-on password · use desktop' : 'Restore AC';
      readings();
      return false;
    }
    if (!on && reason === 'button' && !host().running) {
      post = 'Hold 2 s to force off';
      readings();
      return false;
    }
    if (hold) {
      forced = true;
      release();
    }
    online = on;
    command.value = output.textContent = '';
    clearTimeout(stressTimer);
    failed = loaded = false;
    swaps.clear();
    post = '';
    L.emit('power', { on, reason, message: `Power ${on ? 'on' : 'off'} · ${reason}` });
    if (on && online) {
      boot();
      if (backup) {
        backup = false;
        showArchive();
      }
    }
    draw();
    render();
    return true;
  }
  function load(on) {
    if (!active() || (on && !host().running)) return false;
    if (!on) clearTimeout(stressTimer);
    loaded = !!on;
    L.emit('load', { on: loaded });
    readings();
    return true;
  }
  function inventory(source) {
    const h = host();
    if (!active() || !['os', 'bios', 'bmc'].includes(source)) return '';
    if (source === 'bmc' ? !L.bmc() : source === 'os' ? !h.running : !online) return '';
    const present = kind => slots[kind].filter(id => !missing[kind].includes(id));
    const summary = [hw.board.model, `${present('cpu').length} × ${hw.cpu.model}`,
      `${present('dimm').length * hw.dimm.size_gb} GB ${hw.dimm.kind}`,
      `${present('fan').length} fans`, `${present('psu').length} PSUs`,
      ...present('disk').map(id => `Bay ${id}: ${L.raid.drive(id).serial}`)];
    L.emit('inventory', { source, signature: L.signature(h) });
    return summary.join(' · ');
  }
  function sync() {
    if (!active()) return;
    const previous = standby;
    standby = L.ac(host()) ? 9 : 0;
    if (!standby) {
      uid = false;
      if (online) {
        restore = true;
        return power(false, 'ac');
      }
    } else if (!previous) {
      const restart = nv.acRestore === 'Always On' || (restore && nv.acRestore === 'Last State');
      restore = false;
      if (restart && power(true, 'ac')) return;
    }
    if (!host().running) {
      redundantSwap = null;
      swaps.clear();
      clearTimeout(stressTimer);
      loaded = false;
    }
    draw();
    render();
  }
  function serviceView(on) {
    if (!active() || root.classList.contains('servicing') === on) return;
    root.classList.toggle('servicing', on);
    tag(false);
    if (!on && rear) turn();
    window.scrollTo(0, 0);
    get(on ? 'profile-back' : 'pocket-open').focus();
  }
  get('pocket-open').onclick = () => serviceView(true);
  get('profile-back').onclick = () => serviceView(false);
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.defaultPrevented) serviceView(false);
  });
  function select(name, component = 'CPU') {
    if (!active()) return;
    if (name) serviceView(true);
    if ((name === 'inspect' && !lid) || (!name && panel === 'inspect' && lid)) L.part('lid', 0);
    panel = name;
    part = panel === 'inspect' ? component : panel === 'bmc' ? 'Host' : '';
    render();
    if (name === 'terminal') command.focus({ preventScroll: true });
  }
  function tag(open) {
    get('pocket-tag').setAttribute('aria-expanded', open);
    get('id-strip').hidden = !open;
  }
  function turn() {
    rear = !rear;
    if (rear) serviceView(true);
    tag(false);
    draw();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      svg.animate({ transform: ['scaleX(.45)', 'none'] }, { duration: 230, easing: 'ease-out' });
    }
  }
  get('id-strip').querySelector('samp').textContent = `S/N ${hw.board.sha} · ${hw.fw.mac}`;
  get('pocket-tag').onclick = () => { if (active()) tag(get('id-strip').hidden); };
  const front = get('pocket-power');
  let hold, forced = false;
  function release() {
    clearTimeout(hold);
    hold = null;
  }
  function press() {
    forced = false;
    if (!active() || !online) return;
    hold = setTimeout(() => {
      forced = true;
      if (active() && online && !rear) L.power(false, 'forced');
    }, 2000);
  }
  front.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    front.setPointerCapture(e.pointerId);
    press();
  };
  front.onpointerup = front.onpointercancel = front.onlostpointercapture = front.onblur = release;
  front.oncontextmenu = e => e.preventDefault();
  front.onkeydown = e => {
    if (e.key === ' ' && !e.repeat) press();
  };
  front.onkeyup = release;
  front.onclick = () => {
    release();
    if (active() && !forced && !rear) L.power(!online, 'button');
    forced = false;
  };
  get('turn').onclick = () => { if (active()) turn(); };
  get('inspect').onclick = () => select(panel === 'inspect' ? '' : 'inspect');
  get('pocket-bmc').onclick = () => select(panel === 'bmc' ? '' : 'bmc');
  let origin;
  machine.onpointerdown = e => {
    if (!active() || !e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
    origin = e;
    machine.setPointerCapture(e.pointerId);
  };
  machine.onpointercancel = () => { origin = null; };
  machine.onpointerup = e => {
    if (!active() || e.pointerId !== origin?.pointerId) return;
    const hit = origin.target.closest('[data-part], [data-port]');
    const dx = e.clientX - origin.clientX, dy = e.clientY - origin.clientY;
    origin = null;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 34) turn();
    else if (dy < -32) select('inspect');
    else if (dy > 32) select('');
    else if (Math.hypot(dx, dy) < 8) {
      if (rear && hit?.dataset.port) L.rear(hit.dataset.port);
      else if (hit?.dataset.part) select('inspect', hit.dataset.part);
      else if (lid && !root.classList.contains('servicing')) serviceView(true);
      else get('inspect').click();
    }
  };
  desktop.addEventListener('change', () => {
    release();
    origin = null;
    if (desktop.matches) {
      root.classList.remove('servicing');
      rear = false;
      tag(false);
      document.getElementById('first-board')?.close();
      command.value = output.textContent = '';
      if (loaded) L.emit('load', { on: false });
      clearTimeout(stressTimer);
      stressTimer = null;
      loaded = false;
    } else if (root.hidden) sync();
    root.hidden = desktop.matches;
  });
  L.on('ready', () => {
    if (!active()) return;
    const saved = settings();
    for (const key of Object.keys(defaults)) nv[key] = valid(key, saved[key]) ? saved[key] : defaults[key];
    root.hidden = false;
    sync();
  });
  L.on('tick', ({ host: h, dt }) => {
    if (!h.mobile || !active()) return;
    const target = h.load;
    heat += (target - heat) * (1 - Math.exp(-dt / 8));
    readings();
    if (part === 'Fans' && h.rpm !== host().rpm) render();
  });
  L.on('*', e => {
    if (e.message && part === 'SEL' && active()) queueMicrotask(() => {
      if (active() && part === 'SEL') render();
    });
  });
  function resume(h) {
    online = h.powered;
    loaded = false;
    failed = false;
    lid = !!h.lid;
    panel = lid ? 'inspect' : '';
    part = lid ? 'CPU' : '';
    for (const k of Object.keys(missing)) missing[k] = slots[k].filter(id => Array.isArray(h.missing[k]) && h.missing[k].includes(id));
    swaps.clear();
    post = '';
  }
  L.connect('mobile', { restore: resume, host, part: toggle, power, bios, inspect: inventory, sync });
})();
