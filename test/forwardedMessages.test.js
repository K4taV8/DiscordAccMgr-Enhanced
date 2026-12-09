// Verrou anti-regression — messages transférés (Discord Forward).
//
// Un message transféré a, cote API Discord :
//   content: ""            (le texte est dans message_snapshots[].message.content)
//   attachments: []        (les pieces jointes sont dans le snapshot)
//   embeds: []
//   message_reference.type = 1 (FORWARD)
//   message_snapshots: [ { message: {...} } ]
//
// main.cjs:343-361 expose deja `message_snapshots` (compteur) et
// `message_reference`. Le filtre de detection doit donc les prendre en compte,
// sinon le message est invisible au nettoyage et n'est jamais supprime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deleteDMMessages } from '../src/utils/messageDeleter.js';
import { hasDeletableContent } from '../src/utils/messageContent.js';
import { scanSegment } from '../src/utils/serverMessageDeleter.js';

function makeDocument() {
  const bodyChildren = [];
  const document = {
    createElement() {
      return {
        className: '', textContent: '', style: {}, disabled: false,
        appendChild() {}, addEventListener() {},
        remove() { this.removed = true; },
      };
    },
    getElementById() { return null; },
    body: { appendChild(el) { bodyChildren.push(el); } },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return { document, bodyChildren };
}

async function withDocument(fn) {
  const saved = globalThis.document;
  const { document } = makeDocument();
  globalThis.document = document;
  try { return await fn(); }
  finally { globalThis.document = saved; }
}

// Payload tel que le produit fetchChannelMessagesRest (main.cjs:343-361).
const forwarded = {
  id: 'fwd1',
  content: '',
  author: { id: 'u1' },
  type: 0,
  attachments: 0,
  embeds: 0,
  sticker_items: 0,
  message_snapshots: 1,
  message_reference: { type: 1, channel_id: 'c0', message_id: 'm0' },
  isDeletable: true,
};

test('FORWARD groupe : le message transféré est bien supprimé', async () => {
  const deleted = [];
  const api = {
    getChannelMessages: async () => ({ success: true, currentUserId: 'u1', messages: [forwarded] }),
    deleteGroupMessage: async (_c, id) => { deleted.push(id); return { success: true }; },
  };
  const status = await withDocument(() => deleteDMMessages({
    channelId: 'c1', username: 'groupe', electronAPI: api, isGroup: true, quiet: true,
  }));
  assert.equal(status, 'done');
  assert.deepEqual(deleted, ['fwd1'], 'le forward doit faire partie des messages à supprimer');
});

test('FORWARD MP : le message transféré est bien supprimé (chemin isDeletable)', async () => {
  const deleted = [];
  const api = {
    getDMMessages: async () => ({ success: true, currentUserId: 'u1', messages: [forwarded] }),
    deleteDMMessage: async (_c, id) => { deleted.push(id); return { success: true }; },
  };
  const status = await withDocument(() => deleteDMMessages({
    channelId: 'c1', username: 'contact', electronAPI: api, quiet: true,
  }));
  assert.equal(status, 'done');
  assert.deepEqual(deleted, ['fwd1']);
});

test('hasDeletableContent : chaque porte de contenu est reconnue', () => {
  assert.equal(hasDeletableContent(forwarded), true, 'snapshot seul');
  assert.equal(hasDeletableContent({ content: 'bonjour' }), true, 'texte');
  assert.equal(hasDeletableContent({ content: '', attachments: 2 }), true, 'pièces jointes');
  assert.equal(hasDeletableContent({ content: '', embeds: 1 }), true, 'embeds');
  assert.equal(hasDeletableContent({ content: '', sticker_items: 1 }), true, 'stickers');
  assert.equal(hasDeletableContent({ content: '', message_reference: { type: 0 } }), true, 'réponse');
  assert.equal(hasDeletableContent({ content: '', message_snapshots: 1 }), true, 'forward seul');
  assert.equal(hasDeletableContent({ content: '', message_snapshots: 0, message_reference: { type: 1 } }), true,
    'forward inter-serveur : snapshot vide, référence présente');
  assert.equal(hasDeletableContent({ content: '   ', attachments: 0, embeds: 0 }), false,
    'un message réellement vide reste exclu');
  assert.equal(hasDeletableContent(null), false);
});

test('FORWARD serveur : le scan détecte le message transféré', async () => {
  const api = {
    getChannelMessages: async () => ({ success: true, currentUserId: 'u1', messages: [forwarded] }),
  };
  const result = await scanSegment({ id: 'c1', name: 'salon' }, 'u1', api, () => false, null, null);
  assert.deepEqual(result.found.map(f => f.msg.id), ['fwd1']);
});

test('les deux scans partagent le même prédicat (plus de divergence)', () => {
  const dm = readFileSync(new URL('../src/utils/messageDeleter.js', import.meta.url), 'utf8');
  const srv = readFileSync(new URL('../src/utils/serverMessageDeleter.js', import.meta.url), 'utf8');
  assert.match(dm, /hasDeletableContent\(/);
  assert.match(srv, /hasDeletableContent\(/);
});
