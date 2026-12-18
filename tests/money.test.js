const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../js/money.js');

test('currency exponent comes from the currency, not a hardcoded 100', () => {
  assert.equal(money.currencyExponent('MAD'), 2);
  assert.equal(money.currencyExponent('EUR'), 2);
  assert.equal(money.currencyExponent('JPY'), 0);
  assert.equal(money.currencyExponent('KWD'), 3);
  assert.equal(money.currencyExponent('MAD'), 2, 'cached lookups stay correct');
});

test('formatMoney respects the currency exponent', () => {
  assert.match(money.formatMoney(1000, 'JPY', 'en'), /1,000/);
  assert.match(money.formatMoney(1500, 'KWD', 'en'), /1\.500/);
  assert.match(money.formatMoney(6500, 'MAD', 'en'), /65\.00/);
});

test('Arabic keeps Latin digits so prices stay readable in RTL', () => {
  const text = money.formatMoney(6500, 'MAD', 'ar');
  assert.match(text, /65/);
  assert.ok(!/[\u0660-\u0669]/.test(text), 'no Arabic-Indic digits: ' + text);
});

test('formatMoney still rejects non-integer minor units', () => {
  assert.throws(() => money.formatMoney(12.5, 'MAD', 'en'));
  assert.throws(() => money.formatMoney('100', 'MAD', 'en'));
});

test('parseMoneyInput accepts plain and decimal input', () => {
  assert.deepEqual(money.parseMoneyInput('65', 'MAD'), { ok: true, minor: 6500 });
  assert.deepEqual(money.parseMoneyInput('65.5', 'MAD'), { ok: true, minor: 6550 });
  assert.deepEqual(money.parseMoneyInput('65,50', 'MAD'), { ok: true, minor: 6550 });
  assert.deepEqual(money.parseMoneyInput(' 1.234,50 ', 'EUR'), { ok: true, minor: 123450 });
  assert.deepEqual(money.parseMoneyInput('1000', 'JPY'), { ok: true, minor: 1000 });
  assert.deepEqual(money.parseMoneyInput('1.5', 'KWD'), { ok: true, minor: 1500 });
});

test('parseMoneyInput rejects what it cannot read', () => {
  assert.equal(money.parseMoneyInput('', 'MAD').ok, false);
  assert.equal(money.parseMoneyInput('abc', 'MAD').ok, false);
  assert.equal(money.parseMoneyInput('65.555', 'MAD').error, 'too-many-decimals');
  assert.equal(money.parseMoneyInput('-5', 'MAD').ok, false);
});

test('moneyInputValue round-trips through parseMoneyInput', () => {
  for (const minor of [0, 5, 100, 6550, 123456789]) {
    const text = money.moneyInputValue(minor, 'MAD');
    assert.equal(money.parseMoneyInput(text, 'MAD').minor, minor);
  }
  assert.equal(money.moneyInputValue(1000, 'JPY'), '1000');
});
