import { ProgressBar } from '../components/ProgressBar.js';
import { escHtml } from './emojiUtils.js';
import { humanDelay, sleep } from './delay.js';
import { scanLimiter, deleteLimiter } from './rateLimiter.js';
import { showNotification } from './ui.js';
import { hasDeletableContent } from './messageContent.js';

// BUG-014 : les messages système (dont les APPELS, type 3) sont refusés à la
// suppression par Discord. `isDeletable` (côté main) ne regarde que l'auteur :
// un appel initié par l'utilisateur y passait donc à tort et polluait les
// échecs. On exclut les types système connus, sans jamais écarter un message
// normal (type absent = non filtré, pour rester compatible).
const SYSTEM_MESSAGE_TYPES = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 21, 22,
  24, 25, 26, 27, 28, 29, 30, 31, 32, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46
]);

export function isDeletableMessageType(type) {
  if (type === undefined || type === null) return true;
  return !SYSTEM_MESSAGE_TYPES.has(Number(type));
}

export async function deleteDMMessages({
  channelId,
  username,
  electronAPI,
  onComplete = () => {},
  isGroup = false,
  oldestFirst = false,
  quiet = false,
  isStopSignal = null
}) {
  let modalOverlay = null;
  let progressBar = null;

  if (!quiet) {
    // BUG-001 : un identifiant par instance. Les modales partageaient
    // `#progressContainer`, donc l etape suivante (reactions) pouvait peindre sa
    // barre dans la modale precedente, encore presente pendant 1 s.
    const uid = `progress-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    modalOverlay = document.createElement('div');
    modalOverlay.className = 'modal-overlay progress-overlay';
    modalOverlay.innerHTML = `
      <div class="modal-content">
        <h2>Suppression des messages ${isGroup ? 'dans' : 'avec'} ${escHtml(username)}</h2>
        <div id="${uid}" data-progress-container>
          <div class="message-counter">
            <span class="js-deleted">0</span> / <span class="js-total">calcul en cours...</span> messages
            <span class="js-eta eta-text"></span>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalOverlay);

    progressBar = new ProgressBar(uid, {
      showCancelButton: true
    });
    progressBar.create();
    progressBar.show();
  }

  let shouldStop = false;
  progressBar?.onCancel(() => {
    shouldStop = true;
    progressBar.setCancelButtonText('Annulation...');
    progressBar.disableCancelButton();
  });

  // BUG-001 : toutes les lectures de compteurs sont limites a CETTE modale.
  const $ = (selector) => (modalOverlay?.querySelector?.(selector) || null);

  const timers = [];
  const clearTimers = () => { timers.forEach(clearTimeout); timers.length = 0; };
  const safeTimeout = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; };

  try {
    let deletedCount = 0;
    let failedCount = 0;
    let totalMessages = 0;
    let lastMessageId = null;
    let hasMore = true;
    let currentUserId = null;
    let deletableMessages = [];

    // CHOIX ASSUMÉ (audit POSSIBLE 4) : contrairement au chemin serveur, le
    // scan MP/groupe n'écrit PAS de checkpoint. Une interruption pendant le scan
    // oblige à rescanner au prochain lancement — aucune suppression partielle
    // n'est perdue, mais le travail de scan n'est pas repris à mi-parcours.
    while (hasMore && !shouldStop && !(isStopSignal?.())) {
      // BUG-014 : un 429 au scan n'abandonne plus la suppression — on respecte
      // Retry-After et on retente (borné), comme pour les suppressions.
      let result = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const release = await scanLimiter.acquire();
        try {
          result = isGroup
            ? await electronAPI.getChannelMessages(channelId, lastMessageId)
            : await electronAPI.getDMMessages(channelId, lastMessageId);
        } finally {
          release();
        }
        if (result.success) break;
        if (result.error === 'Rate limited') {
          await new Promise(resolve => setTimeout(resolve, ((result.retryAfter || 5) * 1000) + 1000));
        } else {
          break;
        }
      }

      if (!result.success) {
        throw new Error(`Impossible de récupérer les messages : ${result.error?.message || String(result.error || 'erreur réseau')} — suppression interrompue, les messages restants sont conservés.`);
      }

      if (!Array.isArray(result.messages) || !result.messages.length) {
        hasMore = false;
        continue;
      }

      if (!currentUserId && result.currentUserId) {
        currentUserId = result.currentUserId;
      }

      // BUG-011 : dans un groupe, sans l'identifiant du compte on ne peut pas
      // savoir quels messages sont les notres ; filtrer avec un uid vide
      // ecarterait toute la page a tort. On refuse plutot que de perdre des
      // messages en silence.
      if (isGroup && !currentUserId) {
        throw new Error('Identifiant de compte indisponible : suppression annulée, aucun message touché.');
      }

      const messages = result.messages;
      const newDeletableMessages = messages.filter(msg => {
        // BUG-014 : jamais un message système (appels, arrivées...) — Discord
        // refuse sa suppression, il ne doit pas être compté « à supprimer ».
        if (!isDeletableMessageType(msg.type)) return false;
        if (isGroup) {
          if (!msg.author || msg.author.id !== currentUserId) return false;
          // BUG-FWD-001 : les messages transférés (Discord Forward) ont content vide
          // et portent leur texte/pièces jointes dans message_snapshots. Le
          // prédicat partagé couvre aussi sticker_items et message_reference,
          // comme le scan serveur — sans quoi le forward reste invisible.
          return hasDeletableContent(msg);
        } else {
          return msg.isDeletable;
        }
      });
      
      deletableMessages.push(...newDeletableMessages);
      totalMessages = deletableMessages.length;
      const totalCountEl = $('.js-total');
      if (totalCountEl) totalCountEl.textContent = totalMessages.toString();
      
      if (messages.length < 100) {
        hasMore = false;
      } else {
        lastMessageId = messages[messages.length - 1].id;
      }
    }

    if (shouldStop || isStopSignal?.()) {
      return 'cancelled';
    }

    if (totalMessages === 0) {
      progressBar?.update(100);
      return 'done';
    }

    if (oldestFirst) {
      deletableMessages.reverse();
    }

    const startedAt = Date.now();
    const etaText = quiet ? null : $('.js-eta');

    for (const message of deletableMessages) {
      if (shouldStop || isStopSignal?.()) break;

      try {
        if (isGroup) {
          let ok = false;
          for (let attempt = 0; attempt < 3; attempt++) {
            const release = await deleteLimiter.acquire();
            let r;
            try { r = await electronAPI.deleteGroupMessage(channelId, message.id); }
            finally { release(); }
            if (r.success) { ok = true; break; }
            if (r.error === 'Rate limited') {
              await new Promise(resolve => setTimeout(resolve, ((r.retryAfter || 5) * 1000) + 1000));
            } else break;
          }
          if (!ok) { failedCount++; continue; }
        } else {
          let ok = false;
          for (let attempt = 0; attempt < 3; attempt++) {
            const release = await deleteLimiter.acquire();
            let r;
            try { r = await electronAPI.deleteDMMessage(channelId, message.id); }
            finally { release(); }
            if (r.success) { ok = true; break; }
            if (r.error === 'Rate limited') {
              await new Promise(resolve => setTimeout(resolve, ((r.retryAfter || 5) * 1000) + 1000));
            } else break;
          }
          if (!ok) { failedCount++; continue; }
        }
        
        deletedCount++;
        const deletedCountEl = $('.js-deleted');
        if (deletedCountEl) deletedCountEl.textContent = deletedCount.toString();
        progressBar?.update((deletedCount / totalMessages) * 100);

        const elapsed = Date.now() - startedAt;
        const perMsg = elapsed / Math.max(1, deletedCount);
        const remainingSec = Math.round((totalMessages - deletedCount) * perMsg / 1000);
        if (etaText && remainingSec > 5 && deletedCount >= 5) {
          const m = Math.floor(remainingSec / 60);
          const s = remainingSec % 60;
          etaText.textContent = m > 0 ? `— restant ${m} min ${s} s` : `— restant ${s} s`;
        }

        await sleep(humanDelay(200));
      } catch (error) {
        console.error('Erreur IPC inattendue :', error);
        failedCount++;
        await new Promise(resolve => setTimeout(resolve, 2500));
      }
    }

    if (!shouldStop && failedCount === 0) {
      progressBar?.update(100);
    }

    if (shouldStop || isStopSignal?.()) return 'cancelled';
    if (failedCount > 0) {
      console.warn(`[DelMessages] ${failedCount}/${totalMessages} suppression(s) échouée(s)`);
      // L'utilisateur doit savoir qu'il reste des messages : sans quoi un
      // statut « partial » invisible passe pour un succès complet.
      showNotification(`${failedCount} message(s) non supprimé(s)`);
      return 'partial';
    }
    return 'done';
  } catch (error) {
    console.error('Erreur de suppression des messages :', error);
    // BUG-014 : en mode `quiet` il n'y a pas de modale — l'échec ne doit pas
    // disparaître pour autant : on notifie l'utilisateur.
    const progressContainer = quiet ? null : $('[data-progress-container]');
    if (progressContainer) {
      progressContainer.innerHTML = `<p class="error">${escHtml(error.message)}</p>`;
    } else {
      showNotification(error?.message || 'Échec de la suppression des messages');
    }
  } finally {
    clearTimers();
    if (modalOverlay) {
      safeTimeout(() => {
        modalOverlay.remove();
        onComplete();
      }, 1000);
    } else {
      onComplete();
    }
  }
}
