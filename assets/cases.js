(() => {
  'use strict';

  const L = window.lab;
  const source = 'https://github.com/CosmDandy/pxe-server/blob/52fa6198ef09082817a72a6cdc4ecde26d8ad296/README.md#';
  const cases = [
    {
      id: 'boot',
      event: 'post',
      matches: e => e.ok && pending.boot,
      hint: 'Recover a failed boot configuration',
      title: 'Where did boot stop?',
      lab: 'Your boot attempt stopped at POST with a configuration error. The simulator never reached the network loader.',
      field: 'In the PXE lab, iPXE started but kept loading itself. Its second DHCP request got the same loader as the firmware. Checking DHCP option 175 let the server send iPXE the menu script instead.',
      lesson: 'Identify the last successful step. Check firmware settings before POST completes; investigate DHCP replies if the loader repeats.',
      lines: 'L195-L198'
    },
    {
      id: 'link',
      event: 'link-check',
      matches: e => pending.link === e.port && L.net.active() === e.port && L.host().running,
      hint: 'Inspect the new active link after failover',
      title: 'A link light is not a traffic test',
      lab: 'Your simulated bond switched to another port. That confirms a change of path, not delivery to the far end.',
      field: 'After a USB Ethernet adapter was reconnected, the PXE bridge showed link but passed no traffic. Restarting the VM restored forwarding. The documented check was an ARP probe from the VM to the host.',
      lesson: 'After failover, test a known peer over the new path before declaring recovery.',
      lines: 'L184-L187'
    },
    {
      id: 'power',
      event: 'power',
      matches: e => pending.power && !e.on && e.reason === 'button',
      hint: 'Compare forced and graceful shutdowns',
      title: 'Can the server wake again?',
      lab: 'You followed a forced shutdown with a clean one. The simulator does not test Wake-on-LAN.',
      field: 'On the PXE bench, a hard power-off left the network card unable to hear a wake packet. A clean ACPI shutdown allowed it to listen. The PowerEdge T30 also needed a BIOS update.',
      lesson: 'When remote wake matters, test it after the same shutdown method you plan to use.',
      lines: 'L189-L193'
    }
  ];

  const steps = L.read('caseSteps', {});
  const pending = { boot: steps.boot === true, power: steps.power === true, link: ['sfp0', 'sfp1'].includes(steps.link) ? steps.link : '' };
  L.on('post', e => {
    if (!e.ok && e.reason === 'config') {
      pending.boot = true;
      L.write('caseSteps', pending);
    }
  });
  L.on('power', e => {
    if (!e.on) {
      pending.link = '';
      if (e.reason === 'forced') pending.power = true;
      L.write('caseSteps', pending);
    }
  });
  L.on('failover', e => { pending.link = e.to; L.write('caseSteps', pending); });
  const stored = L.read('cases', []);
  const seen = new Set(Array.isArray(stored) ? stored.filter(id => cases.some(c => c.id === id)) : []);

  for (const c of cases) {
    L.on(c.event, e => {
      if (seen.has(c.id) || !c.matches(e)) return;
      seen.add(c.id);
      L.write('cases', [...seen]);
      if (L.active() === 'cases') L.refresh();
    });
  }

  L.panel('cases', 'Field notes', root => {
    root.append(
      L.el('h3', `Field notes · ${seen.size}/${cases.length}`),
      L.el('p', 'Simulator outcomes reveal comparisons with documented work on CosmDandy’s PXE server. These are parallels, not incident reenactments.')
    );
    for (const c of cases) {
      if (!seen.has(c.id)) {
        root.append(L.el('p', `${c.hint} · Not observed yet`, 'lab-card'));
        continue;
      }
      const card = L.el('article', '', 'lab-card');
      const link = L.el('a', 'Source: pxe-server README (Russian) ↗', 'lab-ok');
      link.href = source + c.lines;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      card.append(
        L.el('h4', c.title),
        L.el('p', `Simulation: ${c.lab}`),
        L.el('p', `Field report: ${c.field}`),
        L.el('p', c.lesson, 'lab-ok'),
        link
      );
      root.append(card);
    }
  });
})();
