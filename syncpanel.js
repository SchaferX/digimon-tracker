// What the visitor sees of syncing on the collection page: the codes on the welcome screen, the line under the title, and the windows "Sync and backup" and "Share".
// Loaded after sync.js and before collection.js.
const panel = $('panel');
const ask = { view: null, door: 'new', typed: '', problem: '', busy: false, sure: null, open: false }; // "sure" is a question that is waiting for a yes, "open" shows the private code
const PROBLEMS = {
  offline: 'The server could not be reached. Check your internet connection and try again.',
  busy: 'The server is not available right now. Try again in a few minutes.',
  space: 'Your browser could not save the collection. It may be out of space, or in a private window.',
  full: 'This collection has reached the most cards it can hold online.',
  'wrong invite code': 'This invite code is not right. Check it, or ask for the current one.',
  'unknown code': 'There is no collection with this private code. Check every letter and number.',
  'too many tries': 'Too many wrong codes were tried. Wait an hour and try again.',
  closed: 'New collections cannot be started right now. Tell the person who runs this site.',
  'no room': 'New collections cannot be started right now. Tell the person who runs this site.',
};
const problemText = (error) => PROBLEMS[error] ?? PROBLEMS.busy;

// ---------- the line under the title ----------
function syncText() {
  const s = syncState();
  if (!s) return 'Only saved on this device';
  if (s.gone) return 'The online copy no longer exists. Your cards are still on this device';
  if (sync.problem === 'offline') return 'Not online yet. Your cards are safe on this device, and sync when the connection is back';
  if (sync.problem) return `Not online yet. ${problemText(sync.problem)}`;
  return s.pending.length || !s.at ? 'Saving online…' : 'Saved online and on this device';
}
function syncLine() {
  const s = syncState();
  const link = !s || s.gone ? ['start', 'Turn on sync'] : !s.seen ? ['code', 'Save your private code'] : null;
  return `${syncText()}${link ? ` <button class="own-link" data-window="${link[0]}">${link[1]}</button>` : ''}`;
}
const setHtml = (el, html) => { if (el && el.drawn !== html) { el.innerHTML = html; el.drawn = html; } }; // only if it is different, so the keyboard focus stays
function renderSync() {
  if (mine && !guest && state.mode !== 'add') setHtml($('count'), syncLine());
  setHtml($('sync-status'), esc(syncText()));
}
document.addEventListener('sync', renderSync);
window.addEventListener('storage', (e) => { if (e.key === SYNC_KEY) renderSync(); }); // changed in another tab

// ---------- codes ----------
/** The form for an invite code, or for the private code of a collection that exists already. Used on the welcome screen and in a window. */
function doorForm() {
  const fresh = ask.door === 'new';
  if (ask.sure === 'join') return `<div class="door"><p><b>Replace the ${plural(countOf(allRows()), 'card')} on this device?</b></p><p>The collection with your private code takes their place. If you want to keep them, save a backup file first.</p>
      <p class="buttons"><button class="primary" data-yes ${ask.busy ? 'disabled' : ''}>${ask.busy ? 'One moment…' : 'Replace'}</button><button class="plain" data-savefile>Save a backup file</button><button class="plain" data-never>Cancel</button></p></div>`;
  return `<form id="door" class="door"><label for="door-code">${fresh ? 'Invite code' : 'Your private code'}</label>
      <div><input id="door-code" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" placeholder="${fresh ? '' : 'XXXX-XXXX-XXXX-XXXX-XXXX'}" value="${esc(ask.typed)}" ${ask.problem ? 'aria-invalid="true"' : ''} aria-describedby="door-help">
      <button class="primary" ${ask.busy ? 'disabled' : ''}>${ask.busy ? 'One moment…' : fresh ? (mine ? 'Turn on sync' : 'Start my collection') : 'Open my collection'}</button></div>
      ${ask.problem ? `<p class="problem" role="alert">${esc(problemText(ask.problem))}</p>` : ''}
      <p id="door-help" class="muted">${fresh ? 'You need this only once. The person who runs this site can give you one. No name or email is needed.' : 'You got this code when you started your collection. On your other device it is under “Sync and backup”.'}</p>
      <button type="button" class="own-link" data-door="${fresh ? 'join' : 'new'}">${fresh ? 'I already have a collection' : 'I want to start a new collection'}</button></form>`;
}
function renderDoor(focus = true) {
  if (panel.open) renderPanel(); else if (!mine) renderWelcome();
  if (focus) $('door-code')?.focus();
}
/** Runs a request while the form waits, and shows what went wrong. */
async function attempt(action, done) {
  if (ask.busy) return;
  Object.assign(ask, { busy: true, problem: '' });
  renderDoor(false);
  let problem = '';
  try { await action(); } catch (error) { problem = error.message; }
  Object.assign(ask, { busy: false, problem });
  if (problem) return renderDoor();
  Object.assign(ask, { typed: '', sure: null });
  done();
}
function enter() {
  const typed = ask.typed.trim();
  if (!typed) return $('door-code').focus();
  if (ask.door === 'new') {
    return attempt(() => createOnline(typed), () => { show('mine'); openPanel('code'); });
  }
  if (ask.sure !== 'join' && rowsOf.size) { ask.sure = 'join'; return renderDoor(false); }
  attempt(() => joinOnline(typed), () => { if (panel.open) panel.close(); show('mine'); say('This is your collection. Changes now show up on all your devices.'); });
}

// ---------- windows ----------
const VIEWS = { code: 'Save your private code', start: 'Turn on sync', sync: 'Sync and backup', share: 'Share your collection' };
function openPanel(view) {
  Object.assign(ask, { view, door: 'new', typed: '', problem: '', sure: null, open: false });
  renderPanel();
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
}
const codeBox = (code, shown) => `<div class="copy"><code>${shown ? esc(code) : '••••-••••-••••-••••-••••'}</code>${shown ? '' : '<button class="plain" data-showcode>Show</button>'}<button class="${shown && ask.view === 'code' ? 'primary' : 'plain'}" data-copy="code">Copy</button></div>`;
const sureBox = (title, text, yes) => `<div class="sure"><p><b>${title}</b></p><p>${text}</p><p class="buttons"><button class="danger" data-yes ${ask.busy ? 'disabled' : ''}>${ask.busy ? 'One moment…' : yes}</button><button class="plain" data-never>Cancel</button></p></div>`;
function renderPanel() {
  const s = syncState();
  const problem = ask.problem && !['new', 'join'].includes(ask.sure) ? `<p class="problem" role="alert">${esc(problemText(ask.problem))}</p>` : '';
  if ((!s && ask.view !== 'sync') || (s?.gone && ask.view === 'share')) ask.view = 'start'; // first things first
  const parts = {
    start: () => `<p>Then your collection is the same on your phone, your computer and any other device. ${ask.door === 'new' && rowsOf.size ? 'The cards you have here go along.' : ''}</p>${doorForm()}`,
    code: () => `<p>Your collection has started. This code opens it on your other devices:</p>${codeBox(s.code, true)}
      <ul><li>Keep it somewhere safe, for example in your notes or your password manager.</li><li>Nobody can find it again for you if you lose it.</li><li>Do not share it. Anyone who has it can change your cards.</li></ul>
      <p class="buttons"><button class="primary" data-seen>I saved it</button></p>`,
    sync: () => `${s ? `<p id="sync-status" role="status"></p>
      ${s.gone ? '<p>It was deleted, maybe on another device. You can put your cards online again with an invite code.</p><p class="buttons"><button class="primary" data-window="start">Turn on sync</button></p>' : `<h3>Your private code</h3>
      <p>To open your collection on another device, go to this page there, choose “I already have a collection”, and enter this code. Do not share it: anyone who has it can change your cards.</p>${codeBox(s.code, ask.open)}`}`
    : '<p id="sync-status" role="status"></p><p class="buttons"><button class="primary" data-window="start">Turn on sync</button></p>'}
      <h3>Backup file</h3><p>A copy of your whole collection, for yourself.</p>
      <p class="buttons"><button class="plain" data-save>Save a backup file</button><button class="plain" data-restore>Restore a backup file</button></p>
      ${!s || s.gone ? '' : `<h3>Stop</h3>${problem}
      ${ask.sure === 'leave' ? sureBox('Remove your collection from this device?', 'It stays online and on your other devices. You need your private code to open it here again.', 'Remove from this device')
    : ask.sure === 'delete' ? sureBox('Delete the online copy?', 'Your devices stop syncing, and your share link and private code stop working. The cards that are on this device stay here.', 'Delete the online copy')
      : '<p class="buttons"><button class="plain" data-sure="leave">Remove from this device</button><button class="plain" data-sure="delete">Delete the online copy</button></p>'}`}`,
    share: () => (s.shared ? `<p>Anyone with this link can look at your cards, folders and wishlist, and what they are worth. They cannot change anything, and they do not see your notes.</p>
      <div class="copy"><input id="share-link" readonly aria-label="Your link" value="${esc(shareLink(s.shared))}"><button class="primary" data-copy="link">Copy</button></div>
      ${ON_PC ? '<p class="muted">This is the copy of the site on your computer, so the link only works here.</p>' : ''}${problem}
      <p class="buttons"><button class="plain" data-share="" ${ask.busy ? 'disabled' : ''}>Stop sharing</button></p><p class="muted">After you stop sharing, this link never works again. You can make a new one at any time.</p>`
    : `<p>Make a link that lets others look at your collection. Send it to friends you want to trade with, for example.</p>
      <ul><li>They see your cards, folders and wishlist, and what they are worth.</li><li>They can show only the cards for trade, if you mark a folder as “for trade”.</li><li>They cannot change anything.</li><li>They do not see your notes, how the value changed over time, or your private code.</li></ul>${problem}
      <p class="buttons"><button class="primary" data-share="1" ${ask.busy ? 'disabled' : ''}>${ask.busy ? 'One moment…' : 'Create a link'}</button></p>`),
  };
  panel.innerHTML = `<div class="window"><div class="window-top"><h2 id="panel-title">${VIEWS[ask.view]}</h2><button class="shut" data-shut aria-label="Close">×</button></div>${parts[ask.view]()}<p id="panel-note" class="muted" role="status"></p></div>`;
  renderSync();
}
const shareLink = (id) => `${location.href.split('#')[0]}#?shared=${id}`;
async function copy(what) {
  const text = what === 'code' ? syncState().code : $('share-link').value;
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch { copied = false; }
  if (!copied && what === 'code') { ask.open = true; renderPanel(); }
  if (!copied && what === 'link') $('share-link').select();
  if ($('panel-note')) $('panel-note').textContent = copied ? 'Copied.' : 'Your browser did not allow copying. Select the text and copy it yourself.';
}
/** Does something online from an open window, and draws the window again. */
async function fromPanel(action, done = () => {}) {
  if (ask.busy) return;
  Object.assign(ask, { busy: true, problem: '' });
  renderPanel();
  let worked = false;
  try { await action(); worked = true; } catch (error) { ask.problem = error.message; }
  ask.busy = false;
  if (worked) { ask.sure = null; done(); }
  if (panel.open) renderPanel();
}
function yes() {
  if (ask.sure === 'join') enter();
  else if (ask.sure === 'delete') fromPanel(deleteOnline, () => { panel.close(); renderSync(); say('Deleted the online copy. Your cards are still on this device.'); });
  else if (ask.sure === 'leave') {
    fromPanel(async () => {
      if (syncState().pending.length && !await syncNow()) throw new Error(sync.problem ?? 'busy'); // these changes would be lost
      leaveDevice();
    }, () => { panel.close(); hush(); show('mine'); });
  }
}

/** Handles the buttons above. Returns false if it was something else. */
function syncClick(t) {
  const d = t.dataset;
  if (d.window) openPanel(d.window);
  else if (d.door) { Object.assign(ask, { door: d.door, typed: '', problem: '' }); renderDoor(); }
  else if ('shut' in d) panel.close();
  else if ('seen' in d) { saveSync({ ...syncState(), seen: true }); panel.close(); renderSync(); }
  else if ('showcode' in d) { ask.open = true; renderPanel(); panel.querySelector('[data-copy]').focus(); }
  else if (d.copy) copy(d.copy);
  else if (d.sure) { ask.sure = d.sure; renderPanel(); panel.querySelector('[data-never]').focus(); }
  else if ('never' in d) { Object.assign(ask, { sure: null, problem: '' }); renderDoor(); }
  else if ('yes' in d) yes();
  else if ('savefile' in d) saveBackup();
  else if ('share' in d) fromPanel(() => shareOnline(Boolean(d.share)));
  else return false;
  return true;
}
document.addEventListener('submit', (e) => { if (e.target.id === 'door') { e.preventDefault(); enter(); } });
document.addEventListener('input', ({ target }) => { if (target.id === 'door-code') ask.typed = target.value; });
panel.addEventListener('click', (e) => { if (e.target === panel) panel.close(); }); // clicked the backdrop
