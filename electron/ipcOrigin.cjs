'use strict';

// SEC-01 : verification de l'origine des messages IPC. Tous les handlers du
// main process sont enveloppes par `handleOrigneVerifiee` : un contenu distant
// (fenetre de login discord.com, page tiers, iframe) ne peut pas invoquer une
// operation privilegiee meme si un pont IPC etait ajoute par la suite.
//
// La fenetre principale charge UNIQUEMENT `index.html` via `file:` sans hote
// (main.cjs:176, garde `estNavigationApp` sur will-navigate/will-redirect).
// Seules les URL `file:` sans hote sont donc autorisees. Les evenements sans
// frame (emissions internes, tests) sont refusee par defaut : plus sur est le
// defaut, moins il y a de surface.
function estOrigineIPCAutorisee(event) {
  try {
    const url = event?.senderFrame?.url;
    if (typeof url !== 'string' || url === '') return false;
    const parsed = new URL(url);
    return parsed.protocol === 'file:' && !parsed.host;
  } catch {
    return false;
  }
}

function handleOrigineVerifiee(ipcMain, channel, listener) {
  return ipcMain.handle(channel, (event, ...args) => {
    if (!estOrigineIPCAutorisee(event)) {
      return { success: false, error: 'Origine IPC non autorisée' };
    }
    return listener(event, ...args);
  });
}

module.exports = { estOrigineIPCAutorisee, handleOrigineVerifiee };
