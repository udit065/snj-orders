/* Connects the dashboard page (index.html) to this site's API (server/dashboard.js).
 * The page asks `window.claude.use('db' | 'user')` for its data and its users, as Sachin Dashboard does;
 * this file answers with what the bridge read from Tally, and shows the sign-in screen.
 * Who may read or change what is checked on the server, not only in the page. */
(function () {
  'use strict';
  let ME = null;
  async function call(method, path, body) {
    const r = await fetch('/api/' + path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) {}
    // signed out, turned off or password changed while the page was open: back to the sign-in screen
    if (r.status === 401 && ME) location.reload();
    if (!r.ok || !j) { const e = new Error((j && j.detail) || ('Server error ' + r.status)); e.status = r.status; throw e; }
    return j;
  }

  /* ---------- the document calls the page makes ---------- */
  const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const fresh = { fromCache: false };
  const docSnap = (id, exists, data) => ({ id, exists, data: () => (data == null ? undefined : clone(data)), metadata: fresh });
  const qSnap = docs => ({ docs: docs.map(d => docSnap(d.id, true, d.data)), size: docs.length, empty: !docs.length, metadata: fresh });
  const listeners = new Set();
  let rev = null, pollT = null;
  const refreshAll = () => listeners.forEach(l => l.run());
  const afterWrite = () => setTimeout(refreshAll, 50);
  async function poll() {
    clearTimeout(pollT);
    try {
      const j = await call('GET', 'dash/rev');
      if (ME && j.acl !== ME.acl) { location.reload(); return; }
      synced(j.synced_at);
      if (j.rev !== rev) { const first = rev === null; rev = j.rev; if (!first) refreshAll(); }
    } catch (e) {}
    pollT = setTimeout(poll, document.hidden ? 60000 : 10000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ME) poll(); });
  function listen(fetcher, onNext, onErr) {
    let last = null, alive = true;
    const l = { run: async () => {
      if (!alive) return;
      try {
        const snap = await fetcher();
        const key = JSON.stringify(snap.docs ? snap.docs.map(d => [d.id, d.data()]) : [snap.exists, snap.data()]);
        if (key !== last) { last = key; if (onNext) onNext(snap); }
      } catch (e) { if (onErr) onErr(e); }
    } };
    listeners.add(l); l.run();
    return () => { alive = false; listeners.delete(l); };
  }

  // Tables are fetched side by side as soon as their list is known, so the page never waits for them one by one.
  const tables = new Map();
  function rows(id) {
    if (!tables.has(id)) tables.set(id, call('GET', 'dash/rows/' + encodeURIComponent(id)).catch(e => { tables.delete(id); throw e; }));
    return tables.get(id);
  }
  function prefetch(docs) {
    const ids = new Set(docs.map(d => d.id));
    for (const id of tables.keys()) if (!ids.has(id)) tables.delete(id);
    ids.forEach(id => rows(id).catch(() => {}));
  }

  const trim = p => String(p).replace(/^\/+|\/+$/g, '');
  function doc(path) {
    path = trim(path); const id = path.split('/').pop();
    const save = async body => { await call('POST', 'dash/doc', { path, ...body }); afterWrite(); };
    const get = async () => { const j = await call('GET', 'dash/doc?path=' + encodeURIComponent(path)); return docSnap(id, j.exists, j.data); };
    return {
      id, path, get,
      set: (data, opt) => save({ data, merge: !!(opt && opt.merge) }),
      update: data => save({ data, update: true }),
      delete: async () => { await call('DELETE', 'dash/doc?path=' + encodeURIComponent(path)); afterWrite(); },
      onSnapshot: (next, err) => listen(get, next, err)
    };
  }
  function collection(path, order) {
    path = trim(path); const table = path.match(/^imports\/([^/]+)\/chunks$/);
    const get = async () => {
      if (table) { const { docs } = await rows(table[1]); return { docs: docs.map(d => ({ id: d.id, exists: true, data: () => d.data, metadata: fresh })), size: docs.length, empty: false, metadata: fresh }; }
      let { docs } = await call('GET', 'dash/list/' + path);
      if (path === 'imports') prefetch(docs);
      if (order) {
        const [f, dir] = order, v = d => (d.data[f] == null ? '' : d.data[f]);
        docs = docs.slice().sort((a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * (dir === 'desc' ? -1 : 1));
      }
      return qSnap(docs);
    };
    return { path, get, doc: id => doc(path + '/' + id), orderBy: (f, dir) => collection(path, [f, dir || 'asc']), onSnapshot: (next, err) => listen(get, next, err) };
  }

  /* ---------- sign-in ---------- */
  // the menu stays hidden until the page knows what this person may open (it removes this class itself)
  document.documentElement.classList.add('livewait');
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.livewait .app{visibility:hidden}' }));
  let readyFn; const ready = new Promise(r => { readyFn = r; });
  async function start() {
    try { ME = await call('GET', 'dash/me'); } catch (e) { gate(e.status === 401 ? 'in' : 'error', e.message); return; }
    const g = document.getElementById('liveGate'); if (g) g.remove();
    addSignOut(); readyFn(); poll();
    setTimeout(() => document.documentElement.classList.remove('livewait'), 8000); // never leave a blank page
  }

  window.claude = {
    use: async name => {
      await ready;
      if (name === 'db') return { doc, collection };
      if (name === 'user') return {
        live: true,
        me: async () => ({ id: ME.id, name: ME.name, email: ME.email, perms: ME.perms || {} }),
        isOwner: async () => ME.isOwner === true,
        canEdit: async () => ME.isAdmin === true,
        profiles: async ids => ((ids || []).includes(ME.id) ? { [ME.id]: { id: ME.id, name: ME.name, email: ME.email } } : {}),
        saveUser: async (id, user) => { const j = await call('POST', 'dash/users', { id: id || '', user }); afterWrite(); return j.id; },
        removeUser: async id => { await call('DELETE', 'dash/users/' + encodeURIComponent(id)); afterWrite(); }
      };
      return null; // downloads, dictation: the page handles their absence
    }
  };

  const hindi = () => { try { return document.documentElement.lang === 'hi'; } catch (e) { return false; } };
  // When Tally was last read, under the menu.
  function synced(iso) {
    const store = document.getElementById('store'); if (!store || !iso) return;
    let el = document.getElementById('liveAt');
    if (!el) { el = document.createElement('span'); el.id = 'liveAt'; el.className = 'nt'; el.style.cssText = 'display:block;opacity:.75;font-size:12px;padding:0 12px'; store.after(el); }
    const t = new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    el.textContent = hindi() ? t + ' तक' : 'Updated ' + t;
  }

  const H = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LOGO = '<svg class="prlogo" viewBox="118 100 1392 200" role="img" aria-label="Pooja Ragenee" fill="none" stroke="currentColor" stroke-width="23"><path d="M134 292V180h41a29 29 0 0 1 0 58h-41M498 180h42v70a31 31 0 0 1-31 31h-11M568 292l40-108 40 108M734 292V180h41a29 29 0 0 1 0 58h-41M768 238l32 54M830 292l40-108 40 108M1026 194a54 54 0 1 0 4 66v-30h-50M1150 180h-78v101h78M1072 230h78M1181 292V184l90 93V168M1389 180h-78v101h78M1311 230h78M1500 180h-78v101h78M1422 230h78"/><circle cx="288" cy="230" r="53"/><circle cx="422" cy="230" r="53"/><path fill="currentColor" stroke="none" d="M596 107c10-1 19 9 24 20 3 7 8 11 15 9 5-1 9-4 15-6-4 13-15 23-29 22-9 0-15-5-19-10-9-9-18-33-6-35z"/></svg>';
  // the sign-in screen: logo on black, form on white (one above the other on a phone)
  const GATE_CSS = '#liveGate{position:fixed;inset:0;z-index:99999;overflow:auto;display:grid;grid-template-columns:1.1fr 1fr;background:#fff;color:#0b0b0b;color-scheme:light;font:16px/1.5 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}'
    + '#liveGate .art{background:linear-gradient(180deg,rgba(11,11,11,.78),rgba(11,11,11,.12) 34%,rgba(11,11,11,.08) 66%,rgba(11,11,11,.75)),url(login-panel.jpg) center/cover #0b0b0b;color:#fff;padding:clamp(24px,5vw,64px);display:flex;flex-direction:column;justify-content:space-between;gap:12px}#liveGate .art .prlogo{color:#ff4dae;width:min(420px,78%);height:auto;display:block}#liveGate .art p{margin:0;font-size:17px}'
    + '#liveGate .box{align-self:center;justify-self:center;width:min(360px,calc(100% - 40px));padding:28px 0}'
    + '@media(max-width:760px){#liveGate{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(230px,36%) 1fr}#liveGate .art .prlogo{width:210px}#liveGate .art p{font-size:14px}#liveGate .box{align-self:start}}';
  // An eye at the end of every password box: tap to see what was typed, tap again to hide it.
  const EYE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 4l16 16"/></svg>';
  function addEyes(form) {
    form.insertAdjacentHTML('afterbegin', '<style>.pwbox{position:relative;display:block}.pwbox input{padding-right:50px!important}.pwbox input::-ms-reveal{display:none}'
      + '.pwbox button{position:absolute;right:0;top:0;bottom:0;width:48px;display:grid;place-items:center;padding:0;border:0;border-radius:10px;background:none;color:inherit;opacity:.7;cursor:pointer}'
      + '.pwbox button:hover,.pwbox button:focus-visible{opacity:1}.pwbox button[aria-pressed=false] .slash{display:none}</style>');
    for (const input of form.querySelectorAll('input[type=password]')) {
      const box = document.createElement('span'), eye = document.createElement('button');
      input.setAttribute('aria-label', input.parentNode.firstChild.textContent);
      box.className = 'pwbox'; box.style.margin = input.style.margin; input.style.margin = 0;
      input.replaceWith(box); box.append(input, eye);
      eye.type = 'button'; eye.innerHTML = EYE;
      const show = on => {
        input.type = on ? 'text' : 'password';
        eye.setAttribute('aria-pressed', on);
        eye.setAttribute('aria-label', 'Show password · पासवर्ड देखें'); eye.title = on ? 'Hide password · पासवर्ड छिपाएँ' : 'Show password · पासवर्ड देखें';
      };
      show(false);
      eye.onclick = () => show(input.type === 'password');
      form.addEventListener('submit', () => show(false));   // hidden again, so the browser never remembers it as ordinary text
    }
  }
  function gate(mode, msg) {
    const put = () => {
      let g = document.getElementById('liveGate');
      if (!g) { g = document.createElement('div'); g.id = 'liveGate'; document.body.appendChild(g); }
      const fill = html => { g.innerHTML = '<style>' + GATE_CSS + '</style><div class="art">' + LOGO + '<p>SN Jain Industries Pvt Ltd</p></div><div class="box">' + html + '</div>'; };
      const inp = 'display:block;width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #d2d2d7;background:#fff;color:#0b0b0b;font-size:16px;margin:4px 0 12px';
      const btn = 'width:100%;padding:14px 16px;border:0;border-radius:10px;background:#257de0;color:#fff;font-size:16px;font-weight:600;cursor:pointer';
      const head = '<h1 style="margin:0 0 4px;font-size:26px">SNJ Orders</h1>';
      if (mode === 'error') { fill(head + '<p>Could not reach the server: ' + H(msg || '') + '</p><button style="' + btn + '" onclick="location.reload()">Try again</button>'); return; }
      fill('<form id="liveForm" autocomplete="on">' + head
        + '<p style="margin:0 0 20px;color:#5c5c5c">Sign in to continue · साइन इन करें</p>'
        + '<label>Username<input name="username" type="text" required maxlength="190" autocomplete="username" autocapitalize="none" spellcheck="false" style="' + inp + '"></label>'
        + '<label>Password<input name="password" type="password" required autocomplete="current-password" style="' + inp + '"></label>'
        + '<button type="submit" style="' + btn + '">Sign in</button>'
        + '<p id="liveErr" role="alert" style="color:#b3261e;min-height:1.5em;margin:12px 0"></p>'
        + '<p style="text-align:center"><a href="#" id="liveForgot" style="color:#1f6fc9;display:inline-block;padding:8px">Forgot password? · पासवर्ड भूल गए?</a></p></form>');
      const say = t => { g.querySelector('#liveErr').textContent = t; };
      g.querySelector('#liveForgot').onclick = e => { e.preventDefault(); say('Ask the admin to set a new password for you. · एडमिन से नया पासवर्ड सेट करवाएँ।'); };
      addEyes(g.querySelector('#liveForm'));
      g.querySelector('#liveForm').onsubmit = async e => {
        e.preventDefault(); const f = e.target, b = f.querySelector('button[type=submit]'); b.disabled = true; say('');
        try { await call('POST', 'login', { username: f.elements.username.value, password: f.elements.password.value }); location.reload(); }
        catch (err) { say(err.message); b.disabled = false; }
      };
    };
    if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
  }
  function addSignOut() {
    const put = () => {
      if (document.getElementById('liveOut')) return true;
      const bar = document.querySelector('header.mbar'); if (!bar) return false;
      const b = document.createElement('button'); b.id = 'liveOut'; b.type = 'button'; b.className = 'btn';
      b.textContent = 'Sign out'; b.title = 'Signed in as ' + ME.login; b.style.marginLeft = '6px';
      b.onclick = () => { if (confirm('Sign out of ' + ME.login + '?')) { ME = null; call('POST', 'logout').finally(() => location.reload()); } };
      bar.appendChild(b);
      // phone: the top bar has no room, so the same button sits at the bottom of the menu instead
      const foot = document.querySelector('#nav .navbottom');
      if (foot) {
        const m = document.createElement('button'); m.id = 'liveOutNav'; m.type = 'button'; m.textContent = 'Sign out'; m.title = b.title; m.onclick = b.onclick;
        const st = document.createElement('style');
        st.textContent = '#liveOutNav{display:none}@media(max-width:600px){header.mbar #liveOut{display:none}#liveOutNav{display:block;min-height:46px;margin-top:8px;border:1px solid #3a3a3a;border-radius:10px;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}}';
        document.head.appendChild(st); foot.appendChild(m);
      }
      return true;
    };
    if (!put()) document.addEventListener('DOMContentLoaded', put);
  }
  start();
})();
