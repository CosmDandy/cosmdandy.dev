window.drawChassis = ({ svg, hw, online, missing, rear, uid, ports, host, L }) => {
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const gradient = (name, colors, direction = 'x2="0" y2="1"') => `<linearGradient id="p-${name}" ${direction}>${colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="#${color}"/>`).join('')}</linearGradient>`;
  const defs = `<defs>
    ${gradient('steel', ['8798a4', '556774', '43535f', '33404e', '52616b'], 'x2=".95" y2=".45"')}
    ${gradient('rim', ['dbe4e6', '83929b', '414f59', '83939f', 'b2bec4'], 'x2="1" y2=".22"')}
    ${gradient('side', ['495764', '1d2b37', '101a23'], 'x2="1" y2=".45"')}
    ${gradient('bevel', ['101921', '465762', '9cabb2'])}
    ${gradient('tray', ['505e69', '202c35', '111922', '080e14'])}
    ${gradient('tab', ['ffca80', 'ff9134', 'df590e'])}
    ${gradient('copper', ['874a2e', 'ffca8d', 'd67f48', '73371f'])}
    ${gradient('board', ['0d6258', '083835', '12544c'], 'x2="1" y2=".6"')}
    <pattern id="p-mesh" width="5" height="6" patternUnits="userSpaceOnUse">
      <rect width="5" height="6" fill="#46545d"/><path d="M0 0h5v2H0zM1 3h3v2H1z" fill="#0a141c"/>
    </pattern>
    <pattern id="p-grill" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="#34404c"/><circle cx="2" cy="2" r="1.6" fill="#03070c"/>
    </pattern>
    <pattern id="p-fins" width="3.5" height="8" patternUnits="userSpaceOnUse">
      <rect width="3.5" height="8" fill="#2a3943"/><path d="M1 0v8" stroke="#d8e2df" stroke-width="1.5"/>
    </pattern>
    <g id="p-screw"><circle r="3.4" fill="url(#p-bevel)"/><circle r="2.3" fill="#9cabb3"/><path d="M-1.6 0h3.2M0-1.6v3.2" stroke="#1c2933"/></g>
    <g id="p-rib"><path d="M0 0l6-6h127l6 6-6 6H6Z" fill="url(#p-bevel)"/><path d="M5 0l3-3h123l3 3-3 3H8Z" fill="#354550"/></g>
    <g id="p-dimm"><path d="M0 0v80" stroke="#0a161c" stroke-width="4.6"/><path d="M-1 4v72" stroke="#83c9b2" stroke-width="1.5"/><path d="M1 7v66" stroke="#447469" stroke-dasharray="6 2"/><path d="M0 0v6m0 68v6" stroke="#d0dad6" stroke-width="4"/></g>
    <g id="p-blades" fill="url(#p-steel)">${repeat(hw.fan.blades, i => `<path transform="rotate(${360 * i / hw.fan.blades})" d="M-4-4Q-9-18 2-21L13-16Q3-15 3-4Z"/>`)}</g>
  </defs>`;
  const led = (x, y, i, lit) => `<circle cx="${x}" cy="${y}" r="1.8" fill="${lit ? '#caff67' : '#283834'}" ${lit ? `class="activity" style="animation-delay:-${i * .37}s" stroke="#96ff36" stroke-opacity=".32" stroke-width="1.5"` : ''}/>`;
  const running = host().running;
  const tray = ({ bay, filler }) => {
    if (missing.disk.includes(bay)) return '<path d="M1 13l5-4h41l4 4" fill="#26333b"/><path d="M20 6h12" stroke="#b09058" stroke-dasharray="1 1"/>';
    if (filler) return '<rect x="1" y="1" width="50" height="12" rx="1" fill="url(#p-grill)" stroke="#394651"/>';
    const failed = L.raid.drive(bay).failed;
    return `<rect x="1" y="1" width="43" height="12" rx="1.5" fill="url(#p-tray)" stroke="#59656e" stroke-width=".7"/>
      <rect x="3" y="3" width="29" height="8" rx="1" fill="url(#p-grill)" stroke="#05090d"/>
      <path d="M34 2h8v10h-6l-2-2Z" fill="url(#p-tab)"/><path d="M37 5h4m-4 3h4" stroke="#aa460e"/>
      ${led(48, 4.5, bay, running && !failed)}<circle cx="48" cy="10" r="1.35" fill="${online && failed ? '#ff682f' : '#273037'}"/>`;
  };
  const front = () => `${hw.bay.map(d => `<g data-part="NVMe" transform="translate(${5 + 54 * (d.bay % 4)} ${3 + 15 * Math.floor(d.bay / 4)})">
    <rect width="52" height="14" rx="2" fill="#04080d"/>${tray(d)}</g>`).join('')}
    <rect x="12" y="33" width="49" height="11" rx="2" fill="#194d60" stroke="#7aa8b7"/>
    <text x="17" y="41.5" font-size="9" fill="#d5faff">ID TAG</text><path d="M53 36v5m3-5v5" stroke="#96bcc5"/>
    <path d="M222 4v28m15-28v28" stroke="#52616a"/>
    <circle cx="230" cy="11" r="3.2" fill="${uid ? '#58caff' : '#203c52'}" stroke="#0a1119"/>
    ${led(230, 24, 3, online)}<circle cx="252" cy="18" r="12.5" fill="url(#p-bevel)"/>
    <circle cx="252" cy="18" r="11" fill="url(#p-tray)"/>
    <path d="M252 9v8m-4-5a7.5 7.5 0 1 0 8 0" stroke="${online ? '#c4fb61' : '#ffab53'}" stroke-linecap="round" fill="none" stroke-width="2.3"/>`;
  const back = () => `${repeat(hw.psu.n, i => `<g data-port="${i ? 'B' : 'A'}" transform="translate(${4 + i * 52} 3)">
    <rect width="50" height="30" fill="#060b10" stroke="#78848c"/>
    ${missing.psu.includes(i + 1) ? '' : `<rect x="2" y="2" width="46" height="26" fill="url(#p-tray)"/>
      <circle cx="15" cy="15" r="11" fill="url(#p-grill)" stroke="#72818c"/>
      <path d="M30 21V10l4-4h7l4 4v11Z" fill="#060c12" stroke="#ff963e"/>
      <path d="M34 13v4m4-8v4m4 0v4" stroke="#c6d1d2" stroke-width="1.5"/>${led(38, 25, i, L.net.feed(i + 1))}`}</g>`)}
    <rect x="112" y="4" width="55" height="28" fill="url(#p-grill)"/>
    ${ports.map((name, i) => `<g data-port="${name}" transform="translate(${172 + i * 18} 10)">
      <rect width="16" height="16" rx="1" fill="url(#p-rim)"/>
      <path d="${name.startsWith('sfp') ? 'M1 4h14v9H1Z' : 'M2 5h12v7h-3v2H5v-2H2Z'}" fill="#060e15"/>
      <path d="M4 7h8" stroke="#d1ae65" stroke-dasharray="1 1"/>${led(4, 2, i, i ? online && L.net.up(name) : L.bmc())}</g>`).join('')}`;
  const lid = `<g class="p-lid">
    <rect width="268" height="210" rx="3" fill="url(#p-steel)" stroke="url(#p-rim)" stroke-width="2"/>
    <path d="M2 4H266M2 207H266M13 5v200M255 5v200" stroke="#152632" stroke-width="2"/>
    <path d="M2 6H266M2 209H266M15 5v200M257 5v200" stroke="#d6e0e4" opacity=".55"/>
    ${repeat(3, i => `<g transform="translate(${26 + i * 74} 16)"><rect width="68" height="27" rx="4" fill="url(#p-bevel)"/><rect x="2" y="2" width="64" height="22" rx="2" fill="url(#p-mesh)"/></g>`)}
    ${repeat(6, i => `<use href="#p-screw" x="${i % 2 ? 262 : 7}" y="${18 + 87 * Math.floor(i / 2)}"/>`)}
    <path d="M27 72l16-16h182l16 16v68l-16 16H43l-16-16Z" stroke="url(#p-bevel)" fill="#0c1a28" fill-opacity=".14" stroke-width="3"/>
    <use href="#p-rib" x="64" y="62"/><use href="#p-rib" x="64" y="150"/>
    <g text-anchor="middle"><text x="134" y="108" fill="#f3f7fa" font-size="27" font-weight="bold" letter-spacing="3" id="p-model"></text>
    <text x="134" y="130" fill="#c7d7de" font-size="14" letter-spacing="2" id="p-make"></text></g>
    <rect x="27" y="170" width="60" height="28" rx="2" fill="#e2e6df"/><path d="M32 178h50" stroke="#1b2731" stroke-width="8" stroke-dasharray="1 1 3 2 1 2 2 1"/>
    <text x="32" y="194" font-size="11" id="p-serial" fill="#162129"></text>
    <rect x="190" y="170" width="51" height="28" rx="5" fill="url(#p-bevel)"/><rect x="192" y="172" width="47" height="23" rx="4" fill="#121e29"/>
    <rect x="194" y="182" width="43" height="11" rx="2" fill="url(#p-rim)"/><path d="M201 187h29" stroke="#354351" stroke-width="4" stroke-dasharray="2 2"/>
  </g>`;
  const memory = hw.dimm.banks.map(({ n, code }, i) => `<g transform="translate(${17 + i * 99} 61)">
    <rect x="-3" width="42" height="80" fill="#071a1a"/>
    ${repeat(n, j => missing.dimm.includes(code + j) ? `<path d="M${j * 5} 5v70" stroke="#ba8e53" stroke-dasharray="2 2"/>` : `<use href="#p-dimm" x="${j * 5}"/>`)}</g>`).join('');
  const cpus = repeat(hw.cpu.n, i => {
    const bare = missing.sink.includes(i), empty = missing.cpu.includes(i);
    return `<g transform="translate(${61 + i * 99} 64)">
      <rect x="-2" y="-3" width="49" height="81" rx="3" fill="#081c20"/>
      <rect width="45" height="74" rx="2" fill="url(#p-rim)"/>
      ${bare ? `<rect x="4" y="7" width="37" height="60" fill="${empty ? 'url(#p-grill)' : 'url(#p-rim)'}" stroke="#1a302f"/>` : `<rect x="2" y="1" width="41" height="71" fill="url(#p-fins)"/>
      <rect y="10" width="45" height="8" fill="url(#p-copper)"/><rect y="55" width="45" height="8" fill="url(#p-copper)"/>`}
      <rect x="2" y="27" width="41" height="19" rx="2" fill="#1c2a35"/>
      <text x="22" y="41" text-anchor="middle" fill="${bare ? '#ffb060' : '#e5f1ee'}">${empty ? 'EMPTY' : bare ? 'BARE' : 'CPU' + i}</text></g>`;
  });
  const fans = repeat(hw.fan.n, i => `<g data-part="Fans" transform="translate(${38 + i * 64} 175)">
    <rect x="-30" y="-26" width="60" height="52" rx="4" fill="#050f17" stroke="#84959b"/>
    ${missing.fan.includes(i) ? '<text x="-12" y="4" fill="#ff9b46">OUT</text>' : `<rect x="-29" y="-25" width="58" height="49" rx="4" fill="url(#p-tray)"/>
      <circle r="22" fill="#03090e" stroke="#99a9b0" stroke-width="2"/><g class="p-rotor"><use href="#p-blades"/></g>
      <circle r="7" fill="url(#p-tray)" stroke="#7c8b93"/><rect x="-29" y="-21" width="4" height="42" fill="url(#p-tab)"/>`}</g>`);
  svg.innerHTML = `${defs}
    <path d="M280 126l65-113v36l-65 113Z" fill="url(#p-side)" stroke="#495a66"/>
    <g transform="matrix(.575 -1 0 1 280 126)"><path d="M3 5H110M3 29H110" stroke="#72838f"/>
      <rect x="6" y="9" width="55" height="15" rx="2" fill="url(#p-bevel)"/><path d="M10 15h48" stroke="#131f29" stroke-width="7"/>
      <path d="M67 16h40" stroke="#080f17" stroke-width="14" stroke-dasharray="3 3"/></g>
    <g font-family="monospace" font-size="13">
      <g transform="matrix(1 0 -.31 .54 77 13)">
        <rect width="268" height="210" rx="3" fill="url(#p-board)" stroke="url(#p-rim)" stroke-width="3"/>
        <g transform="${rear ? 'rotate(180 134 105)' : 'translate(0)'}">
          <path d="M9 49h49l7 7h39l6-6h147M6 57h42l8 8v72l-8 8H8M254 146h-50l-5-5h-35l-5 5H63" stroke="#6da695" fill="none"/>
          <g data-part="Risers">${hw.riser.map(({ slot, card }, i) => `<g transform="translate(114 ${9 + i * 21})">
            <rect width="145" height="18" rx="2" fill="url(#p-tray)"/><path d="M8 16h126" stroke="#c49759" stroke-dasharray="2 1"/>
            <text x="6" y="12" fill="#cbdada">R${slot} · ${missing.riser.includes(slot) ? 'OUT' : card || 'Empty'}</text></g>`).join('')}</g>
          <g data-part="Power">${repeat(hw.psu.n, i => `<rect x="${9 + 50 * i}" y="9" width="48" height="39" fill="${missing.psu.includes(i + 1) ? '#09131b' : 'url(#p-steel)'}"/>`)}
            <text x="22" y="33" fill="#fff">${hw.psu.n - missing.psu.length} × CRPS</text></g>
          <g data-part="Memory">${memory}</g><g data-part="CPU">${cpus}</g>${fans}
        </g>${lid}
      </g>
      <g transform="translate(12 126)"><rect width="268" height="36" rx="3" fill="url(#p-tray)" stroke="url(#p-rim)"/>
        ${rear ? back() : front()}
      </g>
    </g>`;
  svg.querySelector('#p-model').textContent = hw.board.model;
  svg.querySelector('#p-make').textContent = hw.board.vendor.toUpperCase() + ' · ' + hw.board.form;
  svg.querySelector('#p-serial').textContent = hw.board.sha;
};
