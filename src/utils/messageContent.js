// Prédicat unique : « ce message porte quelque chose et doit être proposé à la
// suppression ». Les deux scans (MP/groupe et serveur) utilisaient avant deux
// copies divergentes de cette règle : le scan serveur connaissait les snapshots,
// le scan groupe non, d'où les messages transférés invisibles au nettoyage.
//
// Forme des compteurs : main.cjs:343-361 renvoie des NOMBRES pour attachments,
// embeds, sticker_items et message_snapshots, et un objet (ou null) pour
// message_reference. Ne pas confondre avec les messages du Data Package, où
// `attachments` est une LISTE — ce prédicat n'est valide que sur un LiveMessage.
export function hasDeletableContent(msg) {
  if (!msg) return false;
  return (
    (typeof msg.content === 'string' && msg.content.trim().length > 0) ||
    (msg.attachments || 0) > 0 ||
    (msg.embeds || 0) > 0 ||
    (msg.sticker_items || 0) > 0 ||
    (msg.message_snapshots || 0) > 0 ||
    Boolean(msg.message_reference)
  );
}
