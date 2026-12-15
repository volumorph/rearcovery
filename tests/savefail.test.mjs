// Отказ записи в localStorage не должен выглядеть как успех.
// Регрессия: интерфейс писал «Сохранено ✓», а на диске оставался старый блоб.
// Причины отказа в жизни: хранилище заполнено, приватный режим, запрет данных
// сайта расширением или политикой.

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadApp, b64 } from './helpers.mjs';

const KEY = 'pvg.vaults.v1';

async function setupVault(sandbox, doc) {
  doc.el('setup-name').value = 'Тест';
  doc.el('setup-pass').value = 'мастер-пароль';
  doc.el('setup-pass2').value = 'мастер-пароль';
  await sandbox.doSetup();
  assert.ok(sandbox.state.vault, 'хранилище создано');
}

// отложенное сохранение (250 мс) выполняем сразу и даём промисам дойти до конца
function saveNow(sandbox) {
  const timers = [];
  sandbox.setTimeout = (fn) => { timers.push(fn); return 0; };
  return async () => {
    timers.splice(0).forEach((fn) => fn());
    await new Promise((r) => globalThis.setTimeout(r, 20));
  };
}

test('отказ записи: статус не врёт, изменения остаются несохранёнными', async () => {
  const { sandbox, storage, doc } = loadApp({ fastKdf: true });
  await setupVault(sandbox, doc);
  const before = storage.getItem(KEY);
  assert.ok(before, 'после создания в хранилище лежит блоб');

  const realSetItem = storage.setItem.bind(storage);
  storage.setItem = () => { throw new Error('QuotaExceededError'); };

  const runSave = saveNow(sandbox);
  sandbox.state.vault.accounts.push({ id: 'a1', name: 'Почта', password: 'секрет' });
  sandbox.scheduleSave();
  await runSave();

  const status = doc.el('save-status').textContent;
  assert.ok(!status.includes('Сохранено ✓'), 'статус не должен врать: ' + status);
  assert.ok(status.includes('НЕ сохранено'), 'статус обязан сообщить об отказе: ' + status);
  assert.equal(sandbox.state.dirty, true, 'изменения должны считаться несохранёнными');
  assert.equal(storage.getItem(KEY), before, 'на диске остаётся прежний блоб');
  assert.equal(sandbox.state.vault.accounts.length, 1, 'данные не потеряны из памяти');

  // запись снова доступна — следующее сохранение проходит и статус зелёный
  storage.setItem = realSetItem;
  sandbox.scheduleSave();
  await runSave();

  assert.ok(doc.el('save-status').textContent.includes('Сохранено ✓'), 'после восстановления — обычный статус');
  assert.equal(sandbox.state.dirty, false);
  assert.notEqual(storage.getItem(KEY), before, 'новый блоб записан');
});

test('отказ записи при импорте: список не пополняется, ошибка видна', async () => {
  const { sandbox, storage, doc } = loadApp({ fastKdf: true });

  const salt = b64(randomBytes(16));
  const key = await sandbox.deriveKey('пароль', salt, 1000);
  const blob = await sandbox.buildBlobWith({ version: 1, accounts: [] }, key, salt, 1000);

  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  sandbox.applyImport(JSON.stringify(blob), 'backup.json');

  assert.equal(sandbox.state.vaults.length, 0, 'в списке не остаётся того, чего нет в хранилище');
  assert.ok(doc.el('import-err').textContent.includes('Импорт отменён'), 'причина названа');
});
