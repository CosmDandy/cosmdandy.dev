(() => {
  const L = window.lab;
  const hw = L.hw;
  const desktop = matchMedia('(min-width: 821px)');
  const active = () => !desktop.matches && L.host()?.mobile;
  const root = document.getElementById('pocket');
  const get = id => root.querySelector('#' + id);
  const machine = get('machine');
  const svg = machine.querySelector('svg');
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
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
    sync();
    if (!out && swaps.delete(key) && host().running) {
      award('swap');
      if (kind === 'psu' && id === redundantSwap && L.ac(host()) === hw.psu.n) award('uptime');
    }
    if (!out && kind === 'psu') redundantSwap = null;
    return true;
  }
  const led = (x, y, i, lit = online) => `<circle class="${lit ? 'activity' : ''}" style="animation-delay:-${i * .37}s" cx="${x}" cy="${y}" r="1.7" fill="${lit ? '#b9f459' : '#364740'}"/>`;
  const screw = '<circle r="2.6" fill="#52646a" stroke="#c2cacc"/><path d="M-1.6 0h3.2M0-1.6v3.2" stroke="#18252b"/>';
  const fins = repeat(14, i => `<path d="M${i * 3} 0v67" stroke="#b6c7c7" stroke-width="1.5"/>`);
  const dimms = () => repeat(hw.dimm.banks.length, i => `<g transform="translate(${19 + i * 92} 61)">${repeat(hw.dimm.banks[i].n, j => missing.dimm.includes(hw.dimm.banks[i].code + j) ? '' : `<path d="M${j * 5} 0v79" stroke="${j % 2 ? '#0b252b' : '#77b4ae'}" stroke-width="3" stroke-dasharray="5 2 65 2 5"/>`)}</g>`);
  const sinks = () => repeat(hw.cpu.n, i => missing.sink.includes(i) ? `<text x="${62 + i * 92}" y="104" fill="#ffbc78">${missing.cpu.includes(i) ? 'EMPTY' : 'BARE'}</text>` : `<g transform="translate(${62 + i * 92} 66)"><rect width="44" height="73" x="-2" y="-3" fill="#41505a"/>${fins}<path d="M0 10h40M0 54h40" stroke="#936348" stroke-width="4"/><rect y="25" width="40" height="18" fill="#24343b"/><text x="5" y="38" fill="#f2f3da">CPU${i}</text></g>`);
  const bays = () => hw.bay.map(({ bay, filler }) => missing.disk.includes(bay) ? `<rect data-part="NVMe" x="${6 + 54 * (bay % 4)}" y="${3 + 15 * Math.floor(bay / 4)}" width="52" height="14" fill="#070e12"/>` : `<g data-part="NVMe" transform="translate(${6 + 54 * (bay % 4)} ${3 + 15 * Math.floor(bay / 4)})">
    <rect width="52" height="14" rx="2" fill="${filler ? '#303940' : '#53616b'}" stroke="#111a23"/>
    <rect x="3" y="2" width="${filler ? 45 : 32}" height="10" fill="url(#p-vents)"/>
    ${filler ? '' : `<path d="M37 3h7v8h-7z" fill="#d47736"/>${led(48, 5, bay, host().running && !L.raid.drive(bay).failed)}<circle cx="48" cy="10" r="1.3" fill="${online && L.raid.drive(bay).failed ? '#ff8145' : '#273538'}"/>`}</g>`).join('');
  function draw() {
    root.classList.toggle('rear', rear);
    root.classList.toggle('online', online);
    rearControls.hidden = !rear;
    get('pocket-power').hidden = rear;
    get('pocket-tag').hidden = rear;
    get('pocket-power').setAttribute('aria-label', online ? 'Power off' : 'Power on');
    get('turn').setAttribute('aria-label', rear ? 'Show front panel' : 'Show rear panel');
    const fans = repeat(hw.fan.n, i => `<g data-part="Fans" transform="translate(${38 + i * 64} 174)">
      <rect x="-29" y="-24" width="58" height="50" rx="4" fill="#0a1419" stroke="#4b6367"/>
      ${missing.fan.includes(i) ? '<text x="-12" y="4" fill="#ef954b">OUT</text>' : `<circle r="21" fill="#05090d" stroke="#849698" stroke-width="2"/><g class="p-rotor" fill="#52606b">${repeat(hw.fan.blades, j => `<path transform="rotate(${360 * j / hw.fan.blades})" d="M0 0Q-10 -10 -3 -20L8 -17Q1 -10 3 0Z"/>`)}</g><circle r="7" fill="#182327"/><path d="M-26 -21v42" stroke="#ee872f" stroke-width="3"/>`}</g>`);
    const supplies = repeat(hw.psu.n, i => `<g data-port="${i ? 'B' : 'A'}" transform="translate(${4 + i * 52} 3)"><rect width="50" height="30" fill="#0c161d" stroke="#717d86"/>${missing.psu.includes(i + 1) ? '' : `<rect x="4" y="4" width="22" height="22" fill="url(#p-vents)"/><path d="M30 7h15v14H30z" fill="#050809" stroke="#ef8338"/>${led(38, 25, i, L.net.feed(i + 1))}`}</g>`);
    const label = uid ? '#4db6ff' : '#223e51';
    svg.innerHTML = `<defs>
      <linearGradient id="p-metal" x2=".8" y2="1"><stop stop-color="#475b68"/><stop offset=".48" stop-color="#34424c"/><stop offset="1" stop-color="#19262f"/></linearGradient>
      <pattern id="p-vents" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#323f46"/><circle cx="2" cy="2" r="1.55" fill="#081319"/></pattern>
      </defs>
      <path d="M280 126l65-113v36l-65 113Z" fill="#16252e" stroke="#475f6e"/>
      <path d="M285 135l55-95M285 140l55-95" stroke="#475461"/>
      <g transform="matrix(1 0 -.31 .54 77 13)" font-family="monospace" font-size="13">
        <rect width="268" height="210" fill="#0d524b" stroke="#889b9c" stroke-width="3"/>
        <g transform="${rear ? 'rotate(180 134 105)' : 'translate(0)'}">
          <path d="M12 14H255V199H12Z M20 23H247V146H20Z" fill="none" stroke="#82aba2"/>
          <g data-part="Risers">${hw.riser.map(({ slot, card }) => `<g transform="translate(114 ${slot === 1 ? 9 : 30})"><rect width="139" height="18" fill="#1f313c"/><text x="5" y="13" fill="#b5c3c6">R${slot} · ${missing.riser.includes(slot) ? 'OUT' : card || 'Empty'}</text></g>`).join('')}</g>
          <path data-part="Power" d="M8 9h98v39H8Z" fill="#51606a"/><text data-part="Power" x="16" y="32" fill="#fff">${hw.psu.n - missing.psu.length} × CRPS</text>
          <g data-part="Memory">${dimms()}</g><g data-part="CPU">${sinks()}</g>${fans}
        </g>
        <g class="p-lid">
          <rect width="268" height="210" rx="3" fill="url(#p-metal)" stroke="#82929a" stroke-width="2"/>
          <path d="M6 9h256M6 201h256M15 5v199M253 5v199" stroke="#8e9ba8" opacity=".55"/>
          ${repeat(3, i => `<rect x="${29 + i * 73}" y="19" width="65" height="24" rx="2" fill="url(#p-vents)"/>`)}
          <path d="M30 66H238M30 73H238M30 152H238M30 159H238" stroke="#14242c" stroke-width="4"/>
          <path d="M30 68H238M30 75H238M30 154H238M30 161H238" stroke="#70808a"/>
          <text x="134" y="112" text-anchor="middle" fill="#ccd6d9" font-size="22" letter-spacing="3" id="p-model"></text>
          <text x="134" y="133" text-anchor="middle" fill="#aac0c7" font-size="12" letter-spacing="2" id="p-make"></text>
          ${repeat(6, i => `<g transform="translate(${i % 2 ? 260 : 8} ${17 + 88 * Math.floor(i / 2)})">${screw}</g>`)}
          <rect x="29" y="176" width="57" height="19" rx="3" fill="#d0d7d2"/><text x="34" y="190" fill="#162129" font-size="11" id="p-serial"></text>
          <rect x="193" y="174" width="43" height="21" rx="4" fill="#101c22" stroke="#5d7278"/><path d="M197 188h35" stroke="#8e9ba8" stroke-width="6"/>
        </g>
      </g>
      <g transform="translate(12 126)"><rect width="268" height="36" rx="3" fill="#223038" stroke="#8c989e"/>
        ${rear ? `${supplies}<rect x="112" y="4" width="55" height="28" fill="url(#p-vents)"/>${repeat(ports.length, i => `<g data-port="${ports[i]}" transform="translate(${172 + i * 18} 11)"><rect width="16" height="14" fill="#101a20" stroke="#99a6aa"/>${led(4, 3, i, i ? online && L.net.up(ports[i]) : L.bmc())}</g>`)}` : `${bays()}<rect x="8" y="32" width="44" height="12" rx="2" fill="#1a586a" stroke="#6598a5"/><text x="12" y="41" font-family="monospace" font-size="9" fill="#d6e7ea">ID TAG</text>
        <circle cx="230" cy="11" r="3" fill="${label}"/>${led(230, 23, 3)}<path d="M237 5v26" stroke="#53646a"/><path d="M252 9v8m-4-5a8 8 0 1 0 8 0" stroke="${online ? '#b0dd4d' : '#e39346'}" fill="none" stroke-width="2.4"/>`}
      </g>`;
    get('p-model').textContent = hw.board.model;
    get('p-make').textContent = hw.board.vendor.toUpperCase() + ' · ' + hw.board.form;
    get('p-serial').textContent = hw.board.sha;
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
  const rearControls = document.createElement('div');
  rearControls.id = 'pocket-rear';
  rearControls.setAttribute('role', 'group');
  rearControls.setAttribute('aria-label', 'Rear connectors');
  for (const port of ['A', 'B', ...ports]) {
    button(rearControls, port.length === 1 ? 'AC ' + port : port, () => L.rear(port));
  }
  actions.before(rearControls);
  for (const [name, title] of [['bios', 'BIOS Setup'], ['terminal', 'Terminal']]) {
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
    get('inspect').textContent = panel === 'inspect' ? 'Close lid' : 'Inspect';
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
    tabs.hidden = !['inspect', 'bmc'].includes(panel);
    info.hidden = panel === 'terminal';
    if (panel === 'terminal') {
      command.disabled = terminal.querySelector('button').disabled = !host().running;
      if (command.disabled) output.textContent = 'Terminal unavailable · boot the host first.';
      else if (!output.textContent) output.textContent = help;
      return;
    }
    for (const name of panel === 'inspect' ? inspect : panel === 'bmc' ? bmc : []) {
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
      for (const id of slots.dimm) service('dimm', id, `DIMM ${id}`);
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
  function select(name, component = 'CPU') {
    if (!active()) return;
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
      else get('inspect').click();
    }
  };
  desktop.addEventListener('change', () => {
    release();
    origin = null;
    if (desktop.matches) {
      document.getElementById('first-board')?.close();
      command.value = output.textContent = '';
      if (loaded) L.emit('load', { on: false });
      clearTimeout(stressTimer);
      stressTimer = null;
      loaded = false;
    }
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
