
/* global window */
let state = {
  user: null,
  role: null,
  settings: null,
  activeVehicles: [],
  selectedVehicleId: null,
  lastCalc: null,
  lastTx: null,
  isConfirmingExit: false,
  shift: null,
  // Advanced modules
  subscribers: [],
  tariffs: [],
  selectedTariffId: null,
  tariffDraft: null,
  sites: [],
  reservations: [],
  reservationFilter: 'PENDING',
};

function $(id){ return document.getElementById(id); }

function escapeHtml(str){
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(msg){
  const t = $('toast');
  if (t) { t.textContent = msg; t.classList.remove('hidden'); }
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(()=>{ if (t) t.classList.add('hidden'); }, 2600);
}

// --- LOGIN: definido a nivel global y enlazado en DOMContentLoaded antes de init() ---
async function doLogin() {
  const hint = document.getElementById('loginHint');
  const loginUsername = document.getElementById('loginUsername');
  const loginPassword = document.getElementById('loginPassword');
  const loginSubmitBtn = document.getElementById('loginSubmitBtn');
  const setHint = (msg) => { if (hint) hint.textContent = msg || ''; };

  if (loginSubmitBtn) {
    loginSubmitBtn.disabled = true;
    loginSubmitBtn.textContent = 'Verificando...';
  }
  setHint('Verificando...');

  if (!loginUsername || !loginPassword) {
    setHint('Error: formulario no disponible.');
    toast('Error: formulario no disponible.');
    if (loginSubmitBtn) { loginSubmitBtn.disabled = false; loginSubmitBtn.textContent = 'Entrar'; }
    return;
  }
  setHint('');
  const u = String(loginUsername.value || '').trim();
  const p = String(loginPassword.value || '');
  if (!u) {
    setHint('Ingresa tu correo.');
    toast('Ingresa tu correo.');
    if (loginSubmitBtn) { loginSubmitBtn.disabled = false; loginSubmitBtn.textContent = 'Entrar'; }
    return;
  }
  if (!p) {
    setHint('Ingresa tu contraseña.');
    toast('Ingresa tu contraseña.');
    if (loginSubmitBtn) { loginSubmitBtn.disabled = false; loginSubmitBtn.textContent = 'Entrar'; }
    return;
  }
  let res;
  try {
    if (typeof window.api === 'undefined' || typeof window.api.login !== 'function') {
      setHint('Abre la app con Electron (npm start), no en el navegador.');
      toast('Error de conexión.');
      return;
    }
    res = await window.api.login(u, p);
  } catch (err) {
    setHint(err && err.message ? err.message : 'Error de conexión. Comprueba que la app se abrió con Electron.');
    toast(err && err.message ? err.message : 'Error al conectar');
    return;
  } finally {
    if (loginSubmitBtn) {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = 'Entrar';
    }
  }
  if (!res || !res.ok) {
    const msg = (res && res.message) ? res.message : 'Correo o contraseña incorrectos.';
    setHint(msg);
    toast(msg);
    return;
  }
  if (!res.user || !res.user.email) {
    setHint('Error inesperado al iniciar sesión.');
    toast('Error inesperado.');
    return;
  }
  state.user = res.user;
  state.role = res.user.role;
  // El actor real lo decide el proceso principal / servidor según la sesión.
  state.actor = state.user.email;
  const userLabel = document.getElementById('userLabel');
  const roleLabel = document.getElementById('roleLabel');
  if (userLabel) userLabel.textContent = state.user.email;
  if (roleLabel) roleLabel.textContent = state.role;
  const loginView = document.getElementById('loginView');
  const appView = document.getElementById('appView');
  if (loginView) loginView.classList.add('hidden');
  if (appView) appView.classList.remove('hidden');
  applyRoleUI();
  refreshLicenseInfo();
  try {
    await loadSettings();
    await loadPrinters();
    await refreshShift();
    await refreshActive();
    await refreshCash();
    await refreshSites();
    await refreshSubscribers();
    await refreshReservations();
    await refreshTariffs();
    await refreshBackups();
  } catch (postErr) {
    toast('Sesión iniciada con un aviso.');
  }
  setView('viewEntry');
  toast('Bienvenido');
}

// Exponer en window para poder llamar desde HTML si hace falta
window.doLogin = doLogin;

function attachLoginHandlers() {
  // Delegación en document: captura cualquier clic en "Entrar" aunque el botón no tenga listener
  document.addEventListener('click', function loginDocClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const btn = t.id === 'loginSubmitBtn' ? t : t.closest('#loginSubmitBtn');
    if (!btn) return;
    const loginView = document.getElementById('loginView');
    if (loginView && loginView.classList.contains('hidden')) return;
    e.preventDefault();
    e.stopPropagation();
    doLogin();
  }, true);

  const form = document.getElementById('loginForm');
  const btn = document.getElementById('loginSubmitBtn');
  if (form) {
    form.addEventListener('submit', function(e) {
      e.preventDefault();
      e.stopPropagation();
      doLogin();
      return false;
    });
  }
  if (btn) {
    btn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      doLogin();
      return false;
    }, true);
  }
  const un = document.getElementById('loginUsername');
  const pw = document.getElementById('loginPassword');
  const hint = document.getElementById('loginHint');
  if (un) un.addEventListener('input', function() { if (hint) hint.textContent = ''; });
  if (pw) pw.addEventListener('input', function() { if (hint) hint.textContent = ''; });
  const btnForgot = document.getElementById('btnForgotPassword');
  if (btnForgot) {
    btnForgot.addEventListener('click', async function() {
      if (hint) hint.textContent = '';
      if (typeof window.api === 'undefined' || typeof window.api.resetFirstAdminPassword !== 'function') return toast('No disponible');
      // Exige el código de recuperación que se mostró al crear el administrador.
      const modal = await openModal({
        title: 'Recuperar contraseña del administrador',
        okText: 'Restablecer',
        bodyHtml: `
          <div class="muted" style="margin-bottom:10px;line-height:1.3">
            Escribe el <b>código de recuperación</b> que se mostró al crear el administrador
            (forma XXXX-XXXX-XXXX-XXXX). Sirve una sola vez.
          </div>
          <label for="recoveryCode">Código de recuperación</label>
          <input id="recoveryCode" autocomplete="off" spellcheck="false" style="width:100%;font-family:monospace;text-transform:uppercase" />
        `,
        onOpen: ()=>{ $('recoveryCode')?.focus(); },
        onOk: async ()=>{
          const codigo = $('recoveryCode')?.value?.trim() || '';
          if (!codigo) return { ok:false, message:'Escribe el código.' };
          return await window.api.resetFirstAdminPassword(codigo);
        },
      });
      if (!modal.ok) return;
      const res = modal;
      const uEl = document.getElementById('loginUsername');
      const pEl = document.getElementById('loginPassword');
      if (uEl) uEl.value = res.email || '';
      if (pEl) pEl.value = '';
      if (hint) hint.textContent = 'Contraseña temporal (cámbiala al entrar): ' + (res.tempPassword || '');
      toast('Contraseña de ' + (res.email || '') + ' restablecida.');
    });
  }
}

// ---------------------
// Modal helper (Electron often doesn't support window.prompt reliably)
// ---------------------
function openModal(opts){
  const dlg = $('modalDialog');
  if (!dlg) { toast('Modal no disponible'); return Promise.resolve({ ok:false, cancel:true }); }

  const titleEl = $('modalTitle');
  const bodyEl = $('modalBody');
  const hintEl = $('modalHint');
  const okBtn = $('modalOk');
  const cancelBtn = $('modalCancel');

  titleEl.textContent = opts?.title || '';
  bodyEl.innerHTML = opts?.bodyHtml || '';
  hintEl.textContent = '';
  okBtn.textContent = opts?.okText || 'Guardar';
  cancelBtn.textContent = opts?.cancelText || 'Cancelar';

  // style for destructive actions
  okBtn.classList.remove('danger');
  if (opts?.okDanger) okBtn.classList.add('danger');

  return new Promise((resolve)=>{
    const cleanup = ()=>{
      okBtn.onclick = null;
      cancelBtn.onclick = null;
    };

    cancelBtn.onclick = ()=>{
      cleanup();
      dlg.close();
      resolve({ ok:false, cancel:true });
    };

    okBtn.onclick = async ()=>{
      try {
        const res = (opts?.onOk) ? await opts.onOk() : { ok:true };
        if (res && res.ok) {
          cleanup();
          dlg.close();
          resolve({ ok:true, ...res });
        } else {
          hintEl.textContent = (res && res.message) ? String(res.message) : 'No se pudo';
        }
      } catch (e) {
        hintEl.textContent = String(e && e.message ? e.message : e);
      }
    };

    if (typeof opts?.onOpen === 'function') {
      try { opts.onOpen(); } catch {}
    }

    dlg.showModal();
  });
}

function fmtDate(iso){
  const d = new Date(iso);
  return d.toLocaleString();
}

function fmtCents(cents, currency='COP'){
  const v = (Number(cents||0))/100;
  try { return new Intl.NumberFormat('es-CO',{style:'currency',currency}).format(v); }
  catch { return `${currency} ${v.toFixed(2)}`; }
}

/** Muestra el código de recuperación una sola vez (solo se guarda su hash). */
async function showRecoveryCode(code){
  await openModal({
    title: 'Código de recuperación',
    okText: 'Ya lo guardé',
    cancelText: 'Cerrar',
    bodyHtml: `
      <div class="muted" style="margin-bottom:10px;line-height:1.3">
        Guárdalo en un lugar seguro (no en este computador). Es la única forma de recuperar la
        contraseña del administrador si la olvidas. <b>No se volverá a mostrar.</b>
      </div>
      <input id="recoveryShown" value="${escapeHtml(code)}" readonly style="width:100%;font-family:monospace;font-size:20px;font-weight:700;text-align:center" />
    `,
    onOpen: ()=>{ $('recoveryShown')?.select(); },
  });
}

async function refreshLicenseInfo(){
  const el = $('licInfo');
  if (!el || state.role !== 'ADMIN') return;
  try {
    const st = await window.api.getLicenseStatus();
    const partes = [];
    if (st && st.clave) partes.push('Clave de producto: ' + st.clave);
    else partes.push('Activada manualmente (sin clave de producto).');
    if (st && st.aviso) partes.push(st.aviso);
    el.textContent = partes.join(' · ');
    const rc = await window.api.hasRecoveryCode();
    if (rc && rc.ok && !rc.has) {
      el.textContent += ' · Este equipo no tiene código de recuperación: genéralo ahora.';
      toast('Genera el código de recuperación en Configuración → Licencia y seguridad.');
    }
  } catch {}
}

// ---------------------
// Licencias
// ---------------------
async function ensureLicenseOrPrompt(){
  try {
    const st = await window.api.getLicenseStatus();
    if (st && st.ok && st.active) return true;

    const midRes = await window.api.getMachineId();
    const machineId = (midRes && midRes.machine_id) ? String(midRes.machine_id) : '';

    const modal = await openModal({
      title: 'Activar licencia',
      okText: 'Activar',
      cancelText: 'Salir',
      bodyHtml: `
        ${st && st.reason ? `<div class="muted" style="margin-bottom:10px;color:#fbbf24">${escapeHtml(st.reason)}</div>` : ''}
        <div class="muted" style="margin-bottom:10px;line-height:1.3">
          Escribe la <b>clave de producto</b> que te entregó URVICOD. Se activa por internet
          y queda atada a este computador.
        </div>
        <label for="licClave">Clave de producto</label>
        <input id="licClave" autocomplete="off" spellcheck="false" placeholder="SMPK-XXXX-XXXX-XXXX" style="width:100%;font-family:monospace;text-transform:uppercase" />
        <details style="margin-top:14px">
          <summary class="muted" style="cursor:pointer">¿Sin internet? Activación manual</summary>
          <div class="muted small" style="margin:8px 0;line-height:1.3">
            <b>1.</b> Copia el Machine ID y envíalo a URVICOD.
            <b>2.</b> Pega abajo el código de activación que te devuelvan.
          </div>
          <label for="licMachine">Machine ID (este PC)</label>
          <div style="display:flex;gap:8px;align-items:center">
            <input id="licMachine" value="${escapeHtml(machineId)}" readonly style="flex:1;font-family:monospace;font-weight:600" />
            <button type="button" id="licCopyMachine" class="secondary">Copiar</button>
          </div>
          <label for="licToken" style="margin-top:8px">Código de activación</label>
          <textarea id="licToken" rows="5" style="width:100%;resize:vertical;font-family:monospace" spellcheck="false" placeholder="Pega aquí el código de activación"></textarea>
        </details>
      `,
      onOpen: ()=>{
        try {
          const btn = $('licCopyMachine');
          if (btn) btn.onclick = async ()=>{
            try { await navigator.clipboard.writeText(machineId); btn.textContent = 'Copiado'; }
            catch { $('licMachine')?.select(); }
          };
          $('licClave')?.focus();
        } catch {}
      },
      onOk: async ()=>{
        const clave = $('licClave')?.value?.trim() || '';
        const token = $('licToken')?.value?.trim() || '';
        if (!clave && !token) return { ok:false, message:'Escribe la clave de producto (o pega el código de activación).' };
        const r = clave ? await window.api.activateLicenseOnline(clave) : await window.api.activateLicense(token);
        if (!r.ok) return { ok:false, message: r.message||'No se pudo activar' };
        return { ok:true };
      }
    });
    return !!modal.ok;
  } catch (e) {
    toast('No se pudo validar la licencia.');
    return false;
  }
}


function toTariffRulesUI(raw){
  const r = (raw && typeof raw === 'object') ? raw : {};
  const mode = String(r.mode || 'HOURLY').toUpperCase();

  const windowsRaw = Array.isArray(r.windows) ? r.windows : [];
  const windows = windowsRaw.map(w => {
    const from = (w.from ?? w.start ?? w.inicio ?? '00:00');
    const to = (w.to ?? w.end ?? w.fin ?? '23:59');
    const rate = (w.rate_cents_per_hour ?? w.rate_per_hour_cents ?? w.rate ?? w.rateCentsPerHour ?? 0);
    return {
      name: String(w.name || 'Horario'),
      type: String(w.type || 'NORMAL').toUpperCase(),
      from: String(from),
      to: String(to),
      rate_cents_per_hour: Number(rate || 0),
    };
  });

  const bracketsRaw = Array.isArray(r.brackets) ? r.brackets : [];
  const brackets = bracketsRaw.map(b => {
    const min = (b.min ?? b.from ?? 0);
    const max = (b.max ?? b.to ?? 0);
    const price = (b.price_cents ?? b.amount_cents ?? b.amount ?? 0);
    return { min: Number(min || 0), max: Number(max || 0), price_cents: Number(price || 0) };
  });

  return { mode, windows, brackets };
}

function formatDuration(mins){
  const m = Number(mins||0);
  const h = Math.floor(m/60);
  const r = m%60;
  if (h<=0) return `${r} min`;
  return `${h} h ${r} min`;
}

function dateToIsoStart(d){ return new Date(d+'T00:00:00').toISOString(); }
function dateToIsoEnd(d){ return new Date(d+'T23:59:59.999').toISOString(); }

function setView(viewId){
  document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden'));
  $(viewId).classList.remove('hidden');
  document.querySelectorAll('.navbtn').forEach(b=>b.classList.remove('active'));
  document.querySelector(`.navbtn[data-view='${viewId}']`)?.classList.add('active');
}

function applyRoleUI(){
  const role = state.role;

  // Hide by default
  $('navUsers').classList.remove('hidden');
  $('navSettings').classList.remove('hidden');
  $('navExit').classList.remove('hidden');
  $('navCash').classList.remove('hidden');
  const navDashboard = document.getElementById('navDashboard');
  if (navDashboard) navDashboard.classList.remove('hidden');
  $('navSubscribers').classList.remove('hidden');
  const navReservations = document.getElementById('navReservations');
  if (navReservations) navReservations.classList.remove('hidden');
  $('navTariffs').classList.remove('hidden');
  $('navSites').classList.remove('hidden');
  $('navBackup').classList.remove('hidden');

  if (role === 'OPERADOR'){
    $('navExit').classList.add('hidden');
    $('navCash').classList.add('hidden');
    $('navSettings').classList.add('hidden');
    $('navUsers').classList.add('hidden');
    $('navSubscribers').classList.add('hidden');
    if (navReservations) navReservations.classList.add('hidden');
    $('navTariffs').classList.add('hidden');
    $('navSites').classList.add('hidden');
    $('navBackup').classList.add('hidden');
    if (navDashboard) navDashboard.classList.add('hidden');
    document.querySelector(`.navbtn[data-view='viewReports']`).classList.add('hidden');
  } else if (role === 'CAJERO'){
    $('navSettings').classList.add('hidden');
    $('navUsers').classList.add('hidden');
    $('navSubscribers').classList.add('hidden');
    if (navReservations) navReservations.classList.add('hidden');
    $('navTariffs').classList.add('hidden');
    $('navSites').classList.add('hidden');
    $('navBackup').classList.add('hidden');
    document.querySelector(`.navbtn[data-view='viewReports']`).classList.remove('hidden');
  } else {
    document.querySelector(`.navbtn[data-view='viewReports']`).classList.remove('hidden');
  }
}

async function loadPrintersInto(selectEl, preferredName=''){
  try {
    const res = await window.api.listPrinters();
    const printers = (res && res.ok) ? res.printers : [];
    selectEl.innerHTML = `<option value="">(Por defecto)</option>` + printers
      .map(p => `<option value="${p.name}">${p.name}</option>`).join('');
    if (preferredName) selectEl.value = preferredName;
  } catch {
    selectEl.innerHTML = `<option value="">(No disponible)</option>`;
  }
}

async function loadSettings(){
  state.settings = await window.api.getSettings();
  $('setCurrency').value = state.settings.currency || 'COP';
  $('setCarHour').value = String((Number(state.settings.tariff_car_cents_per_hour||0)/100).toFixed(0));
  $('setMotoHour').value = String((Number(state.settings.tariff_moto_cents_per_hour||0)/100).toFixed(0));
  $('setBillingMode').value = state.settings.billing_mode || 'MINUTE';
  $('setMinBill').value = String(state.settings.min_bill_minutes ?? '0');
  if ($('setMinutesGrace')) $('setMinutesGrace').value = String(state.settings.minutes_grace || '0');
  $('setTicketHeader').value = state.settings.ticket_header || '';
  $('setTicketFooter').value = state.settings.ticket_footer || '';
  if ($('setTicketCompanyName')) $('setTicketCompanyName').value = state.settings.ticket_company_name || '';
  if ($('setTicketNit')) $('setTicketNit').value = state.settings.ticket_nit || '';
  const logoPreview = $('setTicketLogoPreview');
  if (logoPreview) {
    const logoData = state.ticketLogoData !== undefined ? state.ticketLogoData : (state.settings.ticket_logo || '');
    if (logoData) {
      const img = document.createElement('img');
      img.alt = 'Logo';
      img.style.cssText = 'max-width:120px;max-height:60px;object-fit:contain;';
      img.src = logoData;
      logoPreview.innerHTML = '';
      logoPreview.appendChild(img);
      logoPreview.style.display = '';
    } else {
      logoPreview.innerHTML = '';
      logoPreview.style.display = 'none';
    }
  }
  if ($('setTicketLogoFile')) $('setTicketLogoFile').value = '';

  // impresión
  $('setPrintMode').value = state.settings.print_mode || 'WINDOWS';
  $('setPaperWidth').value = String(state.settings.paper_width || '80');
  $('setEscposConn').value = state.settings.escpos_conn || 'NETWORK';
  $('setEscposIp').value = state.settings.escpos_ip || '';
  $('setEscposPort').value = String(state.settings.escpos_port || '9100');

  const info = await window.api.getAppInfo();
  $('appInfo').innerHTML = `
    <div class="line"><b>Versión</b><span>${info.version}</span></div>
    <div class="line"><b>DB</b><span>${info.dbPath}</span></div>
  `;
}

async function loadPrinters(){
  try {
    const res = await window.api.listPrinters();
    const printers = (res && res.ok && Array.isArray(res.printers)) ? res.printers : [];

    const opts = ['<option value="">(Predeterminada)</option>']
      .concat(printers.map(p=>`<option value="${p.name}">${p.name}</option>`));

    // Configuración
    if ($('setWindowsPrinter')) {
      $('setWindowsPrinter').innerHTML = opts.join('');
      $('setWindowsPrinter').value = state.settings?.windows_printer || '';
    }

    // Ticket overlay
    if ($('ticketWindowsPrinter')) {
      $('ticketWindowsPrinter').innerHTML = opts.join('');
      $('ticketWindowsPrinter').value = state.settings?.windows_printer || '';
    }
  } catch {
    // ignore
  }
}

async function refreshShift(){
  const res = await window.api.getActiveShift();
  if (!res.ok) return;
  state.shift = res.shift;

  if (!state.shift){
    $('shiftHint').textContent = '⚠️ No hay caja abierta. Debes abrir turno para cobrar.';
  } else {
    $('shiftHint').textContent = `✅ Caja abierta • abierta por ${state.shift.opened_by} • ${fmtDate(state.shift.opened_at)}`;
  }

  renderShiftBox();
}

function renderShiftBox(){
  const role = state.role;
  const s = state.shift;

  if (role === 'OPERADOR'){
    $('shiftBox').innerHTML = `<div class="muted">OPERADOR no maneja caja.</div>`;
    return;
  }

  if (!s){
    $('shiftBox').innerHTML = `
      <div class="muted">No hay turno abierto.</div>
      <div class="form">
        <label>Monto inicial (efectivo)</label>
        <input id="openAmt" type="number" placeholder="0" />
        <button class="primary" id="btnOpenShift" type="button">Abrir turno</button>
      </div>
    `;
    $('btnOpenShift').onclick = async () => {
      const opening = Math.round(Number($('openAmt').value||0)*100);
      const r = await window.api.openShift(state.actor, opening);
      if (!r.ok) return toast(r.message||'No se pudo abrir');
      toast('Turno abierto');
      await refreshShift();
      await refreshCash();
    };
  } else {
    $('shiftBox').innerHTML = `
      <div class="muted">Turno abierto</div>
      <div class="line"><b>Abierto</b><span>${fmtDate(s.opened_at)}</span></div>
      <div class="line"><b>Apertura</b><span>${fmtCents(s.opening_cents, state.settings?.currency||'COP')}</span></div>
      <div class="sep"></div>
      <div class="form">
        <label>Arqueo (conteo por denominaciones)</label>
        <div class="grid2">
          <div><label class="muted small">100.000</label><input id="d100" type="number" placeholder="0" /></div>
          <div><label class="muted small">50.000</label><input id="d50" type="number" placeholder="0" /></div>
          <div><label class="muted small">20.000</label><input id="d20" type="number" placeholder="0" /></div>
          <div><label class="muted small">10.000</label><input id="d10" type="number" placeholder="0" /></div>
          <div><label class="muted small">5.000</label><input id="d5" type="number" placeholder="0" /></div>
          <div><label class="muted small">2.000</label><input id="d2" type="number" placeholder="0" /></div>
          <div><label class="muted small">1.000</label><input id="d1" type="number" placeholder="0" /></div>
          <div><label class="muted small">500</label><input id="d500" type="number" placeholder="0" /></div>
        </div>
        <div class="line"><b>Total contado</b><span id="countedTotal">-</span></div>
        <button class="secondary" id="btnCloseShift" type="button">Cerrar turno</button>
      </div>
    `;
    const calc = () => {
      const denom = {
        100000: Number($('d100').value||0),
        50000: Number($('d50').value||0),
        20000: Number($('d20').value||0),
        10000: Number($('d10').value||0),
        5000: Number($('d5').value||0),
        2000: Number($('d2').value||0),
        1000: Number($('d1').value||0),
        500: Number($('d500').value||0),
      };
      let total = 0;
      Object.entries(denom).forEach(([k,v])=>{ total += Number(k)*Number(v||0); });
      $('countedTotal').textContent = fmtCents(total*100, state.settings?.currency||'COP');
      return { denom, total };
    };
    ['d100','d50','d20','d10','d5','d2','d1','d500'].forEach(id=>{ $(id).oninput = calc; });
    calc();

    $('btnCloseShift').onclick = async () => {
      const c = calc();
      const payload = { counted: c.total, breakdown: c.denom };
      const r = await window.api.closeShift(state.actor, payload);
      if (!r.ok) return toast(r.message||'No se pudo cerrar');
      toast(`Turno cerrado. Esperado: ${fmtCents(r.expected_cents, state.settings?.currency||'COP')} • Diferencia: ${fmtCents(r.diff_cents, state.settings?.currency||'COP')}`);
      await refreshShift();
      await refreshCash();
    };
  }
}

async function refreshActive(){
  const res = await window.api.getActive();
  if (!res.ok) return toast(res.message||'Error activos');
  state.activeVehicles = res.rows;
  renderActiveLists();
}

function renderActiveLists(){
  const filter = ($('filterActive')?.value || '').trim().toUpperCase();
  const rows = state.activeVehicles.filter(v => !filter || v.plate.includes(filter));

  $('activeList').innerHTML = rows.map(v => `
    <div class="item">
      <div class="meta">
        <div class="title">${v.plate} <span class="muted">(${v.vehicle_type})</span></div>
        <div class="sub">Entrada: ${fmtDate(v.entry_time)}</div>
      </div>
      ${state.role === 'OPERADOR' ? '' : `<button class="secondary" data-select="${v.id}">Cobrar</button>`}
    </div>
  `).join('') || `<div class="muted">Sin vehículos activos.</div>`;

  $('exitActiveList').innerHTML = rows.map(v => `
    <div class="item">
      <div class="meta">
        <div class="title">${v.plate} <span class="muted">(${v.vehicle_type})</span></div>
        <div class="sub">Entrada: ${fmtDate(v.entry_time)}</div>
      </div>
      <button data-select="${v.id}">Seleccionar</button>
    </div>
  `).join('') || `<div class="muted">Sin vehículos activos.</div>`;

  document.querySelectorAll('[data-select]').forEach(btn=>{
    btn.onclick = async ()=>{
      state.selectedVehicleId = btn.getAttribute('data-select');
      await loadExitCalc();
      setView('viewExit');
    };
  });
}

async function loadExitCalc(){
  if (!state.selectedVehicleId) return;
  await refreshShift();

  const res = await window.api.calcExit(state.selectedVehicleId);
  if (!res.ok){
    state.lastCalc = null;
    $('exitDetail').textContent = res.message || 'No se pudo calcular';
    $('exitActions').classList.add('hidden');
    return;
  }
  state.lastCalc = res.calc;

  const c = res.calc;
  $('exitDetail').innerHTML = `
    <div class="line"><b>Placa</b><span>${escapeHtml(c.plate)}</span></div>
    <div class="line"><b>Tipo</b><span>${escapeHtml(c.vehicleType)}</span></div>
    <div class="sep"></div>
    <div class="line"><b>Entrada</b><span>${fmtDate(c.entry_time)}</span></div>
    <div class="line"><b>Salida</b><span>${fmtDate(c.exit_time)}</span></div>
    <div class="line"><b>Tiempo real</b><span>${formatDuration(c.minutes)} (${c.minutes} min)</span></div>
    <div class="line"><b>Tiempo cobrado</b><span>${formatDuration(c.billed_minutes)} (${c.billed_minutes} min)</span></div>
    <div class="sep"></div>
    <div class="line"><b>Total</b><span><b>${fmtCents(c.amount_cents, c.currency)}</b></span></div>
  `;

  if (!state.shift){
    $('exitActions').classList.add('hidden');
  } else {
    $('exitActions').classList.remove('hidden');
  }
}

function buildTicketHtml(tx){
  const s = state.settings || {};
  const companyName = (s.ticket_company_name || '').trim() || (s.ticket_header || 'MR SMARTPARKING');
  const nit = (s.ticket_nit || '').trim();
  // Solo imágenes embebidas (data:image/...): una URL externa o javascript: no entra al ticket.
  const logo = String(s.ticket_logo || '');
  const logoHtml = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) ? `<div style="text-align:center;margin-bottom:6px;"><img src="${escapeHtml(logo)}" alt="" style="max-width:120px;max-height:56px;object-fit:contain;" /></div>` : '';
  return `
    ${logoHtml}
    <h2 style="text-align:center;margin:6px 0;">${escapeHtml(companyName)}</h2>
    ${nit ? `<div style="text-align:center;font-size:12px;margin-bottom:6px;">NIT ${escapeHtml(nit)}</div>` : ''}
    ${tx.ticket_no ? `<div style="text-align:center;margin-bottom:6px;"><b>Ticket #${escapeHtml(tx.ticket_no)}</b></div>` : ''}
    <div class="line"><b>Placa</b><span>${escapeHtml(tx.plate)}</span></div>
    <div class="line"><b>Tipo</b><span>${escapeHtml(tx.vehicleType)}</span></div>
    <div class="sep"></div>
    <div class="line"><b>Entrada</b><span>${fmtDate(tx.entry_time)}</span></div>
    <div class="line"><b>Salida</b><span>${fmtDate(tx.exit_time)}</span></div>
    <div class="line"><b>Tiempo real</b><span>${formatDuration(tx.minutes)}</span></div>
    <div class="line"><b>Tiempo cobrado</b><span>${formatDuration(tx.billed_minutes)}</span></div>
    <div class="sep"></div>
    <div class="line" style="font-size:15px;"><b>Total</b><span><b>${fmtCents(tx.amount_cents, tx.currency || (state.settings && state.settings.currency) || 'COP')}</b></span></div>
    <div class="line"><b>Pago</b><span>${escapeHtml(tx.paymentMethod)}</span></div>
    <div class="sep"></div>
    <div style="text-align:center;font-size:12px;">${escapeHtml(s.ticket_footer || '')}</div>
  `;
}

async function openTicket(tx){
  state.lastTx = tx; // para que el botón imprimir use este ticket
  // Usar siempre la configuración más reciente (empresa, NIT, logo) al mostrar el ticket
  try {
    const fresh = await window.api.getSettings();
    if (fresh && typeof fresh === 'object') state.settings = fresh;
  } catch (_) {}
  $('ticketBody').innerHTML = buildTicketHtml(tx);
  // aplicar defaults de impresión
  if ($('ticketPrintMode')) $('ticketPrintMode').value = state.settings?.print_mode || 'WINDOWS';
  if ($('ticketPaperWidth')) $('ticketPaperWidth').value = String(state.settings?.paper_width || '80');
  if ($('ticketWindowsPrinter')) $('ticketWindowsPrinter').value = state.settings?.windows_printer || '';
  $('ticketOverlay').classList.remove('hidden');
}
function closeTicket(){ $('ticketOverlay').classList.add('hidden'); }

function setConfirmBusy(b){
  state.isConfirmingExit = b;
  $('btnConfirmExit').disabled = b;
  $('btnConfirmExit').textContent = b ? 'Procesando...' : 'Confirmar salida';
}

async function refreshCash(){
  await refreshShift();
  const res = await window.api.getCashSummaryToday(state.actor);
  if (!res.ok) return toast(res.message||'Error resumen');
  const s = state.settings || await window.api.getSettings();

  const sum = res.summary;
  $('cashSummary').innerHTML = `
    <div class="line"><b>Parqueadero</b><span>${fmtCents(sum.parking_income_cents, s.currency)}</span></div>
    <div class="line"><b>Ingresos extra</b><span>${fmtCents(sum.extra_income_cents, s.currency)}</span></div>
    <div class="line"><b>Egresos</b><span>${fmtCents(sum.expenses_cents, s.currency)}</span></div>
    <div class="sep"></div>
    <div class="line"><b>Total ingreso</b><span>${fmtCents(sum.total_in_cents, s.currency)}</span></div>
    <div class="line"><b>Neto</b><span><b>${fmtCents(sum.net_cents, s.currency)}</b></span></div>
    <div class="sep"></div>
    <div class="line"><b>Facturas (hoy)</b><span>${sum.tx_count_today ?? 0}</span></div>
    <div class="line"><b>Facturas (turno)</b><span>${sum.tx_count_shift ?? 0}</span></div>
  `;

  // Aprobaciones (solo ADMIN)
  if (state.role === 'ADMIN') {
    const m = await window.api.listMovements(state.actor);
    const pending = (m.ok ? m.rows : []).filter(r => Number(r.requires_admin)===1 && Number(r.is_approved)===0);
    $('cashApprovals').innerHTML = pending.map(r => `
      <div class="item">
        <div class="meta">
          <div class="title">Egreso • ${escapeHtml(r.concept)} <span class="muted">(${r.created_by})</span></div>
          <div class="sub">${fmtDate(r.created_at)} • ${fmtCents(r.amount_cents, s.currency)} • Concepto: ${escapeHtml(r.concept || '')}</div>
        </div>
        <div class="row" style="gap:8px;">
          <button class="secondary" data-approve="${r.id}">Aprobar</button>
          <button class="secondary danger" data-reject="${r.id}">Rechazar</button>
        </div>
      </div>
    `).join('') || `<div class="muted">Sin pendientes.</div>`;

    document.querySelectorAll('[data-approve]').forEach(b=>{
      b.onclick = async ()=>{
        const id = b.getAttribute('data-approve');
        const rr = await window.api.approveMovement(state.actor, id, true);
        if (!rr.ok) return toast(rr.message||'No se pudo');
        toast('Aprobado');
        await refreshCash();
      };
    });
    document.querySelectorAll('[data-reject]').forEach(b=>{
      b.onclick = async ()=>{
        const id = b.getAttribute('data-reject');
        const rr = await window.api.approveMovement(state.actor, id, false);
        if (!rr.ok) return toast(rr.message||'No se pudo');
        toast('Rechazado');
        await refreshCash();
      };
    });
  } else {
    $('cashApprovals').innerHTML = `<div class="muted">Solo ADMIN.</div>`;
  }
}

async function loadReports(){
  const from = $('repFrom').value;
  const to = $('repTo').value;
  if (!from || !to) return toast('Selecciona desde y hasta');
  const range = { from: dateToIsoStart(from), to: dateToIsoEnd(to) };

  const [tx,mov,s] = await Promise.all([
    window.api.getReportTx(state.actor, range),
    window.api.getReportMov(state.actor, range),
    window.api.getSettings()
  ]);
  if (!tx.ok) return toast(tx.message||'Error tx');
  if (!mov.ok) return toast(mov.message||'Error mov');

  const renderTx = (r) => {
    const status = (r.status || 'VALID');
    const st = status === 'VOID'
      ? `<span class="tag danger">ANULADO</span>`
      : `<span class="tag ok">OK</span>`;

    const ticketNo = r.ticket_no ? `#${r.ticket_no}` : '-';
    const reason = status === 'VOID' ? ` • Motivo: ${escapeHtml(r.void_reason || '')}` : '';

    // Botones
    const canVoid = (state.role === 'ADMIN') && status !== 'VOID';
    const btnVoid = canVoid ? `<button class="secondary danger" data-void="${r.id}">Anular</button>` : '';
    const btnPrint = `<button class="secondary" data-reprint="${r.id}">Reimprimir</button>`;

    return `
      <div class="item">
        <div class="meta">
          <div class="title">Ticket ${ticketNo} • ${escapeHtml(r.plate)} <span class="muted">(${escapeHtml(r.vehicle_type)})</span> ${st}</div>
          <div class="sub">${fmtDate(r.created_at)} • real ${r.minutes}m • cobrado ${r.billed_minutes}m • ${escapeHtml(r.payment_method)}${reason}</div>
        </div>
        <div class="row" style="gap:8px; align-items:center;">
          <div><b>${fmtCents(r.amount_cents, s.currency)}</b></div>
          ${btnPrint}
          ${btnVoid}
        </div>
      </div>
    `;
  };

  $('reportTx').innerHTML = tx.rows.map(renderTx).join('') || `<div class="muted">Sin cobros.</div>`;

  $('reportMov').innerHTML = mov.rows.map(r=>`
    <div class="item">
      <div class="meta">
        <div class="title">${r.movement_type === 'INCOME' ? 'Ingreso' : 'Egreso'} • ${r.concept}</div>
        <div class="sub">${fmtDate(r.created_at)} • ${r.created_by}</div>
      </div>
      <div><b>${fmtCents(r.amount_cents, s.currency)}</b></div>
    </div>
  `).join('') || `<div class="muted">Sin movimientos.</div>`;

  // bind reimpresión/anulación
  document.querySelectorAll('[data-reprint]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-reprint');
      const res = await window.api.getTicketById(state.actor, id);
      if (!res.ok) return toast(res.message || 'No se pudo cargar ticket');
      // reutiliza modal de ticket
      openTicket({
        ticket_no: res.ticket.ticket_no,
        plate: res.ticket.plate,
        vehicleType: res.ticket.vehicleType,
        entry_time: res.ticket.entry_time,
        exit_time: res.ticket.exit_time,
        minutes: res.ticket.minutes,
        billed_minutes: res.ticket.billed_minutes,
        amount_cents: res.ticket.amount_cents,
        currency: res.ticket.currency,
        paymentMethod: res.ticket.paymentMethod
      });
    };
  });

  document.querySelectorAll('[data-void]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-void');
      const reason = prompt('Motivo de anulación (obligatorio):');
      if (!reason || !reason.trim()) return;
      const ok = confirm('¿Seguro que deseas ANULAR este ticket? Esta acción no se puede deshacer.');
      if (!ok) return;
      const res = await window.api.voidTicket(state.actor, { txId: id, reason: reason.trim() });
      if (!res.ok) return toast(res.message || 'No se pudo anular');
      toast('Ticket anulado');
      await loadReports();
    };
  });
}

async function searchTicketsFromReports(){
  const ticketNo = $('searchTicketNo').value.trim();
  const plate = $('searchPlate').value.trim();
  const res = await window.api.searchTickets(state.actor, { ticketNo, plate, limit: 50 });
  if (!res.ok) {
    $('searchResults').innerHTML = `<div class="muted">${escapeHtml(res.message || 'Error')}</div>`;
    return;
  }
  const s = state.settings || await window.api.getSettings();
  const rows = res.rows || [];
  $('searchResults').innerHTML = rows.map(r=>{
    const status = (r.status || 'VALID');
    const tag = status === 'VOID' ? `<span class="tag danger">ANULADO</span>` : `<span class="tag ok">OK</span>`;
    const ticketNoTxt = r.ticket_no ? `#${r.ticket_no}` : '-';
    const reason = status === 'VOID' ? ` • Motivo: ${escapeHtml(r.void_reason || '')}` : '';
    const canVoid = (state.role === 'ADMIN') && status !== 'VOID';
    const btnVoid = canVoid ? `<button class="secondary danger" data-voidsearch="${r.id}">Anular</button>` : '';
    return `
      <div class="item">
        <div class="meta">
          <div class="title">Ticket ${ticketNoTxt} • ${escapeHtml(r.plate)} ${tag}</div>
          <div class="sub">${fmtDate(r.created_at)} • ${escapeHtml(r.payment_method)}${reason}</div>
        </div>
        <div class="row" style="gap:8px; align-items:center;">
          <div><b>${fmtCents(r.amount_cents, s.currency)}</b></div>
          <button class="secondary" data-reprintsearch="${r.id}">Reimprimir</button>
          ${btnVoid}
        </div>
      </div>
    `;
  }).join('') || `<div class="muted">Sin resultados</div>`;

  document.querySelectorAll('[data-reprintsearch]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-reprintsearch');
      const r = await window.api.getTicketById(state.actor, id);
      if (!r.ok) return toast(r.message||'No se pudo');
      openTicket({
        ticket_no: r.ticket.ticket_no,
        plate: r.ticket.plate,
        vehicleType: r.ticket.vehicleType,
        entry_time: r.ticket.entry_time,
        exit_time: r.ticket.exit_time,
        minutes: r.ticket.minutes,
        billed_minutes: r.ticket.billed_minutes,
        amount_cents: r.ticket.amount_cents,
        currency: r.ticket.currency,
        paymentMethod: r.ticket.paymentMethod
      });
    };
  });

  document.querySelectorAll('[data-voidsearch]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-voidsearch');
      const reason = prompt('Motivo de anulación (obligatorio):');
      if (!reason || !reason.trim()) return;
      const ok = confirm('¿Seguro que deseas ANULAR este ticket?');
      if (!ok) return;
      const r = await window.api.voidTicket(state.actor, { txId: id, reason: reason.trim() });
      if (!r.ok) return toast(r.message||'No se pudo');
      toast('Ticket anulado');
      await searchTicketsFromReports();
      await loadReports();
    };
  });
}

async function refreshUsers(){
  const res = await window.api.listUsers(state.actor);
  if (!res.ok) return toast(res.message||'No autorizado');
  $('userList').innerHTML = res.rows.map(u=>`
    <div class="item">
      <div class="meta">
        <div class="title">${u.email} <span class="muted">(${u.role})</span></div>
        <div class="sub">Activo: ${Number(u.is_active)===1 ? 'Sí' : 'No'} • ${fmtDate(u.created_at)}</div>
      </div>
      <button class="secondary" data-reset="${u.email}">Reset clave</button>
    </div>
  `).join('') || `<div class="muted">Sin usuarios.</div>`;

  document.querySelectorAll('[data-reset]').forEach(b=>{
    b.onclick = async ()=>{
      const email = b.getAttribute('data-reset');
      const r = await window.api.resetUserPassword(state.actor, email);
      if (!r.ok) return toast(r.message||'No se pudo');
      toast(`Clave reseteada a: ${r.tempPassword}`);
    };
  });
}

// ---------------------
// ABONADOS
// ---------------------
function renderSubscribers(){
  const q = ($('subFilter').value || '').trim().toUpperCase();
  const rows = (state.subscribers || []).filter(r => {
    const plates = String(r.plates_csv || r.plate || '').toUpperCase();
    const name = String(r.name || '').toUpperCase();
    return !q || plates.includes(q) || name.includes(q);
  });
  $('subList').innerHTML = rows.map(r=>{
    const active = Number(r.is_active)===1;
    const exp = r.valid_until ? String(r.valid_until).split('T')[0] : '-';
    const tag = active ? `<span class="tag ok">ACTIVO</span>` : `<span class="tag danger">INACTIVO</span>`;
    const plates = (String(r.plates_csv||'') || String(r.plate||'')).split(',').map(x=>x.trim()).filter(Boolean);
    const primary = plates[0] || String(r.plate||'');
    const extraCount = Math.max(0, plates.length-1);
    const extraTag = extraCount>0 ? ` <span class="tag">+${extraCount}</span>` : '';
    return `
      <div class="item">
        <div class="meta">
          <div class="title">${escapeHtml(primary)}${extraTag} ${tag}</div>
          <div class="sub">${escapeHtml(r.name||'')} • placas: ${escapeHtml(plates.join(', ') || primary)} • vence: ${exp} • tarifa especial: ${fmtCents(r.special_rate_cents_per_hour||0, state.settings?.currency||'COP')}</div>
        </div>
        <div class="row" style="gap:8px;">
          <button class="secondary" data-subedit="${r.id}">Editar</button>
          <button class="secondary" data-subtoggle="${r.id}">${active ? 'Desactivar' : 'Activar'}</button>
          <button class="secondary danger" data-subdel="${r.id}">Eliminar</button>
        </div>
      </div>
    `;
  }).join('') || `<div class="muted">Sin abonados.</div>`;

  document.querySelectorAll('[data-subedit]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-subedit');
      const r = state.subscribers.find(x=>String(x.id)===String(id));// compat id

      if (!r) return;
      const platesNow = (String(r.plates_csv||'') || String(r.plate||'')).split(',').map(x=>x.trim()).filter(Boolean);
      const exp = (String(r.valid_until||'')).slice(0,10) || '';
      const specialNow = String(Math.round(Number(r.special_rate_cents_per_hour||0)/100) || 0);

      const modal = await openModal({
        title: 'Editar abonado',
        okText: 'Guardar',
        bodyHtml: `
          <label>Nombre</label>
          <input id="mSubName" value="${escapeHtml(r.name||'')}" />
          <label>Placas (separadas por coma)</label>
          <input id="mSubPlates" value="${escapeHtml(platesNow.join(', '))}" />
          <label>Vence</label>
          <input id="mSubExp" type="date" value="${escapeHtml(exp)}" />
          <label>Tarifa especial por hora (0 = no cobrar)</label>
          <input id="mSubSpecial" type="number" value="${escapeHtml(specialNow)}" />
          <label style="display:flex; gap:8px; align-items:center; margin-top:10px;">
            <input id="mSubActive" type="checkbox" ${Number(r.is_active)===1?'checked':''} />
            <span>Activo</span>
          </label>
        `,
        onOk: async ()=>{
          const name = $('mSubName')?.value ?? '';
          const platesStr = $('mSubPlates')?.value ?? '';
          const expires = $('mSubExp')?.value ?? '';
          const special = $('mSubSpecial')?.value ?? '0';
          const isActive = !!$('mSubActive')?.checked;
          const plates = String(platesStr).split(',').map(x=>x.trim().toUpperCase()).filter(Boolean);
          if (!plates.length) return { ok:false, message:'Debes poner al menos 1 placa.' };
          const payload = {
            name,
            plates,
            valid_until: expires,
            special_rate_cents_per_hour: String(Math.round(Number(special||0)*100)),
            is_active: isActive
          };
          const up = await window.api.updateSubscriber(state.actor, id, payload);
          if (!up.ok) return { ok:false, message: up.message||'No se pudo' };
          return { ok:true };
        }
      });

      if (!modal.ok) return;
      toast('Abonado actualizado');
      await refreshSubscribers();
    };
  });
  document.querySelectorAll('[data-subtoggle]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-subtoggle');
      const r = state.subscribers.find(x=>String(x.id)===String(id));// compat id

      if (!r) return;
      const plates = (String(r.plates_csv||'') || String(r.plate||'')).split(',').map(x=>x.trim().toUpperCase()).filter(Boolean);
      const payload = { name:r.name, plates, valid_until: String(r.valid_until||'').slice(0,10), special_rate_cents_per_hour: String(r.special_rate_cents_per_hour||0), is_active: !(Number(r.is_active)===1) };
      const up = await window.api.updateSubscriber(state.actor, id, payload);
      if (!up.ok) return toast(up.message||'No se pudo');
      toast('Listo');
      await refreshSubscribers();
    };
  });

  document.querySelectorAll('[data-subdel]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-subdel');
      const r = state.subscribers.find(x=>String(x.id)===String(id));// compat id
      if (!r) return;
      const plates = (String(r.plates_csv||'') || String(r.plate||''));
      const ask = await openModal({
        title: 'Eliminar abonado',
        okText: 'Eliminar',
        okDanger: true,
        bodyHtml: `<div class="muted">Se eliminará el abonado <b>${escapeHtml(r.name||'')}</b> (${escapeHtml(plates)}). Esta acción no se puede deshacer.</div>`,
        onOk: async ()=>{
          const del = await window.api.deleteSubscriber(state.actor, id);
          if (!del.ok) return { ok:false, message: del.message||'No se pudo' };
          return { ok:true };
        }
      });
      if (!ask.ok) return;
      toast('Abonado eliminado');
      await refreshSubscribers();
    };
  });
}

async function refreshSubscribers(){
  if (state.role !== 'ADMIN') {
    $('subList').innerHTML = `<div class="muted">Solo ADMIN.</div>`;
    return;
  }
  const res = await window.api.listSubscribers(state.actor);
  if (!res.ok) return toast(res.message||'Error abonados');
  state.subscribers = res.rows || [];
  renderSubscribers();
}

// ---------------------
// RESERVAS
// ---------------------
async function refreshReservations(){
  const listEl = $('reservationList');
  if (!listEl) return;
  const filterEl = $('reservationFilter');
  const status = filterEl ? filterEl.value : (state.reservationFilter || 'PENDING');
  state.reservationFilter = status;
  const res = await window.api.listReservations(state.actor, { status, limit: 100 });
  if (!res.ok) {
    listEl.innerHTML = `<div class="muted">${escapeHtml(res.message || 'Error al cargar reservas')}</div>`;
    return;
  }
  state.reservations = res.rows || [];
  const canCancel = status === 'PENDING';
  const emptyMsg = status === 'PENDING' ? 'No hay reservas pendientes.' : status === 'USED' ? 'No hay reservas usadas.' : 'No hay reservas canceladas.';
  listEl.innerHTML = state.reservations.length
    ? state.reservations.map(r=>{
        const start = r.start_time ? fmtDate(r.start_time) : '-';
        const end = r.end_time ? fmtDate(r.end_time) : '-';
        const statusTag = r.status === 'PENDING' ? '<span class="tag ok">Pendiente</span>' : r.status === 'USED' ? '<span class="muted">Usada</span>' : '<span class="muted">Cancelada</span>';
        return `
          <div class="item">
            <div class="meta">
              <div class="title">${escapeHtml(r.plate)} <span class="muted">(${r.vehicle_type})</span> ${statusTag}</div>
              <div class="sub">${start} → ${end}${r.notes ? ' • ' + escapeHtml(r.notes) : ''}</div>
            </div>
            ${canCancel ? `<button class="secondary" data-res-cancel="${r.id}" type="button">Cancelar</button>` : ''}
          </div>
        `;
      }).join('')
    : `<div class="muted">${emptyMsg}</div>`;

  listEl.querySelectorAll('[data-res-cancel]').forEach(btn=>{
    btn.onclick = async ()=>{
      const id = btn.getAttribute('data-res-cancel');
      if (!confirm('¿Cancelar esta reserva?')) return;
      const r = await window.api.cancelReservation(state.actor, id);
      if (!r.ok) return toast(r.message || 'No se pudo cancelar');
      toast('Reserva cancelada');
      await refreshReservations();
    };
  });
}

// ---------------------
// SEDES
// ---------------------
async function refreshSites(){
  if (state.role !== 'ADMIN') {
    $('siteList').innerHTML = `<div class="muted">Solo ADMIN.</div>`;
    return;
  }
  const [sitesRes, set] = await Promise.all([
    window.api.listSites(state.actor),
    window.api.getSettings()
  ]);
  if (!sitesRes.ok) return toast(sitesRes.message||'Error sedes');
  state.sites = sitesRes.rows || [];
  const current = set.current_site_id || '';
  const currentRow = state.sites.find(s=>s.id===current);
  $('currentSiteLabel').textContent = currentRow ? currentRow.name : (state.sites[0]?.name || '-');
  $('siteList').innerHTML = state.sites.map(s=>{
    const isCur = s.id === current;
    const cap = s.capacity_max != null && s.capacity_max !== '' ? `Cap: ${s.capacity_max}` : '';
    return `
      <div class="item">
        <div class="meta">
          <div class="title">${escapeHtml(s.name)} ${isCur?'<span class="tag ok">ACTIVA</span>':''}</div>
          <div class="sub">${escapeHtml(s.address||'')} • ticket siguiente: ${s.next_ticket_no} ${cap ? ' • ' + cap : ''}</div>
        </div>
        <div class="row" style="gap:8px;">
          <button class="secondary" data-siteedit="${s.id}">Editar</button>
          <button class="secondary" data-siteset="${s.id}" ${isCur?'disabled':''}>Usar</button>
        </div>
      </div>
    `;
  }).join('') || `<div class="muted">Sin sedes.</div>`;

  document.querySelectorAll('[data-siteset]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-siteset');
      const r = await window.api.setCurrentSite(state.actor, id);
      if (!r.ok) return toast(r.message||'No se pudo');
      toast('Sede activa cambiada');
      await loadSettings();
      await refreshSites();
      await refreshActive();
    };
  });
  document.querySelectorAll('[data-siteedit]').forEach(b=>{
    b.onclick = async ()=>{
      const id = b.getAttribute('data-siteedit');
      const s = state.sites.find(x=>String(x.id)===String(id));// compat id

      if (!s) return;
      const modal = await openModal({
        title: 'Editar sede',
        okText: 'Guardar',
        bodyHtml: `
          <label>Nombre</label>
          <input id="mSiteName" value="${escapeHtml(s.name||'')}" />
          <label>Dirección</label>
          <input id="mSiteAddress" value="${escapeHtml(s.address||'')}" />
          <label>Capacidad máxima (vacío = sin límite)</label>
          <input id="mSiteCapacityMax" type="number" min="0" value="${s.capacity_max != null && s.capacity_max !== '' ? s.capacity_max : ''}" placeholder="Ej: 50" />
        `,
        onOk: async ()=>{
          const name = $('mSiteName')?.value?.trim() || '';
          const address = $('mSiteAddress')?.value?.trim() || '';
          const capacity_max = $('mSiteCapacityMax')?.value?.trim();
          if (!name) return { ok:false, message:'El nombre es obligatorio.' };
          const up = await window.api.updateSite(state.actor, id, { name, address, is_active: Number(s.is_active)===1, capacity_max: capacity_max === '' ? null : Number(capacity_max) });
          if (!up.ok) return { ok:false, message: up.message||'No se pudo' };
          return { ok:true };
        }
      });
      if (!modal.ok) return;
      toast('Sede actualizada');
      await refreshSites();
    };
  });
}

// ---------------------
// TARIFAS
// ---------------------
function centsFromInput(el){ return Math.round(Number(el.value||0)*100); }

function renderTariffList(){
  const rows = state.tariffs || [];
  $('tariffList').innerHTML = rows.map(t=>{
    const active = Number(t.is_active)===1;
    const tag = active ? `<span class="tag ok">ACTIVO</span>` : '';
    return `
      <div class="item">
        <div class="meta">
          <div class="title">${escapeHtml(t.name)} ${tag}</div>
          <div class="sub">${escapeHtml(t.vehicle_type)} • creado: ${fmtDate(t.created_at)}</div>
        </div>
        <button class="secondary" data-tselect="${t.id}">Editar</button>
      </div>
    `;
  }).join('') || `<div class="muted">Sin perfiles.</div>`;

  document.querySelectorAll('[data-tselect]').forEach(b=>{
    b.onclick = async ()=>{
      state.selectedTariffId = b.getAttribute('data-tselect');
      const t = state.tariffs.find(x=>String(x.id)===String(state.selectedTariffId));// compat id

      if (!t) return;
      const rawRules = (()=>{ try { return JSON.parse(t.rules_json||'{}'); } catch { return {}; } })();
      state.tariffDraft = { id:t.id, name:t.name, vehicle_type:t.vehicle_type, rules: toTariffRulesUI(rawRules), daily_cap_cents: Number(t.daily_cap_cents||0), is_active: Number(t.is_active)===1 };
      openTariffEditor();
    };
  });
}

function openTariffEditor(){
  $('tariffEditorHint').classList.add('hidden');
  $('tariffEditor').classList.remove('hidden');

  const d = state.tariffDraft;
  $('tariffName').value = d.name || '';
  $('tariffMode').value = (d.rules?.mode || 'HOURLY').toUpperCase();
  $('tariffDailyCap').value = String(Math.round(Number(d.daily_cap_cents||0)/100) || 0);

  const syncMode = ()=>{
    const m = $('tariffMode').value;
    if (m === 'BRACKETS') {
      $('tariffHourlyBox').classList.add('hidden');
      $('tariffBracketsBox').classList.remove('hidden');
    } else {
      $('tariffHourlyBox').classList.remove('hidden');
      $('tariffBracketsBox').classList.add('hidden');
    }
  };
  $('tariffMode').onchange = syncMode;
  syncMode();

  renderWindows();
  renderBrackets();
}

function renderWindows(){
  const d = state.tariffDraft;
  const windows = Array.isArray(d.rules?.windows) ? d.rules.windows : [];
  $('tariffWindows').innerHTML = windows.map((w, idx)=>{
    return `
      <div class="card" style="margin-top:10px;">
        <div class="grid2">
          <div><label>Nombre</label><input data-w-name="${idx}" value="${escapeHtml(w.name||'Horario')}" /></div>
          <div><label>Tipo</label>
            <select data-w-type="${idx}">
              <option value="NORMAL" ${String(w.type||'NORMAL').toUpperCase()==='NORMAL'?'selected':''}>NORMAL</option>
              <option value="DIA" ${String(w.type||'').toUpperCase()==='DIA'?'selected':''}>DIA</option>
              <option value="NOCHE" ${String(w.type||'').toUpperCase()==='NOCHE'?'selected':''}>NOCHE</option>
              <option value="FESTIVO" ${String(w.type||'').toUpperCase()==='FESTIVO'?'selected':''}>FESTIVO</option>
            </select>
          </div>
          <div><label>Inicio (HH:MM)</label><input data-w-start="${idx}" value="${escapeHtml(w.from||'00:00')}" /></div>
          <div><label>Fin (HH:MM)</label><input data-w-end="${idx}" value="${escapeHtml(w.to||'23:59')}" /></div>
          <div><label>Valor por hora</label><input type="number" data-w-rate="${idx}" value="${Math.round(Number(w.rate_cents_per_hour||0)/100)}" /></div>
          <div style="display:flex; align-items:end; justify-content:flex-end;"><button class="secondary danger" type="button" data-w-del="${idx}">Eliminar</button></div>
        </div>
      </div>
    `;
  }).join('') || `<div class="muted">Agrega un horario.</div>`;

  document.querySelectorAll('[data-w-del]').forEach(b=>{
    b.onclick = ()=>{
      const idx = Number(b.getAttribute('data-w-del'));
      d.rules.windows.splice(idx,1);
      renderWindows();
    };
  });
}

function renderBrackets(){
  const d = state.tariffDraft;
  const brackets = Array.isArray(d.rules?.brackets) ? d.rules.brackets : [];
  $('tariffBrackets').innerHTML = brackets.map((w, idx)=>{
    return `
      <div class="card" style="margin-top:10px;">
        <div class="grid2">
          <div><label>Desde (min)</label><input type="number" data-b-min="${idx}" value="${Number(w.min||0)}" /></div>
          <div><label>Hasta (min)</label><input type="number" data-b-max="${idx}" value="${Number(w.max||0)}" /></div>
          <div><label>Valor</label><input type="number" data-b-price="${idx}" value="${Math.round(Number(w.price_cents||0)/100)}" /></div>
          <div style="display:flex; align-items:end; justify-content:flex-end;"><button class="secondary danger" type="button" data-b-del="${idx}">Eliminar</button></div>
        </div>
      </div>
    `;
  }).join('') || `<div class="muted">Agrega un rango.</div>`;

  document.querySelectorAll('[data-b-del]').forEach(b=>{
    b.onclick = ()=>{
      const idx = Number(b.getAttribute('data-b-del'));
      d.rules.brackets.splice(idx,1);
      renderBrackets();
    };
  });
}

function captureTariffDraftFromUI(){
  const d = state.tariffDraft;
  d.name = $('tariffName').value.trim() || 'Perfil';
  d.rules = d.rules || {};
  d.rules.mode = $('tariffMode').value;
  d.daily_cap_cents = Math.round(Number($('tariffDailyCap').value||0)*100);

  // windows
  d.rules.windows = (Array.isArray(d.rules.windows) ? d.rules.windows : []);
  d.rules.windows = d.rules.windows.map((w, idx)=>{
    const name = document.querySelector(`[data-w-name="${idx}"]`)?.value || w.name || 'Horario';
    const type = document.querySelector(`[data-w-type="${idx}"]`)?.value || w.type || 'NORMAL';
    const from = document.querySelector(`[data-w-start="${idx}"]`)?.value || w.from || '00:00';
    const to = document.querySelector(`[data-w-end="${idx}"]`)?.value || w.to || '23:59';
    const rate = Math.round(Number(document.querySelector(`[data-w-rate="${idx}"]`)?.value||0)*100);
    return { name, type, from, to, rate_cents_per_hour: rate };
  });

  // brackets
  d.rules.brackets = (Array.isArray(d.rules.brackets) ? d.rules.brackets : []);
  d.rules.brackets = d.rules.brackets.map((b, idx)=>{
    const min = Number(document.querySelector(`[data-b-min="${idx}"]`)?.value||0);
    const max = Number(document.querySelector(`[data-b-max="${idx}"]`)?.value||0);
    const price = Math.round(Number(document.querySelector(`[data-b-price="${idx}"]`)?.value||0)*100);
    return { min, max, price_cents: price };
  });
}

async function refreshTariffs(){
  if (state.role !== 'ADMIN') {
    $('tariffList').innerHTML = `<div class="muted">Solo ADMIN.</div>`;
    return;
  }
  const vt = $('tariffVehicleType').value;
  const res = await window.api.listTariffs(state.actor, vt);
  if (!res.ok) return toast(res.message||'Error tarifas');
  state.tariffs = res.rows || [];
  renderTariffList();

  // Si el editor está abierto, re-sincroniza con lo que quedó guardado en BD.
  if (state.tariffDraft?.id) {
    const t = state.tariffs.find(x=>String(x.id)===String(state.tariffDraft.id));// compat id

    if (t) {
      const rawRules = (()=>{ try { return JSON.parse(t.rules_json||'{}'); } catch { return {}; } })();
      state.tariffDraft = {
        id: t.id,
        name: t.name,
        vehicle_type: t.vehicle_type,
        rules: toTariffRulesUI(rawRules),
        daily_cap_cents: Number(t.daily_cap_cents||0),
        is_active: Number(t.is_active)===1
      };
      openTariffEditor();
    }
  }
}

// ---------------------
// BACKUPS
// ---------------------
async function refreshBackups(){
  const res = await window.api.listBackups();
  if (!res.ok) {
    $('backupList').innerHTML = `<div class="muted">${escapeHtml(res.message||'Error')}</div>`;
    return;
  }
  const rows = res.rows || res.files || [];
  const fmtSize = (n) => {
    if (n == null || n === 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  };
  $('backupList').innerHTML = rows.map(r=>{
    const date = r.mtime != null ? new Date(r.mtime).toLocaleString() : (r.date || '');
    const size = r.size != null ? fmtSize(r.size) : (r.size || '');
    return `
    <div class="item">
      <div class="meta">
        <div class="title">${escapeHtml(r.file || r.name || '')}</div>
        <div class="sub">${escapeHtml(date)} ${size ? '• ' + size : ''}</div>
      </div>
      <button class="secondary" data-restore="${escapeHtml(r.path || '')}">Restaurar</button>
    </div>`;
  }).join('') || `<div class="muted">Sin backups.</div>`;

  document.querySelectorAll('[data-restore]').forEach(b=>{
    b.onclick = async ()=>{
      const path = b.getAttribute('data-restore');
      if (!confirm('¿Restaurar este backup? Luego debes reiniciar la app.')) return;
      const rr = await window.api.restoreBackupFrom(path);
      if (!rr.ok) return toast(rr.message||'No se pudo');
      $('backupHint').textContent = rr.message || 'Restaurado. Reinicia la app.';
      toast('Restaurado (reinicia)');
    };
  });
}

async function init(){
  // La licencia la exige el proceso principal: sin licencia no hay login.
  const licensed = await ensureLicenseOrPrompt();
  if (!licensed) {
    // El usuario pulsó "Salir" en el modal de licencia.
    toast('Este software requiere una licencia activa.');
    window.close();
    return;
  }

  // Datos de la licencia a la vista en el ingreso (útil para soporte y para pedir otra licencia).
  try {
    const st = await window.api.getLicenseStatus();
    const midRes = await window.api.getMachineId();
    const info = $('loginLicenseInfo');
    if (info && st && st.active) {
      const p = st.payload || {};
      const empresa = p.company || p.razon_social || '';
      const tipo = p.exp ? `vence el ${new Date(p.exp * 1000).toLocaleDateString('es-CO')}` : 'perpetua';
      info.textContent = `Licencia ${tipo}${empresa ? ` · ${empresa}` : ''} · Machine ID ${midRes?.machine_id || ''}`;
    }
  } catch {}

  // Wizard primera instalación: crear usuario administrador (si aplica)
  let showWizardFirst = false;
  try {
    const wizardRes = await window.api.getFirstRunWizardStatus();
    if (wizardRes && wizardRes.showWizard) showWizardFirst = true;
  } catch {}
  if (showWizardFirst) {
    $('wizardView').classList.remove('hidden');
    $('loginView').classList.add('hidden');
  } else {
    $('loginView').classList.remove('hidden');
    $('wizardView').classList.add('hidden');
  }

  // Al escribir se borra el mensaje anterior (antes quedaba "no coinciden" aunque el error fuera otro).
  ['wizardEmail', 'wizardPassword', 'wizardPasswordConfirm'].forEach((id)=>{
    $(id).addEventListener('input', ()=>{ $('wizardHint').textContent = ''; });
  });

  $('wizardForm').onsubmit = async (e)=>{
    e.preventDefault();
    const email = $('wizardEmail').value.trim();
    const pwd = $('wizardPassword').value;
    const pwd2 = $('wizardPasswordConfirm').value;
    $('wizardHint').textContent = '';
    if (!email) {
      $('wizardHint').textContent = 'Escribe el correo del administrador.';
      return;
    }
    if (pwd.length < 8) {
      $('wizardHint').textContent = 'La contraseña debe tener al menos 8 caracteres.';
      return;
    }
    if (pwd !== pwd2) {
      $('wizardHint').textContent = 'Las contraseñas no coinciden.';
      return;
    }
    const res = await window.api.createFirstAdmin(email, pwd);
    if (!res.ok) {
      $('wizardHint').textContent = res.message || 'No se pudo crear el usuario.';
      return;
    }
    if (res.recoveryCode) await showRecoveryCode(res.recoveryCode);
    $('wizardView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    toast('Usuario administrador creado. Inicia sesión.');
    // Las tarifas de fábrica son de ejemplo: cada parqueadero pone las suyas antes de cobrar.
    if ($('loginHint')) $('loginHint').textContent = 'Antes de cobrar, revisa las tarifas en Configuración: vienen en $8.000 la hora carro y $4.000 moto.';
  };

  // Mostrar aviso en login si esta PC es CLIENT (conectada al servidor)
  try {
    const cfg = await window.api.getClientConfig();
    const hint = $('loginClientHint');
    if (hint && cfg && cfg.config && cfg.config.mode === 'CLIENT') {
      hint.style.display = 'block';
    } else if (hint) hint.style.display = 'none';
  } catch {}

  document.querySelectorAll('.navbtn').forEach(btn=>{
    btn.onclick = ()=> setView(btn.getAttribute('data-view'));
  });

  $('filterActive').oninput = renderActiveLists;
  $('btnRefreshActive').onclick = refreshActive;

  // Aviso de reserva pendiente al escribir placa en Entrada
  let entryReservationTimer = null;
  async function checkEntryReservationNotice(){
    const noticeEl = $('entryReservationNotice');
    if (!noticeEl || !state.actor) return;
    const plate = ($('entryPlate')?.value || '').trim();
    if (!plate) { noticeEl.textContent = ''; noticeEl.classList.remove('reservation-ok'); return; }
    const res = await window.api.getReservationPendingByPlate(state.actor, plate);
    if (!res.ok) { noticeEl.textContent = ''; return; }
    if (res.reservation) {
      const r = res.reservation;
      const start = r.start_time ? fmtDate(r.start_time) : '';
      const end = r.end_time ? fmtDate(r.end_time) : '';
      noticeEl.innerHTML = `✓ Esta placa tiene una reserva pendiente <span class="muted">(inicio: ${escapeHtml(start)} → fin: ${escapeHtml(end)})</span>`;
      noticeEl.classList.add('reservation-ok');
      noticeEl.style.color = 'var(--success, #2e7d32)';
    } else {
      noticeEl.textContent = '';
      noticeEl.classList.remove('reservation-ok');
      noticeEl.style.color = '';
    }
  }
  $('entryPlate').oninput = ()=>{
    if (entryReservationTimer) clearTimeout(entryReservationTimer);
    const plate = ($('entryPlate')?.value || '').trim();
    if (!plate) { $('entryReservationNotice').textContent = ''; $('entryReservationNotice').classList.remove('reservation-ok'); return; }
    entryReservationTimer = setTimeout(checkEntryReservationNotice, 400);
  };
  $('entryPlate').onblur = ()=> { if (entryReservationTimer) clearTimeout(entryReservationTimer); entryReservationTimer = setTimeout(checkEntryReservationNotice, 150); };

  $('entryForm').onsubmit = async (e)=>{
    e.preventDefault();
    const plate = $('entryPlate').value;
    const vehicleType = $('entryType').value;
    const notes = $('entryNotes').value;
    const res = await window.api.registerEntry(state.actor, { plate, vehicleType, notes });
    if (!res.ok) {
      if (res.full) toast('Parqueadero lleno. No hay cupos disponibles.');
      else toast(res.message || 'No se pudo');
      return;
    }
    $('entryPlate').value='';
    $('entryNotes').value='';
    // El tipo vuelve al primero (CARRO): si quedaba en MOTO, el siguiente carro salía como moto.
    $('entryType').selectedIndex = 0;
    if ($('entryReservationNotice')) { $('entryReservationNotice').textContent = ''; $('entryReservationNotice').classList.remove('reservation-ok'); }
    toast('Entrada guardada');
    await refreshActive();
  };

  $('btnFindByPlate').onclick = async ()=>{
    const plate = $('exitPlate').value;
    const res = await window.api.findActiveByPlate(plate);
    if (!res.ok) return toast(res.message||'No encontrado');
    state.selectedVehicleId = res.row.id;
    await loadExitCalc();
  };

  $('btnConfirmExit').onclick = async ()=>{
    if (!state.selectedVehicleId) return toast('Selecciona un vehículo');
    if (!state.shift) return toast('Debes abrir caja');
    if (state.isConfirmingExit) return;

    try{
      setConfirmBusy(true);
      const pm = $('paymentMethod').value;
      const res = await window.api.confirmExit(state.actor, { vehicleId: state.selectedVehicleId, paymentMethod: pm });
      if (!res.ok) return toast(res.message||'No se pudo confirmar');

      state.lastTx = res.transaction;
      toast('Salida confirmada');
      state.selectedVehicleId = null;
      state.lastCalc = null;
      $('exitActions').classList.add('hidden');
      $('exitDetail').innerHTML = `<div class="muted">Salida registrada. Vehículo cerrado.</div>`;
      await refreshActive();
      await refreshCash();
      openTicket(state.lastTx);
    } finally {
      setConfirmBusy(false);
    }
  };

  $('btnPrintTicket').onclick = ()=>{
    if (state.lastTx) return openTicket(state.lastTx);
    if (state.lastCalc){
      const pm = $('paymentMethod').value;
      openTicket({ ...state.lastCalc, paymentMethod: pm });
      return;
    }
    toast('No hay ticket');
  };

$('btnReprintLast').onclick = async () => {
  const res = await window.api.getLastTransaction(state.actor);
  if (!res.ok) return toast(res.message || 'No se pudo reimprimir');
  openTicket(res.transaction);
};


  $('btnTicketClose').onclick = closeTicket;
  $('btnTicketPrint').onclick = async ()=>{
    const mode = $('ticketPrintMode')?.value || state.settings?.print_mode || 'WINDOWS';
    const paperWidth = $('ticketPaperWidth')?.value || state.settings?.paper_width || '80';
    const printerName = $('ticketWindowsPrinter')?.value || state.settings?.windows_printer || '';

    const tx = state.lastTx || state.lastCalc;
    if (!tx) return toast('No hay ticket');

    // Construir HTML para impresión Windows
    const html = buildTicketHtml({
      ...tx,
      paymentMethod: tx.paymentMethod || tx.payment_method,
    }, state.settings || {});

    // Construir texto ESC/POS (para modo PRO). Si falla, igual dejamos Windows.
    let escposText = '';
    try {
      const currency = tx.currency || state.settings?.currency || 'COP';
      const realMin = Number(tx.minutes || 0);
      const billedMin = Number(tx.billed_minutes ?? tx.minutes ?? 0);
      const durStr = `${formatDuration(realMin)} (cobrado ${formatDuration(billedMin)})`;
      const totalStr = fmtCents(Number(tx.amount_cents || 0), currency);

      const escposRes = await window.api.buildEscposText({
        paperWidth: String(paperWidth),
        data: {
          header: (state.settings?.ticket_company_name || '').trim() || state.settings?.ticket_header || 'MR SMARTPARKING',
          footer: state.settings?.ticket_footer || 'Gracias por su visita',
          ticket_no: tx.ticket_no,
          plate: tx.plate,
          vehicleType: tx.vehicleType || tx.vehicle_type,
          entry: fmtDate(tx.entry_time),
          exit: fmtDate(tx.exit_time),
          duration: durStr,
          total: totalStr,
          paymentMethod: tx.paymentMethod || tx.payment_method,
        }
      });

      if (escposRes?.ok) escposText = escposRes.text;
    } catch {
      // ignore
    }

    const payload = {
      mode,
      paperWidth: String(paperWidth),
      printerName: String(printerName || ''),
      windowsPrinter: String(printerName || ''),
      html,
      escposText,
      escposConn: state.settings?.escpos_conn,
      escposIp: state.settings?.escpos_ip,
      escposPort: state.settings?.escpos_port,
    };

    const r = await window.api.printTicket(payload);
    if (!r.ok) return toast(r.message || 'No se pudo imprimir');
    toast('Enviado a impresión');
    setTimeout(()=>closeTicket(), 250);
  };

  $('btnRefreshCash').onclick = refreshCash;

  $('movementForm').onsubmit = async (e)=>{
    e.preventDefault();
    const payload = {
      movementType: $('movementType').value,
      concept: $('movementConcept').value,
      amount: $('movementAmount').value
    };
    const res = await window.api.addMovement(state.actor, payload);
    if (!res.ok) return toast(res.message||'No se pudo');
    $('movementConcept').value='';
    $('movementAmount').value='';
    toast('Movimiento guardado');
    await refreshCash();
  };

  // default dates
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  $('repFrom').value = `${yyyy}-${mm}-${dd}`;
  $('repTo').value = `${yyyy}-${mm}-${dd}`;
  $('btnLoadReports').onclick = loadReports;
  $('btnSearchTickets').onclick = searchTicketsFromReports;

  // Historial por placa
  $('btnHistoryPlate').onclick = async ()=>{
    const plate = ($('historyPlate')?.value || '').trim();
    if (!plate) return toast('Escribe una placa');
    const res = await window.api.historyByPlate(state.actor, { plate });
    if (!res.ok) return toast(res.message || 'Error');
    const rows = res.rows || [];
    $('historyPlateResults').innerHTML = rows.length
      ? rows.map(r=>{
          const mins = r.minutes != null ? r.minutes : '-';
          return `
          <div class="item">
            <div class="meta">
              <div class="title">Ticket #${r.ticket_no ?? '-'} • ${escapeHtml(r.plate)} (${r.vehicle_type})</div>
              <div class="sub">${fmtDate(r.entry_time)} → ${fmtDate(r.exit_time)} • ${mins} min • ${fmtCents(r.amount_cents, state.settings?.currency||'COP')} • ${(r.status||'VALID')}</div>
            </div>
          </div>`;
        }).join('')
      : '<div class="muted">Sin resultados para esa placa.</div>';
  };

  // Export CSV
  async function downloadCsv(type){
    const from = $('repFrom')?.value;
    const to = $('repTo')?.value;
    if (!from || !to) return toast('Selecciona rango de fechas y carga reportes primero');
    const range = { from: dateToIsoStart(from), to: dateToIsoEnd(to) };
    const res = await window.api.exportReportCsv(state.actor, { type, from: range.from, to: range.to });
    if (!res.ok) return toast(res.message || 'Error');
    const blob = new Blob(['\ufeff'+res.csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = res.filename || 'reporte.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('CSV descargado');
  }
  async function downloadExcel(type){
    const from = $('repFrom')?.value;
    const to = $('repTo')?.value;
    if (!from || !to) return toast('Selecciona rango de fechas y carga reportes primero');
    const range = { from: dateToIsoStart(from), to: dateToIsoEnd(to) };
    const res = await window.api.exportReportExcel(state.actor, { type, from: range.from, to: range.to });
    if (!res.ok) {
      if (res.cancelled) return;
      return toast(res.message || 'Error al exportar');
    }
    toast('Excel guardado');
  }
  $('btnExportTxCsv').onclick = ()=> downloadCsv('tx');
  $('btnExportTxExcel').onclick = ()=> downloadExcel('tx');
  $('btnExportMovCsv').onclick = ()=> downloadCsv('mov');
  $('btnExportMovExcel').onclick = ()=> downloadExcel('mov');

  // Dashboard
  async function refreshDashboard(){
    const res = await window.api.getDashboard(state.actor);
    if (!res.ok) { $('dashboardOcupados').textContent = res.message || '-'; return; }
    const d = res.dashboard || {};
    $('dashboardOcupados').textContent = `${d.ocupados ?? 0} vehículos`;
    $('dashboardLibres').textContent = d.capacity_max != null ? `Libres: ${d.libres ?? 0} de ${d.capacity_max}` : '(sin límite de capacidad)';
    $('dashboardIngresos').textContent = fmtCents(d.ingresos_hoy_cents || 0, state.settings?.currency || 'COP');
  }
  $('btnRefreshDashboard').onclick = refreshDashboard;
  document.querySelector('.navbtn[data-view="viewDashboard"]')?.addEventListener('click', ()=>{ setTimeout(refreshDashboard, 100); });

  // settings save
  $('settingsForm').onsubmit = async (e)=>{
    e.preventDefault();
    if (state.role !== 'ADMIN') return toast('Solo ADMIN');
    const payload = {
      currency: $('setCurrency').value,
      tariff_car_cents_per_hour: String(Math.round(Number($('setCarHour').value||0)*100)),
      tariff_moto_cents_per_hour: String(Math.round(Number($('setMotoHour').value||0)*100)),
      billing_mode: $('setBillingMode').value,
      min_bill_minutes: $('setMinBill').value,
      minutes_grace: $('setMinutesGrace') ? String($('setMinutesGrace').value || '0') : '0',
      ticket_header: $('setTicketHeader').value,
      ticket_footer: $('setTicketFooter').value,
      ticket_company_name: $('setTicketCompanyName') ? $('setTicketCompanyName').value.trim() : '',
      ticket_nit: $('setTicketNit') ? $('setTicketNit').value.trim() : '',
      ticket_logo: (state.ticketLogoData !== undefined ? state.ticketLogoData : (state.settings && state.settings.ticket_logo)) || '',

      // impresión
      print_mode: $('setPrintMode').value,
      paper_width: $('setPaperWidth').value,
      windows_printer: $('setWindowsPrinter').value,
      escpos_conn: $('setEscposConn').value,
      escpos_ip: $('setEscposIp').value,
      escpos_port: $('setEscposPort').value
    };

// LAN config
try {
  const cfgRes = await window.api.getClientConfig();
  const cfg = (cfgRes && cfgRes.ok) ? cfgRes.config : { mode:'LOCAL', serverUrl:'http://127.0.0.1:4545' };
  $('lanMode').value = (cfg.mode || 'LOCAL').toUpperCase();
  $('lanServerUrl').value = cfg.serverUrl || 'http://127.0.0.1:4545';
  $('lanInfo').textContent = (cfg.mode === 'HOST')
    ? 'HOST activo: esta PC actuará como servidor al reiniciar.'
    : (cfg.mode === 'CLIENT' ? 'CLIENT activo: esta PC se conectará al servidor al reiniciar.' : 'Modo LOCAL.');
} catch {}

$('btnSaveLan').onclick = async () => {
  const mode = $('lanMode').value;
  const serverUrl = $('lanServerUrl').value.trim() || 'http://127.0.0.1:4545';
  const r = await window.api.setClientConfig({ mode, serverUrl, port: 4545 });
  if (!r.ok) return toast(r.message || 'No se pudo guardar LAN');
  toast(r.message || 'LAN guardado. Reinicia la app.');
};

    const res = await window.api.saveSettings(state.actor, payload);
    if (!res.ok) return toast(res.message||'No se guardó');
    state.ticketLogoData = undefined;
    toast('Configuración guardada');
    await loadSettings();
    await loadPrinters();
    if (state.selectedVehicleId) await loadExitCalc();
  };

  function updateTicketLogoPreview() {
    const logoPreview = $('setTicketLogoPreview');
    if (!logoPreview) return;
    const logoData = state.ticketLogoData !== undefined ? state.ticketLogoData : (state.settings && state.settings.ticket_logo) || '';
    if (logoData) {
      const img = document.createElement('img');
      img.alt = 'Logo';
      img.style.cssText = 'max-width:120px;max-height:60px;object-fit:contain;';
      img.src = logoData;
      logoPreview.innerHTML = '';
      logoPreview.appendChild(img);
      logoPreview.style.display = '';
    } else {
      logoPreview.innerHTML = '';
      logoPreview.style.display = 'none';
    }
  }
  if ($('setTicketLogoFile')) {
    $('setTicketLogoFile').onchange = function() {
      const file = this.files && this.files[0];
      if (!file || !file.type.startsWith('image/')) return;
      const r = new FileReader();
      r.onload = function() { state.ticketLogoData = r.result; updateTicketLogoPreview(); };
      r.readAsDataURL(file);
    };
  }
  if ($('btnRemoveTicketLogo')) {
    $('btnRemoveTicketLogo').onclick = function() { state.ticketLogoData = ''; updateTicketLogoPreview(); };
  }

  // users
  $('btnRefreshUsers').onclick = refreshUsers;
  $('userForm').onsubmit = async (e)=>{
    e.preventDefault();
    const payload = {
      email: $('newUserEmail').value,
      role: $('newUserRole').value,
      tempPassword: $('newUserPass').value
    };
    const res = await window.api.createUser(state.actor, payload);
    if (!res.ok) return toast(res.message||'No se pudo crear');
    const hint = $('userCreateHint');
    clearTimeout(window.__userHintTimer);
    if (payload.tempPassword.trim()) {
      // La escribió el administrador: no se repite en pantalla.
      hint.textContent = 'Usuario creado con la clave que escribiste. Entrégasela al usuario.';
    } else {
      // Generada por el programa: se muestra una sola vez y se borra al minuto.
      hint.textContent = `Usuario creado. Clave generada: ${res.tempPassword} (anótala, no se vuelve a mostrar)`;
      window.__userHintTimer = setTimeout(()=>{ hint.textContent = 'Usuario creado.'; }, 60000);
    }
    $('newUserEmail').value='';
    $('newUserPass').value='';
    await refreshUsers();
  };

  // change password
  $('btnChangePass').onclick = ()=> $('passDialog').showModal();
  $('btnSavePass').onclick = async (e)=>{
    e.preventDefault();
    const oldP = $('oldPass').value;
    const newP = $('newPass').value;
    const newP2 = $('newPass2').value;
    if (newP !== newP2) return toast('Nueva clave no coincide');
    if ((newP||'').length < 6) return toast('Mínimo 6 caracteres');

    const res = await window.api.changePassword(state.actor, oldP, newP);
    if (!res.ok) return toast(res.message||'No se pudo');
    $('passDialog').close();
    $('oldPass').value=''; $('newPass').value=''; $('newPass2').value='';
    toast('Clave cambiada');
  };

  // licencia y código de recuperación (solo admin, en este PC)
  $('btnRecoveryCode').onclick = async ()=>{
    if (!confirm('Se generará un código nuevo y el anterior dejará de servir. ¿Continuar?')) return;
    const r = await window.api.generateRecoveryCode();
    if (!r.ok) return toast(r.message||'No se pudo');
    await showRecoveryCode(r.recoveryCode);
  };
  $('btnReleaseLicense').onclick = async ()=>{
    if (!confirm('Esta licencia se liberará para usarla en otro computador y este dejará de funcionar. ¿Continuar?')) return;
    const r = await window.api.releaseLicense();
    if (!r.ok) return toast(r.message||'No se pudo liberar');
    alert('Licencia liberada. Ya puedes activarla en el otro computador con la misma clave de producto.');
    window.location.reload();
  };

  // backup
  $('btnExportDb').onclick = async ()=>{
    const r = await window.api.exportDb();
    if (!r.ok) return toast(r.message||'No exportó');
    toast('Exportado');
  };
  $('btnImportDb').onclick = async ()=>{
    const r = await window.api.importDb();
    toast(r.message||'Importado');
  };

  // backup wizard
  $('btnRefreshBackups').onclick = refreshBackups;
  $('btnExportBackup').onclick = async ()=>{
    const folder = await window.api.pickFolder();
    if (!folder.ok) return toast(folder.message||'Cancelado');
    const r = await window.api.exportBackupTo(folder.path);
    if (!r.ok) return toast(r.message||'No exportó');
    $('backupHint').textContent = r.message || 'Exportado';
    toast('Exportado');
  };
  $('btnRestoreFromFile').onclick = async ()=>{
    const file = await window.api.pickDbFile();
    if (!file.ok) return toast(file.message||'Cancelado');
    if (!confirm('¿Restaurar desde este archivo? Luego reinicia la app.')) return;
    const r = await window.api.restoreBackupFrom(file.path);
    if (!r.ok) return toast(r.message||'No se pudo');
    $('backupHint').textContent = r.message || 'Restaurado. Reinicia la app.';
    toast('Restaurado (reinicia)');
  };

  // abonados
  $('btnRefreshSubs').onclick = async ()=>{ await refreshSubscribers(); toast('Abonados actualizados'); };
  $('subFilter').oninput = renderSubscribers;
  $('subForm').onsubmit = async (e)=>{
    e.preventDefault();
    if (state.role !== 'ADMIN') return toast('Solo ADMIN');
    const primary = ($('subPlate').value || '').trim();
    const extras = ($('subPlatesExtra').value || '').split(',').map(s=>s.trim()).filter(Boolean);
    const plates = [primary, ...extras].map(p=>p.trim().toUpperCase()).filter(Boolean);
    const payload = {
      name: $('subName').value,
      plates,
      valid_until: $('subExpires').value,
      special_rate_cents_per_hour: String(Math.round(Number($('subSpecial').value||0)*100)),
      is_active: true
    };
    const r = await window.api.createSubscriber(state.actor, payload);
    if (!r.ok) return toast(r.message||'No se pudo');
    $('subName').value=''; $('subPlate').value=''; $('subPlatesExtra').value=''; $('subExpires').value=''; $('subSpecial').value='0';
    toast('Abonado guardado');
    await refreshSubscribers();
  };

  // sedes
  $('btnRefreshSites').onclick = refreshSites;
  $('siteForm').onsubmit = async (e)=>{
    e.preventDefault();
    if (state.role !== 'ADMIN') return toast('Solo ADMIN');
    const cap = $('siteCapacityMax')?.value?.trim();
    const payload = {
      name: $('siteName').value,
      address: $('siteAddress').value,
      capacity_max: cap === '' ? null : Number(cap)
    };
    const r = await window.api.createSite(state.actor, payload);
    if (!r.ok) return toast(r.message||'No se pudo');
    $('siteName').value=''; $('siteAddress').value=''; if ($('siteCapacityMax')) $('siteCapacityMax').value='';
    toast('Sede creada');
    await refreshSites();
  };

  // reservas
  $('btnRefreshReservations').onclick = refreshReservations;
  if ($('reservationFilter')) $('reservationFilter').onchange = refreshReservations;
  document.querySelector('.navbtn[data-view="viewReservations"]')?.addEventListener('click', ()=>{
    const now = new Date();
    const end = new Date(now.getTime() + 60 * 60 * 1000);
    const toIso = (d)=> d.toISOString().slice(0, 16);
    if ($('resStart')) $('resStart').value = toIso(now);
    if ($('resEnd')) $('resEnd').value = toIso(end);
    setTimeout(refreshReservations, 100);
  });
  $('reservationForm').onsubmit = async (e)=>{
    e.preventDefault();
    const plate = ($('resPlate')?.value || '').trim();
    if (!plate) return toast('Ingresa la placa');
    const startVal = $('resStart')?.value;
    const endVal = $('resEnd')?.value;
    if (!startVal || !endVal) return toast('Indica fecha y hora de inicio y fin');
    const start_time = new Date(startVal).toISOString();
    const end_time = new Date(endVal).toISOString();
    if (new Date(endVal) <= new Date(startVal)) return toast('La fecha/hora de fin debe ser posterior a la de inicio');
    const payload = {
      plate,
      vehicle_type: $('resVehicleType')?.value || 'CARRO',
      start_time,
      end_time,
      notes: ($('resNotes')?.value || '').trim() || undefined
    };
    const r = await window.api.createReservation(state.actor, payload);
    if (!r.ok) return toast(r.message || 'No se pudo crear la reserva');
    $('resPlate').value = ''; $('resNotes').value = '';
    const n = new Date(); const endDefault = new Date(n.getTime() + 60 * 60 * 1000);
    if ($('resStart')) $('resStart').value = n.toISOString().slice(0, 16);
    if ($('resEnd')) $('resEnd').value = endDefault.toISOString().slice(0, 16);
    toast('Reserva creada');
    await refreshReservations();
  };

  // tarifas
  $('tariffVehicleType').onchange = refreshTariffs;
  $('btnRefreshTariffs').onclick = async ()=>{ await refreshTariffs(); toast('Tarifas actualizadas'); };
  $('btnNewTariff').onclick = async ()=>{
    if (state.role !== 'ADMIN') return toast('Solo ADMIN');
    const vt = $('tariffVehicleType').value;
    const modal = await openModal({
      title: 'Nuevo perfil de tarifa',
      okText: 'Crear',
      bodyHtml: `
        <label>Nombre</label>
        <input id="mTarName" value="${escapeHtml(`Perfil ${vt}`)}" />
        <div class="muted small" style="margin-top:8px;">Luego puedes editar horarios/rangos y activar el perfil.</div>
      `,
      onOk: async ()=>{
        const name = $('mTarName')?.value?.trim() || '';
        if (!name) return { ok:false, message:'El nombre es obligatorio.' };
        const payload = {
          vehicle_type: vt,
          name,
          daily_cap_cents: 0,
          rules: {
            mode: 'HOURLY',
            rounding_minutes: 60,
            windows: [{ name:'Horario', type:'NORMAL', from:'00:00', to:'23:59', rate_cents_per_hour: Math.round(Number(vt==='MOTO'?state.settings.tariff_moto_cents_per_hour:state.settings.tariff_car_cents_per_hour)||0) }],
            brackets: []
          }
        };
        const r = await window.api.createTariff(state.actor, payload);
        if (!r.ok) return { ok:false, message: r.message||'No se pudo' };
        return { ok:true };
      }
    });
    if (!modal.ok) return;
    toast('Perfil creado');
    await refreshTariffs();
  };
  $('btnAddWindow').onclick = ()=>{
    if (!state.tariffDraft) return;
    state.tariffDraft.rules.windows = Array.isArray(state.tariffDraft.rules.windows)?state.tariffDraft.rules.windows:[];
    state.tariffDraft.rules.windows.push({ name:'Horario', type:'NORMAL', from:'00:00', to:'23:59', rate_cents_per_hour: 0 });
    renderWindows();
  };
  $('btnAddBracket').onclick = ()=>{
    if (!state.tariffDraft) return;
    state.tariffDraft.rules.brackets = Array.isArray(state.tariffDraft.rules.brackets)?state.tariffDraft.rules.brackets:[];
    state.tariffDraft.rules.brackets.push({ min:0, max:60, price_cents: 0 });
    renderBrackets();
  };
  $('btnSaveTariff').onclick = async ()=>{
    if (!state.tariffDraft) return;
    captureTariffDraftFromUI();
    const payload = {
      name: state.tariffDraft.name,
      vehicle_type: state.tariffDraft.vehicle_type,
      daily_cap_cents: Number(state.tariffDraft.daily_cap_cents||0),
      rules: state.tariffDraft.rules
    };
    const r = await window.api.updateTariff(state.actor, state.tariffDraft.id, payload);
    if (!r.ok) return toast(r.message||'No se pudo');
    toast('Guardado');
    await refreshTariffs();
  };
  $('btnSetActiveTariff').onclick = async ()=>{
    if (!state.tariffDraft) return;
    const r = await window.api.setActiveTariff(state.actor, state.tariffDraft.id);
    if (!r.ok) return toast(r.message||'No se pudo');
    toast('Perfil activo');
    await refreshTariffs();
  };

  $('btnCloseTariffEditor').onclick = ()=>{
    state.tariffDraft = null;
    state.selectedTariffId = null;
    $('tariffEditor').classList.add('hidden');
    $('tariffEditorHint').classList.remove('hidden');
  };
}

function bootApp() {
  attachLoginHandlers();
  init();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootApp);
} else {
  bootApp();
}
