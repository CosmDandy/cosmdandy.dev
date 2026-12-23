import assert from 'node:assert/strict';

export async function testLab(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  const mobile = width <= 820;
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.setDefaultTimeout(5000);
  const click = selector => page.locator(selector).first().click();
  const button = (parent, name) => page.locator(parent).getByRole('button', { name, exact: true }).click();
  const rear = name => button('#rear', name);
  const part = name => button('#pocket-tools', name);
  const component = name => page.selectOption('#component', name);
  const close = () => page.keyboard.press('Escape');
  const command = async cmd => {
    if (mobile && !await page.locator('#pocket-command').isVisible()) await click('#pocket-terminal');
    const prompt = page.locator(mobile ? '#pocket-command' : '#prompt');
    await prompt.fill(cmd);
    await prompt.press('Enter');
    return page.locator(mobile ? '#pocket-shell pre' : '#log').innerText();
  };
  const manage = async () => {
    if (mobile) {
      await click('#pocket-bmc');
      await part('Logbook');
    } else await click('[data-unit="bmc"]');
    await page.locator('#management[open]').waitFor();
  };
  const ticks = n => page.evaluate(count => {
    for (let i = 0; i < count; i++) lab.emit('tick', { dt: 1, host: lab.host() });
  }, n);
  try {
    await page.addInitScript(() => {
      if (!localStorage['rig-state']) localStorage['rig-state'] = JSON.stringify({ powered: true, visited: true, lid: true });
    });
    await page.goto(url);
    await page.waitForFunction(() => window.lab?.host());
    assert.equal(await page.locator('#lab, #lab-launch, #dock-lab').count(), 0);
    if (mobile) {
      await click('#turn');
      await click('#pocket-rear');
      await click('#rear [data-port=sfp0]');
    } else {
      await click('#rig.ready.on #svc-switch');
      await click('#terminal-min');
      await click('[data-iface="sfp0"]');
    }
    await rear('Unplug patch');
    assert.equal(await page.evaluate(() => lab.net.active()), 'sfp1');
    await rear('Inspect');
    await click('#rear [data-port=sfp1]');
    await rear('Inspect');
    assert.deepEqual(await page.evaluate(() => lab.read('cases', [])), ['link']);
    await click('#rear [data-port=sfp0]');
    await rear('Plug patch');
    await rear('Unplug patch');
    await rear('Inspect');
    await rear('Remove SFP+');
    await rear('Insert SFP+');
    await rear('Clean LC');
    await rear('Plug patch');
    await rear('Inspect');
    await click('#rear [data-port=A]');
    await rear('Unplug AC');
    assert(await page.evaluate(() => lab.host().running && lab.ac() === 1));
    await rear('Connect AC');
    await close();
    if (mobile) await click('#turn');
    else {
      await page.locator('[data-iface="eth0"]').press('Enter');
      await page.locator('#rear [data-port=eth0][aria-pressed=true]').waitFor();
      await close();
      await click('#dock-terminal');
    }
    await click('#scores');
    await click('#awards [data-badge=failover] [data-case=link] summary');
    assert.match(await page.locator('#awards [data-case=link] a').getAttribute('href'), /pxe-server.*README.*#L/);
    await close();
    await manage();
    await button('#management', 'Inventory');
    await page.locator('#management summary').filter({ hasText: 'System event' }).click();
    await page.locator('#management').getByText(/bay 4 retired/).waitFor();
    await close();
    assert.match(await command('cat /proc/mdstat'), /\[UUUU\]/);
    assert.match(await command('mdadm --detail /dev/md0'), /raid5/);
    assert.match(await command('ls -a'), /\.handover/);
    for (const file of ['.handover', '.bash_history', '.bench.ini.old']) await command('cat ' + file);
    await command('nvme smart-log /dev/nvme5n1');
    await command('fru');
    assert.match(await command('journalctl'), /inventory/i);
    const serial = await page.evaluate(() => lab.raid.drive(0).serial);
    const handle = '[data-unit="hdd0"] .bay-handle';
    if (mobile) {
      await click('#inspect');
      await component('NVMe');
      await part(/^Remove bay 0/);
      await part('Fit replacement SSD · bay 0');
      await part(/^Insert bay 0/);
    } else {
      await click(handle);
      await click(handle);
      page.once('dialog', d => d.accept());
      await click('.bay.pulled .drive-body');
      await click(handle);
      await click(handle);
    }
    assert.notEqual(await page.evaluate(() => lab.raid.drive(0).serial), serial);
    await command('mdadm /dev/md0 --add /dev/nvme0n1');
    assert.equal(await page.evaluate(() => lab.raid.state()), 'rebuilding');
    await ticks(31);
    assert.equal(await page.evaluate(() => lab.raid.state()), 'clean');
    if (mobile) {
      await click('#inspect');
      await component('Memory');
      await part('Remove DIMM L0');
    } else {
      const dimm = '[data-dimm="L0"]';
      await click(dimm);
    }
    assert(await page.evaluate(() => lab.hung() && !lab.host().running));
    await manage();
    await button('#management', 'Power cycle');
    await close();
    await page.waitForFunction(() => lab.journal.events().find(e => ['post', 'power'].includes(e.type))?.type === 'post', null, { timeout: 15000 });
    assert(await page.evaluate(() => lab.host().running));
    const badges = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('cd93.badge.')).map(k => k.split('.').pop()));
    for (const id of 'logs rma recovery cable failover optic rebuild hidden backup note'.split(' ')) assert(badges.includes(id), id + ': ' + badges);
    await command('stress-ng --cpu 0 --timeout 120s');
    await ticks(24);
    assert(await page.evaluate(() => lab.machine.throttled()));
    if (mobile) {
      await click('#inspect');
      await click('#inspect');
    } else await click('#lid-on');
    await ticks(20);
    assert(await page.evaluate(() => !lab.machine.throttled() && !!localStorage['cd93.badge.cool']));
    if (!mobile) {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.waitForFunction(() => lab.host().mobile && !lab.host().load);
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction(() => !lab.host().mobile && !lab.host().load);
    } else {
      const setup = async (mode, pxe) => {
        await click('#pocket-bios');
        await page.getByLabel('Boot mode').selectOption(mode);
        await page.getByLabel('PXE', { exact: true }).selectOption(pxe);
        await part('Save');
        await click('#pocket-bmc');
        await part('Power cycle');
      };
      await setup('Legacy', 'Disabled');
      assert(await page.evaluate(() => lab.hung() && !!localStorage['cd93.badge.yesterday']));
      await page.reload();
      await page.waitForFunction(() => window.lab?.host());
      assert(await page.evaluate(() => lab.hung()));
      await click('#pocket-open');
      await setup('UEFI', 'Enabled');
      assert(await page.evaluate(() => lab.host().running && lab.read('cases', []).includes('boot')));
      await click('#inspect');
      await component('NVMe');
      await part(/^Remove bay 0/);
      await part(/^Remove bay 1/);
      await part('Fit replacement SSD · bay 1');
      await page.getByText(/Keep this drive/).waitFor();
      await click('#pocket-bmc');
      await part('Power cycle');
      assert.match(await command('cat .handover'), /Home volume unavailable/);
      assert.match(await command('cat /proc/mdstat'), /inactive/);
    }
    if (mobile) {
      await manage();
      await page.locator('#management summary').filter({ hasText: 'Maintenance' }).click();
      await page.evaluate(() => { localStorage.unrelated = 'keep'; });
      page.once('dialog', d => d.accept());
      await Promise.all([page.waitForEvent('load'), button('#management', 'Factory reset…')]);
      await page.waitForFunction(() => window.lab?.host());
      assert(await page.evaluate(() => lab.raid.state() === 'clean' && localStorage.unrelated === 'keep' && localStorage['cd93.badge.cool'] && !lab.hung()));
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
