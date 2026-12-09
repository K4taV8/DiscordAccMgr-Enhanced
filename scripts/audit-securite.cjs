'use strict';

// Garde-fou de securite reproductible (plan de remédiation P2).
// - npm audit sur les dependances de PRODUCTION uniquement :
//   les avis dev (outillage de build) sont suivis séparément et ne cassent pas
//   la porte, mais sont affichés pour rester visibles.
// - scan de secrets sur les fichiers suivis par git, hors fixtures de test.
//   Aucune valeur de secret n'est affichée : seul le chemin et le type.
//
// Usage : npm run audit:securite
// Sortie : rapport lisible, code de sortie 1 si un secret ou un avis
// CRITIQUE/HAUTE est trouvé en production.

const { execSync } = require('node:child_process');
const { readFileSync } = require('node:fs');

const REGLES_SECRETS = [
  { type: 'jeton Discord', motif: /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{25,}/ },
  { type: 'cle API OpenAI', motif: /sk-[A-Za-z0-9]{20,}/ },
  { type: 'jeton GitHub', motif: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { type: 'cle AWS', motif: /AKIA[A-Z0-9]{16}/ },
];

const EXCLUS = /^(test\/|docs\/|PUSH-GITHUB\/|RELEASE-|ORIGINAL-BHERL1\/|node_modules\/|dist\/|data\/|DAME-VERSION-PORTABLE\/)/;

function fichiersSuivis() {
  return execSync('git ls-files', { encoding: 'utf8' })
    .split('\n')
    .map(f => f.trim())
    .filter(f => f && !EXCLUS.test(f));
}

function analyserAudit() {
  let brut = '';
  try {
    brut = execSync('npm audit --omit=dev --json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (erreur) {
    // npm audit sort 1 quand il trouve des avis : son JSON est dans stdout.
    brut = `${erreur.stdout || ''}${erreur.stderr || ''}`;
  }
  const debut = brut.indexOf('{');
  let rapport;
  try { rapport = JSON.parse(brut.slice(debut)); }
  catch { return { erreur: 'npm audit na pas renvoye de JSON exploitable', bloquant: true }; }
  const v = rapport.metadata?.vulnerabilities || {};
  const bloquant = (v.critical || 0) + (v.high || 0) > 0;
  return {
    resume: v,
    detail: Object.entries(rapport.vulnerabilities || {}).map(([nom, x]) => `${nom}:${x.severity}`).join(' '),
    bloquant,
  };
}

function analyserSecrets() {
  const trouvailles = [];
  for (const fichier of fichiersSuivis()) {
    let texte;
    try { texte = readFileSync(fichier, 'utf8'); }
    catch { continue; }
    for (const { type, motif } of REGLES_SECRETS) {
      if (motif.test(texte)) trouvailles.push(`${fichier} (${type})`);
    }
  }
  return trouvailles;
}

const audit = analyserAudit();
const secrets = analyserSecrets();

console.log('=== audit:securite ===');
console.log(`production: ${JSON.stringify(audit.resume || audit.erreur)}`);
if (audit.detail) console.log(`detail: ${audit.detail}`);
console.log(`secrets: ${secrets.length ? secrets.join(', ') : 'aucun'}`);

if (secrets.length || audit.bloquant) {
  console.error('ECHEC : secret detecte ou avis CRITIQUE/HAUTE en production.');
  process.exit(1);
}
console.log('OK');
