(() => {
  const hw = JSON.parse(document.getElementById('rig-spec').textContent);
  const root = document.getElementById('pocket');
  const get = id => root.querySelector('#' + id);
  const machine = get('machine');
  const svg = machine.querySelector('svg');
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const drives = hw.bay.filter(b => !b.filler);
  let rear = false, panel = '', part = '', online = true, backup = false, uid = false;
  let fanOut = false, psuOut = false, fanLive = false, psuLive = false;
  const log = ['Host online', 'Bay 5 installed · RMA closed', 'Bay 4 retired'];
  const record = message => log.unshift(message);
  const award = window.unlockBadge;
  const led = (x, y, i) => `<circle class="${online ? 'activity' : ''}" style="animation-delay:-${i * .37}s" cx="${x}" cy="${y}" r="1.7" fill="${online ? '#b9f459' : '#364740'}"/>`;
  const screw = '<circle r="2.6" fill="#52646a" stroke="#c2cacc"/><path d="M-1.6 0h3.2M0-1.6v3.2" stroke="#18252b"/>';
  const fins = repeat(14, i => `<path d="M${i * 3} 0v67" stroke="#b6c7c7" stroke-width="1.5"/>`);
  const dimms = repeat(hw.dimm.banks.length, i => `<g transform="translate(${19 + i * 92} 61)">${repeat(hw.dimm.banks[i].n, j => `<path d="M${j * 5} 0v79" stroke="${j % 2 ? '#0b252b' : '#77b4ae'}" stroke-width="3" stroke-dasharray="5 2 65 2 5"/>`)}</g>`);
  const sinks = repeat(hw.cpu.n, i => `<g transform="translate(${62 + i * 92} 66)"><rect width="44" height="73" x="-2" y="-3" fill="#41505a"/>${fins}<path d="M0 10h40M0 54h40" stroke="#936348" stroke-width="4"/><rect y="25" width="40" height="18" fill="#24343b"/><text x="5" y="38" fill="#f2f3da">CPU${i}</text></g>`);
  const bays = () => hw.bay.map(({ bay, filler }) => `<g data-part="NVMe" transform="translate(${6 + 54 * (bay % 4)} ${3 + 15 * Math.floor(bay / 4)})">
    <rect width="52" height="14" rx="2" fill="${filler ? '#303940' : '#53616b'}" stroke="#111a23"/>
    <rect x="3" y="2" width="${filler ? 45 : 32}" height="10" fill="url(#p-vents)"/>
    ${filler ? '' : `<path d="M37 3h7v8h-7z" fill="#d47736"/>${led(48, 5, bay)}<circle cx="48" cy="10" r="1.3" fill="#273538"/>`}</g>`).join('');
  function draw() {
    root.classList.toggle('rear', rear);
    root.classList.toggle('online', online);
    get('pocket-power').hidden = rear;
    get('pocket-tag').hidden = rear;
    get('pocket-power').setAttribute('aria-label', online ? 'Power off' : 'Power on');
    get('turn').setAttribute('aria-label', rear ? 'Show front panel' : 'Show rear panel');
    const fans = repeat(hw.fan.n, i => `<g data-part="Fans" transform="translate(${38 + i * 64} 174)">
      <rect x="-29" y="-24" width="58" height="50" rx="4" fill="#0a1419" stroke="#4b6367"/>
      ${i === 0 && fanOut ? '<text x="-12" y="4" fill="#ef954b">OUT</text>' : `<circle r="21" fill="#05090d" stroke="#849698" stroke-width="2"/><g class="p-rotor" fill="#52606b">${repeat(hw.fan.blades, j => `<path transform="rotate(${360 * j / hw.fan.blades})" d="M0 0Q-10 -10 -3 -20L8 -17Q1 -10 3 0Z"/>`)}</g><circle r="7" fill="#182327"/><path d="M-26 -21v42" stroke="#ee872f" stroke-width="3"/>`}</g>`);
    const supplies = repeat(hw.psu.n, i => `<g transform="translate(${4 + i * 52} 3)"><rect width="50" height="30" fill="#0c161d" stroke="#717d86"/>${i && psuOut ? '' : `<rect x="4" y="4" width="22" height="22" fill="url(#p-vents)"/><path d="M30 7h15v14H30z" fill="#050809" stroke="#ef8338"/>${led(38, 25, i)}`}</g>`);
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
          <path d="M114 10H253V45H114Z" fill="#1f313c"/><text x="126" y="31" fill="#b5c3c6">PCIe · 10G SFP+</text>
          <path data-part="Power" d="M8 9h98v39H8Z" fill="#51606a"/><text data-part="Power" x="16" y="32" fill="#fff">${psuOut ? '1' : '2'} × CRPS</text>
          <g data-part="Memory">${dimms}</g><g data-part="CPU">${sinks}</g>${fans}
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
        ${rear ? `${supplies}<rect x="112" y="4" width="55" height="28" fill="url(#p-vents)"/>${repeat(5, i => `<g transform="translate(${172 + i * 18} 11)"><rect width="16" height="14" fill="#101a20" stroke="#99a6aa"/>${led(4, 3, i)}</g>`)}` : `${bays()}<rect x="8" y="32" width="44" height="12" rx="2" fill="#1a586a" stroke="#6598a5"/><text x="12" y="41" font-family="monospace" font-size="9" fill="#d6e7ea">ID TAG</text>
        <circle cx="230" cy="11" r="3" fill="${label}"/>${led(230, 23, 3)}<path d="M237 5v26" stroke="#53646a"/><path d="M252 9v8m-4-5a8 8 0 1 0 8 0" stroke="${online ? '#b0dd4d' : '#e39346'}" fill="none" stroke-width="2.4"/>`}
      </g>`;
    get('p-model').textContent = hw.board.model;
    get('p-make').textContent = hw.board.vendor.toUpperCase() + ' · ' + hw.board.form;
    get('p-serial').textContent = hw.board.sha;
    get('readings').textContent = online ? `${fanOut || psuOut ? 'Degraded' : 'Online'}  ·  ${fanOut ? 55 : 42} °C  ·  ${fanOut ? 212 : 186} W` : 'Standby  ·  BMC online  ·  9 W';
  }
  const inspect = ['CPU', 'Memory', 'NVMe', 'Fans', 'Power', 'J29'];
  const bmc = ['Host', 'SEL', 'Network'];
  function button(parent, title, action, selected) {
    const btn = document.createElement('button');
    btn.textContent = title;
    if (selected !== undefined) btn.setAttribute('aria-pressed', selected);
    btn.onclick = action;
    parent.append(btn);
  }
  function render() {
    root.classList.toggle('opened', panel === 'inspect');
    get('inspect').setAttribute('aria-expanded', panel === 'inspect');
    get('pocket-bmc').setAttribute('aria-expanded', panel === 'bmc');
    get('inspect').textContent = panel === 'inspect' ? 'Close lid' : 'Inspect';
    get('pocket-tools').hidden = !panel;
    if (!panel) return;
    const tabs = get('parts');
    const info = get('part-info');
    const focus = [...tabs.children].indexOf(document.activeElement);
    const action = [...info.children].indexOf(document.activeElement);
    tabs.replaceChildren();
    info.replaceChildren();
    for (const name of panel === 'inspect' ? inspect : bmc) {
      button(tabs, name, () => { part = name; render(); }, name === part);
    }
    const line = text => {
      const p = document.createElement('p');
      p.textContent = text;
      info.append(p);
    };
    if (part === 'CPU') line(`${hw.cpu.n} × ${hw.cpu.model} · ${hw.cpu.socket} · ${hw.cpu.cores * hw.cpu.n} cores`);
    if (part === 'Memory') line(`${hw.dimm.slots} × ${hw.dimm.size_gb} GB ${hw.dimm.kind} · ${hw.dimm.speed} MT/s`);
    if (part === 'NVMe') {
      line(`${drives.length} × ${drives[0].model} · ${drives[0].tb} TB each`);
      line('Life left · ' + drives.map(d => `${d.bay}: ${d.life}%`).join(' · '));
      line('Bay 4 · filler after RMA');
    }
    if (part === 'Fans') {
      line(`${hw.fan.n - Number(fanOut)} of ${hw.fan.n} fans · ${!online ? 0 : fanOut ? hw.fan.rpm_max : hw.fan.rpm_nom} RPM`);
      button(info, fanOut ? 'Insert fan 1' : 'Remove fan 1', () => {
        fanOut = !fanOut;
        if (fanOut) fanLive = online;
        else if (fanLive) award('swap');
        record(fanOut ? 'Fan 1 removed' : 'Fan 1 restored');
        draw();
        render();
      });
    }
    if (part === 'Power') {
      line(`${hw.psu.n - Number(psuOut)} × ${hw.psu.watt} W · ${psuOut ? 'No redundancy' : 'Redundant'}`);
      button(info, psuOut ? 'Insert PSU 2' : 'Remove PSU 2', () => {
        psuOut = !psuOut;
        if (psuOut) psuLive = online;
        else if (psuLive) { award('swap'); award('uptime'); }
        record(psuOut ? 'PSU 2 removed' : 'Redundancy restored');
        draw();
        render();
      });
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
      button(info, online ? 'Power off' : 'Power on', power);
      button(info, 'Identify', () => { uid = !uid; rear = false; draw(); render(); }, uid);
    }
    if (part === 'SEL') {
      award('logs');
      log.slice(0, 6).forEach(line);
    }
    if (part === 'Network') {
      line(`${hw.ports.sfp} · ${hw.ports.eth}`);
      button(info, 'Resolve bmc.cd93.test', () => {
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
      if (!dialog.open) return;
      status.textContent = 'J29 · First board · ' + sha;
      award('archive');
    } catch {
      status.textContent = 'Archive unavailable';
    } finally {
      clearTimeout(timer);
    }
  }
  function power() {
    online = !online;
    fanLive = psuLive = false;
    record(online ? 'Host online' : 'Host powered off');
    if (online) award('cycle');
    if (online && backup) {
      backup = false;
      showArchive();
    }
    draw();
    render();
  }
  function select(name) {
    panel = name;
    part = panel === 'inspect' ? 'CPU' : 'Host';
    render();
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
  get('pocket-tag').onclick = () => tag(get('id-strip').hidden);
  get('pocket-power').onclick = power;
  get('turn').onclick = turn;
  get('inspect').onclick = () => select(panel === 'inspect' ? '' : 'inspect');
  get('pocket-bmc').onclick = () => select(panel === 'bmc' ? '' : 'bmc');
  let origin;
  machine.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
    origin = e;
    machine.setPointerCapture(e.pointerId);
  };
  machine.onpointercancel = () => { origin = null; };
  machine.onpointerup = e => {
    if (e.pointerId !== origin?.pointerId) return;
    const hit = origin.target.closest('[data-part]');
    const dx = e.clientX - origin.clientX, dy = e.clientY - origin.clientY;
    origin = null;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 34) turn();
    else if (dy < -32) select('inspect');
    else if (dy > 32) select('');
    else if (Math.hypot(dx, dy) < 8) {
      if (panel === 'inspect' && hit) { part = hit.dataset.part; render(); }
      else get('inspect').click();
    }
  };
  root.hidden = false;
  draw();
  render();
})();
