// Reel login UI, restyled by the 31.0 consolidated system: quiet auth card
// on a deep-green lock screen, waves unpainted, eye toggle, forgot/switch
// lines, lock screen match. No fake social buttons: no social sign-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');
const i18n = require('../js/i18n.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css');
const admin = read('js/admin.js');

test('reel login: auth card and lock rules ship in CSS (31.0 system)', () => {
  assert.match(css, /--green-deep:#0F2B1E/);
  assert.match(css, /\.auth-waves\{display:none\}/);
  assert.match(css, /\.lock-screen\{[^}]*radial-gradient\(120% 90% at 50% 0%,#1F4D37,#0D1712 72%\)/);
  assert.match(css, /\.lock-card,\.auth-card\{[^}]*background:var\(--card\);border-radius:28px/);
  assert.match(css, /\.auth-logo\{[^}]*background:var\(--green-deep\);color:var\(--amber\)/);
  assert.match(css, /\.auth-input\{padding-inline-end:52px\}/);
  assert.match(css, /\.auth-primary\{width:100%;min-height:54px\}/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.ok(!/#5046e5|#0a1160|#f2a7d8/i.test(css), 'royal-blue reel palette removed');
});

test('reel login: no fake social sign-in, ids and handlers preserved', () => {
  assert.ok(!/continue with|social/i.test(admin.slice(admin.indexOf('function platformAccountCard'),
    admin.indexOf('function platformPublishCard'))), 'no social buttons or copy');
  for (const id of ['platform-name', 'platform-email', 'platform-password',
    'platform-reset-token', 'platform-new-password']) {
    assert.ok(admin.includes("id: '" + id + "'"), id + ' kept');
  }
  for (const call of ['MenuPlatformClient.register', 'MenuPlatformClient.signIn',
    'MenuPlatformClient.requestReset', 'MenuPlatformClient.confirmReset']) {
    assert.ok(admin.includes(call), call + ' kept');
  }
  assert.match(admin, /authWaveHeader\(TT\('Owner console locked'\)/);
  assert.match(admin, /class: 'card console-card lock-card auth-card'/);
});

test('reel login: new strings exact in EN/AR/FR/ES', () => {
  const keys = ['welcomeBack', 'welcomeSub', 'createTitle', 'createSub', 'resetTitle',
    'resetSub', 'forgotPassword', 'newHere', 'alreadyAccount', 'showPassword', 'hidePassword',
    'confirmPassword', 'confirmMismatch'];
  for (const lang of i18n.LOCALES) {
    for (const key of keys) {
      const value = i18n.t(lang, 'admin.platform.' + key);
      assert.ok(value && value !== 'admin.platform.' + key, lang + ' ' + key);
    }
  }
  assert.equal(i18n.t('en', 'admin.platform.welcomeBack'), 'Welcome back');
  assert.notEqual(i18n.t('ar', 'admin.platform.welcomeBack'), 'Welcome back');
});

test('reel login: version pins move together', () => {
  assert.equal(require('../version.json').version, '31.3.0');
  assert.equal(require('../package.json').version, '31.3.0');
});

const NO_CHROME = !chromeBinary();

test('reel login: modes, eye and forgot work in a browser at 390', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/admin.html?lang=en#platform', 500);
    const first = await page.waitFor(`(() => {
      const card = document.querySelector('.auth-card');
      const email = document.getElementById('platform-email');
      if (!card || !email) return null;
      return { visible: !!(card.offsetWidth && card.offsetHeight),
        panelActive: document.querySelector('#panel-platform').classList.contains('is-active'),
        title: card.querySelector('.auth-title').textContent,
        mode: card.dataset.authMode,
        waves: card.querySelectorAll('.auth-wave').length,
        wavesDisplay: getComputedStyle(card.querySelector('.auth-waves')).display,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        primary: card.querySelector('.auth-primary').textContent,
        intro: !!card.querySelector('.auth-intro') };
    })()`, 6000);
    assert.ok(first, 'auth card rendered');
    assert.ok(first.visible && first.panelActive, 'auth card is visible, not computed while hidden');
    assert.equal(first.title, 'Welcome back');
    assert.equal(first.mode, 'signin');
    assert.ok(first.waves >= 4, 'layered wave markup present');
    assert.equal(first.wavesDisplay, 'none', 'waves are not painted in 31.0');
    assert.ok(first.overflow <= 0, 'no horizontal overflow at 390');
    assert.equal(first.intro, true, 'entrance reveal plays on first render');

    const eye = await page.evaluate(`(() => {
      const input = document.getElementById('platform-password');
      const btn = document.querySelector('.auth-eye');
      const before = input.type;
      btn.click();
      const shown = { type: input.type, pressed: btn.getAttribute('aria-pressed'),
        label: btn.getAttribute('aria-label') };
      btn.click();
      return { before, shown, after: input.type };
    })()`);
    assert.equal(eye.before, 'password');
    assert.equal(eye.shown.type, 'text');
    assert.equal(eye.shown.pressed, 'true');
    assert.equal(eye.shown.label, 'Hide password');
    assert.equal(eye.after, 'password');

    await page.evaluate(`document.querySelector('.auth-forgot .auth-link').click()`);
    const reset = await page.waitFor(`(() => {
      const card = document.querySelector('.auth-card');
      if (!card || card.dataset.authMode !== 'reset') return null;
      return { visible: !!(card.offsetWidth && card.offsetHeight),
        panelActive: document.querySelector('#panel-platform').classList.contains('is-active'),
        title: card.querySelector('.auth-title').textContent,
        token: !!document.getElementById('platform-reset-token') };
    })()`, 4000);
    assert.equal(reset.title, 'Reset your password');
    assert.equal(reset.token, true);

    await page.evaluate(`document.querySelector('.auth-switch .auth-link').click()`);
    await page.waitFor(`document.querySelector('.auth-card')?.dataset.authMode === 'signin'`, 4000);
    await page.evaluate(`document.querySelector('.auth-switch .auth-link').click()`);
    const register = await page.waitFor(`(() => {
      const card = document.querySelector('.auth-card');
      if (!card || card.dataset.authMode !== 'register'
        || card.querySelector('.auth-title').textContent !== 'Create Something New') return null;
      return { visible: !!(card.offsetWidth && card.offsetHeight),
        panelActive: document.querySelector('#panel-platform').classList.contains('is-active'),
        title: card.querySelector('.auth-title').textContent,
        name: !!document.getElementById('platform-name') };
    })()`, 4000);
    assert.equal(register.title, 'Create Something New');
    assert.equal(register.name, true);

    const morph = await page.evaluate(`(() => {
      document.getElementById('platform-email').value = 'owner@example.com';
      document.getElementById('platform-password').value = 'secret123';
      document.getElementById('platform-confirm-password').value = 'different1';
      document.querySelector('.auth-primary').click();
      const err = document.querySelector('.auth-inline-error');
      return { error: err.textContent, errorHidden: err.hidden,
        mode: document.querySelector('.auth-card').dataset.authMode,
        email: document.getElementById('platform-email').value };
    })()`);
    assert.equal(morph.error, 'Passwords do not match.');
    assert.equal(morph.errorHidden, false);
    assert.equal(morph.mode, 'register', 'mismatch stays in register, no API call');
    assert.equal(morph.email, 'owner@example.com', 'typed email survives');

    await page.evaluate(`document.querySelector('.auth-back').click()`);
    const back = await page.waitFor(`(() => {
      const card = document.querySelector('.auth-card');
      if (!card || card.dataset.authMode !== 'signin'
        || card.querySelector('.auth-title').textContent !== 'Welcome back') return null;
      return { email: document.getElementById('platform-email').value,
        password: document.getElementById('platform-password').value,
        title: card.querySelector('.auth-title').textContent };
    })()`, 4000);
    assert.equal(back.email, 'owner@example.com', 'email survives morph back');
    assert.equal(back.password, 'secret123', 'password survives morph back');
    assert.equal(back.title, 'Welcome back');
  } finally {
    await page.close();
    await server.close();
  }
});

test('reel login: Arabic RTL and the lock screen match', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await page.goto(server.origin + '/admin.html?lang=ar#platform', 1800);
    const ar = await page.waitFor(`(() => {
      const card = document.querySelector('.auth-card');
      if (!card) return null;
      const eye = card.querySelector('.auth-eye').getBoundingClientRect();
      const input = document.getElementById('platform-password').getBoundingClientRect();
      return { dir: document.documentElement.dir,
        title: card.querySelector('.auth-title').textContent,
        eyeAtInlineEnd: eye.left < input.left + input.width / 2 };
    })()`, 6000);
    assert.equal(ar.dir, 'rtl');
    assert.equal(ar.title, 'مرحباً بعودتك');
    assert.equal(ar.eyeAtInlineEnd, true, 'eye mirrors to the inline end in RTL');

    await page.evaluate(`(() => {
      const created = window.MenuPin.createRecord('1234');
      localStorage.setItem('menu.v1.pin',
        JSON.stringify({ schemaVersion: 1, value: created.record }));
      return created.ok;
    })()`);
    await page.goto(server.origin + '/admin.html?lang=en', 1800);
    const lock = await page.waitFor(`(() => {
      const card = document.querySelector('.lock-card.auth-card');
      if (!card) return null;
      return { waves: card.querySelectorAll('.auth-wave').length,
        wavesDisplay: getComputedStyle(card.querySelector('.auth-waves')).display,
        sheet: !!card.querySelector('.auth-sheet'),
        pin: !!card.querySelector('.lock-pin.auth-input'),
        staff: card.textContent.includes('Continue as staff') };
    })()`, 6000);
    assert.ok(lock.waves >= 4);
    assert.equal(lock.wavesDisplay, 'none', 'lock waves are not painted in 31.0');
    assert.equal(lock.sheet, true);
    assert.equal(lock.pin, true);
    assert.equal(lock.staff, true);
  } finally {
    await page.close();
    await server.close();
  }
});
