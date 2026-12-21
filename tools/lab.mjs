import assert from 'node:assert/strict';

export async function testLab(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  const run = fn => page.evaluate(fn);
  const panel = id => page.evaluate(id => lab.open(id), id);
  const click = name => page.locator('#lab section').first().getByRole('button', { name, exact: true }).first().click();
  const reload = async () => {
    await page.reload();
    await page.waitForFunction(() => window.lab?.host());
  };
  const cycle = async () => {
    await run(() => { lab.power(false, 'bmc'); lab.power(true, 'bmc'); });
    await page.waitForFunction(() => lab.journal.events().find(e => ['post', 'power'].includes(e.type))?.type === 'post');
  };
  try {
    await page.addInitScript(() => { Math.random = () => 0.02; });
    await page.goto(url);
    await page.locator('#lab-launch').click();
    for (const tab of await page.locator('#lab nav button').all()) {
      await tab.click();
      assert(await page.locator('#lab > section').evaluate(s => s.scrollWidth <= s.clientWidth));
    }
    await panel('network');
    await click('Unplug patch');
    assert.equal(await run(() => lab.net.active()), 'sfp1');
    await click('Inspect');
    await click('Plug patch');
    await click('Simulate dirt');
    await click('Inspect');
    await click('Unplug patch');
    await click('Clean LC');
    await click('Plug patch');
    await click('Inspect');
    await page.locator('#lab [data-port=sfp1]').click();
    await click('Inspect');
    assert.deepEqual(await run(() => lab.read('cases', [])), ['link']);
    for (const id of ['A', 'B']) {
      await page.locator(`#lab [data-port=${id}]`).click();
      await click('Unplug AC');
      assert.equal(await run(() => lab.host().powered), id === 'A');
      assert.equal(await run(() => lab.bmc()), id === 'A');
    }
    await click('Connect AC');
    await page.locator('#lab [data-port=A]').click();
    await click('Connect AC');
    await run(() => lab.power(true));
    await cycle();
    await panel('host');
    await run(() => {
      const L = lab;
      if (!L.host().lid) L.part('lid', 0);
      L.part('psu', 1);
      L.inspect('bios');
      L.part('psu', 1);
      L.inspect('os'); L.inspect('bmc');
    });
    assert(!await run(() => localStorage['cd93.badge.verify']));
    await run(() => {
      lab.inspect('bios');
      for (let i = 0; i < 6; i++) lab.part('fan', 0);
      lab.inspect('bmc');
      lab.part('dimm', 'L0');
    });
    assert(await run(() => lab.hung() && !lab.host().running));
    await run(() => lab.part('dimm', 'L0'));
    await cycle();
    assert(!await run(() => localStorage['cd93.badge.recovery']));
    await run(() => lab.part('dimm', 'L0'));
    await cycle();
    assert(await run(() => localStorage['cd93.badge.recovery']));
    await run(() => { lab.power(false, 'forced'); lab.part('dimm', 'L0'); });
    await click('Fit minimum');
    await click('Remove Riser 2');
    await cycle();
    assert(await run(() => lab.machine.training(lab.host()).minimal && lab.discoveries.sample()));
    await run(() => { lab.power(false); lab.part('riser', 2); });
    await click('Fit full set');
    await click('Legacy · PXE off');
    await cycle();
    assert(await run(() => lab.hung()));
    await reload();
    assert(await run(() => lab.hung() && !lab.host().running));
    await panel('host');
    await click('UEFI · PXE on');
    await cycle();
    assert(await run(() => lab.host().running));
    assert.equal(await run(() => lab.read('cases', []).length), 3);
    await panel('files');
    await click('ls -a');
    for (const file of ['.bash_history', '.handover', '.bench.ini.old']) await click(file);
    if (width > 820) {
      const output = await run(() => ['cat /proc/mdstat', 'mdadm --detail /dev/md0', 'cat /proc/net/bonding/bond0', 'cat ~/.handover'].map(cmd => __rig.exec(cmd).map(r => r.t).join('\n')));
      for (const [i, expected] of ['[UUUU]', 'raid5', 'Currently Active Slave', 'next admin'].entries()) assert(output[i].includes(expected), output[i]);
    }
    await run(() => lab.close());
    if (width > 820) await run(() => { __rig.exec('sel'); __rig.exec('dig bmc.cd93.test'); });
    else {
      await page.locator('#pocket-bmc').click();
      for (const name of ['SEL', 'Network', 'Resolve bmc.cd93.test']) await page.locator('#pocket').getByRole('button', { name, exact: true }).click();
    }
    await panel('storage');
    await page.locator('#lab .lab-card').last().getByText('SMART', { exact: true }).click();
    await click('Simulate failure');
    await page.locator('#lab .lab-card').last().getByText('Rebuild here').click();
    assert.equal(await run(() => lab.raid.state()), 'rebuilding');
    await run(() => { for (let i = 0; i < 31; i++) lab.emit('tick', { dt: 1, host: lab.host() }); });
    assert.equal(await run(() => lab.raid.state()), 'clean');
    await click('Pull');
    await click('Fit new SSD');
    await click('Insert');
    await run(() => { lab.part('disk', 1); lab.part('disk', 2); });
    assert(await run(() => lab.hung() && lab.raid.state() === 'failed'));
    await reload();
    assert(await run(() => lab.hung() && lab.host().missing.disk.length === 2 && lab.raid.drive(0).power_on_hours === 0));
    await run(() => { lab.part('disk', 2); lab.part('disk', 1); });
    await cycle();
    await run(() => {
      if (!lab.host().lid) lab.part('lid', 0);
      lab.load(true);
      for (let i = 0; i < 24; i++) lab.emit('tick', { dt: 1, host: lab.host() });
    });
    assert(await run(() => lab.machine.throttled()));
    await run(() => {
      lab.load(false); lab.load(true); lab.part('lid', 0);
      for (let i = 0; i < 20; i++) lab.emit('tick', { dt: 1, host: lab.host() });
    });
    assert(!await run(() => localStorage['cd93.badge.cool']));
    await run(() => {
      for (let j = 0; j < 2; j++) {
        lab.part('lid', 0);
        for (let i = 0; i < 24; i++) lab.emit('tick', { dt: 1, host: lab.host() });
      }
      lab.part('lid', 0); lab.part('sink', 0);
      for (let i = 0; i < 6; i++) lab.emit('tick', { dt: 1, host: lab.host() });
    });
    assert(await run(() => !lab.host().powered && lab.raid.drive(0).unsafe_shutdowns === 1));
    const badges = await run(() => Object.keys(localStorage).filter(k => k.startsWith('cd93.badge.')).map(k => k.split('.').pop()));
    for (const id of 'cycle swap uptime logs rma dns maintenance readonly recovery verify minimal cool cable failover optic rebuild reseat hot wrong yesterday hidden backup note sample rarepost senior'.split(' ')) assert(badges.includes(id), id);
    page.once('dialog', d => d.accept());
    await Promise.all([page.waitForEvent('load'), run(() => { localStorage.unrelated = 'keep'; lab.reset(); })]);
    await page.waitForFunction(() => window.lab?.host());
    assert(await run(() => lab.raid.state() === 'clean' && localStorage.unrelated === 'keep' && localStorage['cd93.badge.cool'] && !lab.hung()));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
