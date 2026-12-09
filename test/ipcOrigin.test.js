// Verrou anti-regression — SEC-01 : origine des messages IPC.
// Un renderer distant (discord.com, page tiers, iframe) ne doit pas pouvoir
// appeler un handler privilegie, meme si un pont IPC lui etait expose un jour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { estOrigineIPCAutorisee, handleOrigineVerifiee } = require('../electron/ipcOrigin.cjs');
const MAIN = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function event(url) {
  return { senderFrame: url === null ? null : { url } };
}

test('SEC-01 : seule la page locale file: sans hote est autorisee', () => {
  assert.equal(estOrigineIPCAutorisee(event('file:///C:/app/index.html')), true);
  assert.equal(estOrigineIPCAutorisee(event('file:///C:/app/resources/app.asar/index.html')), true);
});

test('SEC-01 : les origines distantes et les connexions UNC sont refusees', () => {
  assert.equal(estOrigineIPCAutorisee(event('https://discord.com/login')), false);
  assert.equal(estOrigineIPCAutorisee(event('https://evil.example/')), false);
  assert.equal(estOrigineIPCAutorisee(event('file://serveur/partage/index.html')), false);
  assert.equal(estOrigineIPCAutorisee(event('javascript:alert(1)')), false);
});

test('SEC-01 : une frame absente ou malforme est refusee', () => {
  assert.equal(estOrigineIPCAutorisee(event(null)), false);
  assert.equal(estOrigineIPCAutorisee(event('')), false);
  assert.equal(estOrigineIPCAutorisee(event('%%%')), false);
  assert.equal(estOrigineIPCAutorisee(undefined), false);
});

test('SEC-01 : le wrapper bloque l appel avant le listener', () => {
  const appels = [];
  const ipcMain = {
    handle(channel, listener) {
      appels.push({ channel, listener });
    },
  };
  handleOrigineVerifiee(ipcMain, 'tokens:get', () => ({ success: true, tokens: ['secret'] }));
  assert.equal(appels.length, 1);
  assert.equal(appels[0].channel, 'tokens:get');
  assert.deepEqual(appels[0].listener(event('https://evil.example/')), {
    success: false, error: 'Origine IPC non autorisée',
  });
  assert.deepEqual(appels[0].listener(event('file:///C:/app/index.html')), {
    success: true, tokens: ['secret'],
  });
});

test('SEC-01 : main.cjs enveloppe TOUS les handlers IPC', () => {
  assert.match(MAIN, /ipcMain\.handle = \(channel, listener\) => handleOrigineVerifiee/);
  assert.match(MAIN, /ipcMain\.on = \(channel, listener\) => handleOrigineVerifiee/);
  assert.match(MAIN, /require\('\.\/ipcOrigin\.cjs'\)/);
});

test('SEC-02 : les fuses durcissant le build sont actives', () => {
  const fuses = PKG.build.electronFuses;
  assert.equal(fuses.enableEmbeddedAsarIntegrityValidation, true);
  assert.equal(fuses.onlyLoadAppFromAsar, true);
  assert.equal(fuses.enableNodeCliInspectArguments, false);
  assert.equal(fuses.enableNodeOptionsEnvironmentVariable, false);
  assert.equal(fuses.runAsNode, false);
});

test('SEC-03 : DevTools refuses dans le build package', () => {
  assert.match(MAIN, /app:toggleDevTools[^\n]*app\.isPackaged \? false/);
});
