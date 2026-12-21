  cmd({
    name: 'dig', group: 'NETWORK', needs: 'power',
    brief: 'Query the simulated management zone', usage: 'dig bmc.cd93.test',
    run: function ({ args }) {
      if (args.length !== 1) return [{ t: 'Usage: dig bmc.cd93.test', c: 'warn' }];
      if (!/^bmc\.cd93\.test\.?$/i.test(args[0])) return [{ t: 'status: NXDOMAIN' }];
      window.unlockBadge?.('dns');
      return [{ t: 'bmc.cd93.test.  60  IN  A  ' + HW.fw.ip }];
    },
  });

  function sfpAvailable() {
    return nvBag().above4g !== 'Disabled' && !fsRiserPulled('1');
  }

  function netNames() {
    return Object.keys(fsNetEntries({ HW: HW }));
  }

  const neighbors = {
    sfp0: ['leaf-01', 'Ethernet1/24'],
    sfp1: ['leaf-02', 'Ethernet1/24'],
    eth0: ['edge-01', 'GigabitEthernet1/0/12'],
    eth1: ['edge-02', 'GigabitEthernet1/0/12'],
  };

  cmd({
    name: 'lldpctl', group: 'NETWORK', needs: 'power',
    brief: 'Show LLDP neighbors', usage: 'lldpctl [interface]',
    complete: function (argv, i) { return i === 1 ? netNames() : []; },
    run: function ({ args }) {
      const names = netNames();
      if (args.length > 1) return [{ t: 'Usage: lldpctl [interface]', c: 'err' }];
      if (args.length && !names.includes(args[0])) return [{ t: 'lldpctl: no such interface', c: 'err' }];
      const rows = [{ t: 'LLDP neighbors:', c: 'ok' }];
      (args.length ? args : names).forEach(function (name) {
        if (!neighbors[name]) return;
        if (args.length) window.lab.net.inspect(name);
        if (!window.lab.net.up(name)) {
          if (args.length) rows.push({ t: name + ': no carrier', c: 'warn' });
          return;
        }
        const [host, port] = neighbors[name];
        rows.push({ t: 'Interface: ' + name + '  via LLDP' },
                  { t: '  SysName: ' + host }, { t: '  PortID:  ifname ' + port });
      });
      return rows;
    },
  });

  function opticalModule(name) {
    const first = name === 'sfp0';
    const rx = window.lab.net.rx(name);
    const power = rx < -7.5 ? (10 ** (rx / 10)).toFixed(4) + ' mW / ' + rx.toFixed(2) :
      first ? '0.3890 mW / -4.10' : '0.3631 mW / -4.40';
    return [
      'Identifier                 : 0x03 (SFP)',
      'Connector                  : 0x07 (LC)',
      'Transceiver type           : ' + pxeSpeed() + ' Ethernet: ' + pxeSpeed() + 'BASE-SR',
      'BR, Nominal                : 10300 MBd',
      'Laser wavelength           : 850 nm',
      'Length (OM3)               : 300 m',
      'Vendor name                : FINISAR CORP.',
      'Vendor PN                  : FTLX8571D3BCL',
      'Vendor SN                  : ' + (first ? 'P9D04KF' : 'P9D04KG'),
      'Optical diagnostics support: Yes',
      'Module temperature         : ' + (first ? '36.25' : '37.50') + ' degrees C',
      'Module voltage             : ' + (first ? '3.2980' : '3.3010') + ' V',
      'Laser bias current         : ' + (first ? '6.120' : '6.340') + ' mA',
      'Laser output power         : ' + (first ? '0.5890 mW / -2.30' : '0.5623 mW / -2.50') + ' dBm',
      'Receiver signal average optical power: ' + power + ' dBm',
      'Laser output power low alarm: Off',
      'Laser rx power low alarm   : ' + (rx < -7.5 ? 'On' : 'Off'),
    ].map(function (t) { return { t: t }; });
  }

  const locators = new Map();

  function locatePort(name, seconds) {
    const port = chassis.querySelector('[data-iface="' + name + '"]');
    if (!port) return [{ t: 'ethtool: port unavailable', c: 'err' }];
    locators.get(port)?.();
    function stop() {
      clearTimeout(timer);
      observer.disconnect();
      port.classList.remove('locating');
      window.lab.net.locate(name, false);
      locators.delete(port);
      shells.forEach(fitTerminal);
    }
    const observer = new MutationObserver(function () {
      if (!state.powered || !netNames().includes(name)) stop();
    });
    observer.observe(rig, { attributeFilter: ['class'] });
    const riser = port.closest('.riser');
    if (riser) observer.observe(riser, { attributeFilter: ['class'] });
    const timer = setTimeout(stop, seconds * 1000);
    locators.set(port, stop);
    port.classList.add('locating');
    window.lab.net.locate(name, true);
    maximizeTerminal(false);
    shells.forEach(fitTerminal);
    return [{ t: 'Identifying ' + name + ' for ' + seconds + ' seconds', c: 'ok' }];
  }

  const ethtoolUsage = 'ethtool [-m|-S] <interface> | ethtool -p <interface> <seconds>';
  cmd({
    name: 'ethtool', group: 'NETWORK', needs: 'power',
    brief: 'Read SFP+ diagnostics or identify a port', usage: ethtoolUsage,
    help: ['ethtool -m sfp0', 'ethtool -p sfp0 10  (1-300 seconds)'],
    complete: function (argv, i) {
      if (i === 1) return ['-m', '-p', '-S', ...netNames()];
      if (i === 2 && argv[1] === '-m') return netNames().filter(name => name.startsWith('sfp'));
      if (i === 2 && ['-p', '-S'].includes(argv[1])) return netNames();
      if (i === 3 && argv[1] === '-p' && netNames().includes(argv[2])) return ['10'];
      return [];
    },
    run: function ({ args }) {
      const [mode, name, duration] = args.length === 1 && !args[0].startsWith('-') ? ['link', args[0]] : args;
      if (!(mode === 'link' || ['-m', '-S'].includes(mode) && args.length === 2 || mode === '-p' && args.length === 3)) {
        return [{ t: 'Usage: ' + ethtoolUsage, c: 'err' }];
      }
      if (!netNames().includes(name)) return [{ t: 'ethtool: no such interface', c: 'err' }];
      const net = window.lab.net;
      if (mode !== '-p') net.inspect(name);
      if (mode === 'link') {
        const speed = name.startsWith('sfp') ? '10000' : '1000';
        return [{ t: 'Settings for ' + name + ':' },
                { t: '  Speed: ' + (net.up(name) ? speed + 'Mb/s' : 'Unknown!') },
                { t: '  Link detected: ' + (net.up(name) ? 'yes' : 'no') }];
      }
      if (mode === '-S') return [{ t: 'NIC statistics:' }, { t: '  rx_crc_errors: ' + net.crc(name) }];
      if (mode === '-m') {
        if (!net.module(name)) return [{ t: 'ethtool: no optical module on ' + name, c: 'err' }];
        return opticalModule(name);
      }
      if (!/^\d+$/.test(duration) || Number(duration) < 1 || Number(duration) > 300) {
        return [{ t: 'ethtool: expected 1-300 whole seconds', c: 'err' }];
      }
      return locatePort(name, Number(duration));
    },
  });
