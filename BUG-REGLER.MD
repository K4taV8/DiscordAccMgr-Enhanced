# BUG-REGLER.MD

> Journal des bugs corrigés. Le bloc **« À copier-coller »** est prêt tel quel pour les notes de release GitHub.
> Un bloc par version, puis une fiche technique par bug. Langue du rapport : français ; code et identifiants en version originale.

---

## v1.5.7

### ✅ À copier-coller — Release GitHub

**🇫🇷 Corrections de bugs**

- **Messages transférés (Forward) ignorés par le nettoyage** — dans un groupe, les messages transférés n'étaient pas retenus par le scan et restaient donc en place après un nettoyage, alors qu'ils étaient bien traités en MP et sur serveur. Correction : les scans MP/groupe et serveur partagent désormais le même prédicat de détection, qui reconnaît les snapshots (`message_snapshots`), les références de transfert (`message_reference`), les stickers, les embeds et les pièces jointes. Aucun changement de comportement pour les autres messages.

**🇬🇧 Bug fixes**

- **Forwarded messages were missed by cleanup** — inside a group, forwarded messages were not picked up by the scan and were therefore left in place after a cleanup, while DMs and servers handled them. Fix: DM/group and server scans now share a single detection predicate that recognises snapshots (`message_snapshots`), forward references (`message_reference`), stickers, embeds and attachments. No behaviour change for other messages.

---

### Fiches techniques

#### [BUG-FWD-001] Messages transférés non détectés, donc non supprimés

| Champ | Valeur |
|---|---|
| Type | Fonctionnel / Logique métier |
| Certitude | **CERTAIN** |
| Vérification | **EXÉCUTÉ** (test rouge → vert) |
| Gravité | **HAUTE** (fonction majeure de nettoyage incomplète, sans perte de données) |

**Symptôme.** Après un nettoyage de groupe, les messages transférés via Discord Forward restent présents. Le compteur annonce un nettoyage terminé (`done`) alors qu'aucun `DELETE` n'a été émis pour ces messages.

**Conditions de déclenchement.**
1. Transférer un message Discord dans un groupe (sans texte d'accompagnement).
2. Lancer « Nettoyer » → « Messages » sur ce groupe.
3. Constater que le message transféré subsiste.

**Périmètre confirmé (utilisateur).** Bug observé dans le **nettoyage live** (MP, groupe, serveur), pas dans la vue Data Package. Le candidat POSSIBLE sur `isSystemNotification` est donc **écarté** : conformément à la règle « un candidat abandonné n'apparaît pas dans le registre », il ne figure pas dans ce fichier et aucune correction n'a été appliquée de ce côté.

**Forme du message côté API** (documentation Discord, confirmée par `main.cjs:343-361`) :
`content: ""`, `attachments: []`, `embeds: []`, `message_reference.type = 1` (FORWARD), `message_snapshots: [{ message: { content, attachments, embeds } }]`. Le texte et les pièces jointes vivent **dans le snapshot**, pas au niveau racine.

**Cause racine.** Deux copies divergentes du prédicat « ce message porte du contenu » :
- `src/utils/serverMessageDeleter.js:81-86` incluait `message_snapshots`, `message_reference` et `sticker_items` → serveur correct ;
- `src/utils/messageDeleter.js:141-145` (branche `isGroup`) ne testait que `content`, `attachments`, `embeds` → un forward, vide sur ces trois champs, était écarté du lot à supprimer.

Le chemin MP (`isGroup: false`) utilisait `msg.isDeletable` (auteur) et n'était pas affecté — d'où un bug limité aux groupes, ce qui explique qu'il soit passé inaperçu.

Preuve avant correction :
```js
return (
  (typeof msg.content === 'string' && msg.content.trim().length > 0) ||
  (msg.attachments || 0) > 0 ||
  (msg.embeds || 0) > 0
);
```

**Réfutation tentée.**
- *Le main process ne transmettrait pas les snapshots* → écarté : `electron/main.cjs:351-352` mappe explicitement `message_snapshots` et `message_reference`.
- *Le filtre de types système exclurait les forwards* → écarté : un forward est `type: 0` (DEFAULT), et `isDeletableMessageType(0) === true` (`src/utils/messageDeleter.js:17-20`).
- *Le `DELETE` échouerait sur un forward* → écarté : la suppression est par identifiant (`deleteGroupMessage`), indépendante du contenu ; le test montre qu'aucun appel n'était même émis.

**Correction.** Extraction d'un prédicat unique `hasDeletableContent()` dans `src/utils/messageContent.js`, utilisé par les deux scans. Comportement serveur strictement conservé (les six portes de contenu sont identiques), divergence supprimée.

**Fichiers modifiés / ajoutés.**
- `src/utils/messageContent.js` *(ajout)*
- `src/utils/messageDeleter.js` *(import + branche groupe)*
- `src/utils/serverMessageDeleter.js` *(import + appel)*
- `test/forwardedMessages.test.js` *(ajout, 5 tests)*

**Test de non-régression.** `test/forwardedMessages.test.js` : forward détecté en groupe, en MP et sur serveur ; chaque porte de contenu vérifiée ; un message réellement vide reste exclu ; verrou textuel garantissant que les deux scans partagent le prédicat.

**Vérification exécutée.**
```
node --test test/forwardedMessages.test.js   →  5 pass, 0 fail  (avant correction : 1 pass, 1 fail)
npm test                                     →  607 tests, 605 pass, 0 fail, 2 skipped
npm run typecheck                            →  OK
```

**Risque de régression de la correction.** **Faible** — zone touchée : détection des messages à supprimer uniquement. Le prédicat partagé est un sur-ensemble contrôlé de l'ancien ; les tests existants de suppression, de reprise et de rate-limit passent sans modification.

---

### Registre

| ID | Titre | Gravité | Certitude | Vérification |
|---|---|---|---|---|
| BUG-FWD-001 | Messages transférés non détectés, donc non supprimés | HAUTE | CERTAIN | EXÉCUTÉ |

---

## Correctifs de sécurité appliqués (audit du 2026-12-08)

Tous les correctifs P1 et les garde-fous P2 applicables sans infrastructure CI ont été appliqués et vérifiés.

| ID | Correctif | Fichiers | Vérification |
|---|---|---|---|
| SEC-01 | **Origine IPC vérifiée** : tous les `ipcMain.handle`/`ipcMain.on` passent par un garde qui refuse toute origine autre que `file:` sans hôte | `electron/ipcOrigin.cjs` (ajout), `electron/main.cjs` | `test/ipcOrigin.test.js` — 7 tests, dont refus de `https://`, `file://host/`, frame absente |
| SEC-02 | **Fuses Electron activés** : `runAsNode`, `nodeOptions`, `inspect` désactivés ; intégrité ASAR et `OnlyLoadAppFromAsar` activés | `package.json` (`build.electronFuses`), `scripts/verifier-fuses.cjs` (ajout) | `npm run verify:fuses` — 5 fuses conformes lus dans le binaire ; `npm run verify:asar` — OK |
| SEC-03 | **DevTools refusés en production** : F12 ne répond plus dans le build packagé | `electron/main.cjs` | `test/ipcOrigin.test.js` + `test/mainRobustness.test.js` |
| SEC-04 | **Dépendances de production mises à jour** : `npm audit --omit=dev` = 0 vulnérabilité (ws 8.21.3 → 8.23.1, tar, cross-spawn mis à jour) | `package-lock.json` | `npm run audit:securite` — 0 avis prod, 0 secret |
| SEC-05 | **Garde-fou d'audit reproductible** : `npm run audit:securite` combine audit production et scan de secrets sur les fichiers suivis (hors fixtures de test) | `scripts/audit-securite.cjs` (ajout), `package.json` | Testé avec un jeton synthétique injecté dans une copie temporaire : blocage confirmé |

### Bloc à copier-coller — Release GitHub (sécurité)

**🇫🇷 Sécurité**

- **Origine IPC vérifiée** : tout message IPC dont l'origine n'est pas la page locale de l'application est désormais refusé.
- **Fuses Electron activés** : intégrité de l'archive ASAR et chargement exclusif depuis l'ASAR ; exécution en mode Node, variables `NODE_OPTIONS` et arguments d'inspection désactivés dans le binaire distribué.
- **DevTools désactivés en production** (F12 ne répond que en développement).
- **Dépendances de production à jour** : `npm audit --omit=dev` ne signale aucune vulnérabilité.
- **Contrôle d'audit reproductible** : `npm run audit:securite` vérifie l'audit de production et l'absence de secrets versionnés.

**🇬🇧 Security**

- **IPC origin validation**: any IPC message not coming from the app's local page is now rejected.
- **Electron fuses enabled**: ASAR integrity validation and ASAR-only code loading; Node execution, `NODE_OPTIONS` and inspection arguments disabled in the shipped binary.
- **DevTools disabled in production** (F12 only works in development).
- **Production dependencies updated**: `npm audit --omit=dev` reports zero vulnerabilities.
- **Reproducible audit gate**: `npm run audit:securite` checks production advisories and versioned secrets.
