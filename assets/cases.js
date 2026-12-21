(() => {
  'use strict';

  const L = window.lab;
  const source = 'https://github.com/CosmDandy/pxe-server/blob/52fa6198ef09082817a72a6cdc4ecde26d8ad296/README.md#';
  const cases = [
    {
      id: 'boot',
      badge: 'yesterday',
      event: 'post',
      matches: e => e.ok && pending.boot,
      hint: () => pending.boot
        ? 'Correct the BIOS boot settings and restart until POST passes.'
        : 'After a boot configuration error, correct the BIOS settings and pass POST.',
      title: 'Where did boot stop?',
      lab: 'Your boot attempt stopped at POST with a configuration error. The simulator never reached the network loader.',
      field: 'In the PXE lab, iPXE started but kept loading itself. Its second DHCP request got the same loader as the firmware. Checking DHCP option 175 let the server send iPXE the menu script instead.',
      lesson: 'Identify the last successful step. Check firmware settings before POST completes; investigate DHCP replies if the loader repeats.',
      lines: 'L195-L198'
    },
    {
      id: 'link',
      badge: 'failover',
      event: 'link-check',
      matches: e => pending.link === e.port && L.net.active() === e.port && L.host().running,
      hint: () => pending.link
        ? `Inspect ${pending.link} while it is the active link and the host is running.`
        : 'Trigger a live failover, then inspect the new active port before shutting down.',
      title: 'A link light is not a traffic test',
      lab: 'Your simulated bond switched to another port. That confirms a change of path, not delivery to the far end.',
      field: 'After a USB Ethernet adapter was reconnected, the PXE bridge showed link but passed no traffic. Restarting the VM restored forwarding. The documented check was an ARP probe from the VM to the host.',
      lesson: 'After failover, test a known peer over the new path before declaring recovery.',
      lines: 'L184-L187'
    },
    {
      id: 'power',
      badge: 'cycle',
      event: 'power',
      matches: e => pending.power && !e.on && e.reason === 'button',
      hint: () => pending.power
        ? 'With the host running, tap the front power button for a graceful shutdown.'
        : 'Hold the front power button to force shutdown. Restart, then tap it for a graceful shutdown.',
      title: 'Can the server wake again?',
      lab: 'You followed a forced shutdown with a clean one. The simulator does not test Wake-on-LAN.',
      field: 'On the PXE bench, a hard power-off left the network card unable to hear a wake packet. A clean ACPI shutdown allowed it to listen. The PowerEdge T30 also needed a BIOS update.',
      lesson: 'When remote wake matters, test it after the same shutdown method you plan to use.',
      lines: 'L189-L193'
    }
  ];

  const steps = L.read('caseSteps', {});
  const pending = { boot: steps.boot === true, power: steps.power === true, link: ['sfp0', 'sfp1'].includes(steps.link) ? steps.link : '' };
  function step(id, value) {
    if (pending[id] === value) return;
    pending[id] = value;
    L.write('caseSteps', pending);
    if (!seen.has(id)) L.emit('case-change', { id });
  }
  L.on('post', e => {
    if (!e.ok && e.reason === 'config') step('boot', true);
  });
  L.on('power', e => {
    if (!e.on) {
      step('link', '');
      if (e.reason === 'forced') step('power', true);
    }
  });
  L.on('failover', e => step('link', e.to));
  const stored = L.read('cases', []);
  const seen = new Set(Array.isArray(stored) ? stored.filter(id => cases.some(c => c.id === id)) : []);

  for (const c of cases) {
    L.on(c.event, e => {
      if (seen.has(c.id) || !c.matches(e)) return;
      seen.add(c.id);
      L.write('cases', [...seen]);
      L.emit('case-change', { id: c.id });
    });
  }

  L.caseReport = badge => {
    const c = cases.find(item => item.badge === badge);
    if (!c) return;
    const solved = seen.has(c.id);
    const report = L.el(solved ? 'details' : 'div', '', 'case-report');
    report.dataset.case = c.id;
    if (!solved) {
      report.append(L.el('b', 'Unlock field report: '), c.hint());
      return report;
    }
    const link = L.el('a', 'Source: pxe-server README (Russian) ↗');
    link.href = source + c.lines;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    report.append(
      L.el('summary', `Field report: ${c.title}`),
      L.el('p', `Simulation: ${c.lab}`),
      L.el('p', `PXE lab: ${c.field}`),
      L.el('p', c.lesson, 'case-lesson'),
      link
    );
    return report;
  };
})();
