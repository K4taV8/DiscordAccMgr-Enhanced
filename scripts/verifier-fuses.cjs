'use strict';

// Verification des fuses sur le build PACKAGE.
// Sous Windows, @electron/fuses ne cree PAS de fichier `.fuses` : il retourne
// les octets du wire directement dans l'executable. Ce script lit le wire avec
// `getCurrentFuseWire` et echoue si un fuse de securite n'est pas dans l'etat
// attendu. Il_complete `verify:asar` (qui verifie l'archive, pas le binaire).
//
// Usage : npm run verify:fuses
// Chemin par defaut : DAME-VERSION-PORTABLE/Discord Account Manager.exe

const { existsSync } = require('node:fs');
const path = require('node:path');
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');

const exe = process.argv[2] || path.join(
  __dirname, '..', 'DAME-VERSION-PORTABLE', 'Discord Account Manager.exe',
);
if (!existsSync(exe)) {
  console.error(`Binaire introuvable : ${exe}`);
  process.exit(1);
}

// Le wire stocke des octets ASCII '0' (48) ou '1' (49).
const DESIRE = {
  [FuseV1Options.RunAsNode]: 48,                              // desactive
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: 48,   // desactive
  [FuseV1Options.EnableNodeCliInspectArguments]: 48,          // desactive
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: 49,  // actif
  [FuseV1Options.OnlyLoadAppFromAsar]: 49,                    // actif
};

(async () => {
  const wire = await getCurrentFuseWire(exe);
  let echecs = 0;
  for (const [fuse, valeur] of Object.entries(DESIRE)) {
    const reel = wire[fuse];
    const nom = FuseV1Options[fuse];
    const ok = reel === valeur;
    if (!ok) echecs += 1;
    console.log(`  ${ok ? 'ok  ' : 'ECHEC'} ${nom} = ${reel === 48 ? '0' : reel === 49 ? '1' : reel} (attendu ${valeur === 48 ? '0' : '1'})`);
  }
  if (echecs) {
    console.error(`${echecs} fuse(s) non conforme(s) dans ${exe}`);
    process.exit(1);
  }
  console.log(`OK — fuses verifies dans ${exe}`);
})().catch((error) => {
  console.error(`Lecture des fuses impossible : ${error.message}`);
  process.exit(1);
});
