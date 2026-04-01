/**
 * Mínimo handler de login que se carga antes que app.js.
 * Se registra en document (capture) para ejecutarse primero y dar feedback
 * inmediato ("Verificando...") al hacer clic en Entrar.
 */
(function () {
  function attachLoginClick() {
    var loginView = document.getElementById('loginView');
    if (!loginView) return;

    document.addEventListener('click', function loginDocCapture(e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var btn = t.id === 'loginSubmitBtn' ? t : t.closest('#loginSubmitBtn');
      if (!btn) return;
      if (loginView.classList.contains('hidden')) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      var hint = document.getElementById('loginHint');
      btn.textContent = 'Verificando...';
      btn.disabled = true;
      if (hint) hint.textContent = 'Verificando...';

      if (typeof window.doLogin === 'function') {
        window.doLogin().finally(function () {
          btn.disabled = false;
          btn.textContent = 'Entrar';
        });
      } else {
        if (hint) hint.textContent = 'Abre la app con Electron (npm start), no en el navegador.';
        btn.disabled = false;
        btn.textContent = 'Entrar';
      }
    }, true);

    var form = document.getElementById('loginForm');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = document.getElementById('loginSubmitBtn');
        if (btn && !loginView.classList.contains('hidden')) {
          btn.click();
        }
        return false;
      }, true);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachLoginClick);
  } else {
    attachLoginClick();
  }
})();
