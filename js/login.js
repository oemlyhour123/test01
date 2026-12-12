/* ==========================================================================
   RRMS — Welcome & Login page controller (Apple Desktop UX)
   ========================================================================== */
(function () {
  'use strict';

  var I18n, Auth, UI, Icons, Config, Motion;
  var langIndicator = null;
  var activeErrorKey = '';

  function t(key, params) { return I18n.t(key, params); }

  function setError(message, key) {
    activeErrorKey = key || '';
    var error = document.getElementById('formError');
    if (!error) return;
    if (message) {
      error.textContent = message;
      error.hidden = false;
    } else {
      error.hidden = true;
      error.textContent = '';
    }
  }

  function setLoading(loading) {
    var button = document.getElementById('submitButton');
    if (!button) return;
    button.disabled = loading;
    button.classList.toggle('is-loading', loading);
    var spinner = button.querySelector('.spinner');
    if (spinner) spinner.hidden = !loading;
    var label = button.querySelector('.button-label');
    if (label) label.textContent = loading ? t('login.signingIn') : t('login.signIn');
  }

  function setGoogleLoading(loading) {
    var button = document.getElementById('googleSignInBtn');
    if (!button) return;
    button.disabled = loading;
    button.classList.toggle('is-loading', loading);
    var spinner = button.querySelector('.spinner');
    if (spinner) spinner.hidden = !loading;
    var mark = button.querySelector('.google-mark');
    if (mark) mark.hidden = !!loading;
    var label = button.querySelector('.button-label');
    if (label) label.textContent = loading ? t('login.googleSigningIn') : t('login.googleSignIn');
  }

  function goDashboard() {
    window.location.replace('pages/dashboard.html');
  }

  function updatePasswordToggle() {
    var input = document.getElementById('password');
    var button = document.getElementById('togglePassword');
    if (!input || !button) return;
    var visible = input.type === 'text';
    button.setAttribute('aria-label', visible ? t('login.hidePassword') : t('login.showPassword'));
    button.innerHTML = Icons.svg(visible ? 'eyeOff' : 'eye', 18);
  }

  function updateLanguageButtons(immediate) {
    var lang = I18n.getLanguage();
    document.querySelectorAll('[data-lang-inline]').forEach(function (button) {
      button.classList.toggle('is-active', button.getAttribute('data-lang-inline') === lang);
    });
    if (langIndicator) langIndicator.update(!!immediate);
    document.title = t('login.documentTitle');
    updatePasswordToggle();
    var label = document.querySelector('#submitButton .button-label');
    if (label) label.textContent = t('login.signIn');
    var googleLabel = document.querySelector('#googleSignInBtn .button-label');
    if (googleLabel) googleLabel.textContent = t('login.googleSignIn');
    if (activeErrorKey) setError(t(activeErrorKey), activeErrorKey);
  }

  function errorKeyForCode(code) {
    if (code === 'unauthorized') return 'login.errorUnauthorized';
    if (code === 'session_expired') return 'login.errorSessionExpired';
    if (code === 'oauth_failed') return 'login.errorOAuthFailed';
    return '';
  }

  function cleanErrorUrl() {
    try {
      if (window.history && typeof window.history.replaceState === 'function' && window.location) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch (err) { /* ignore */ }
  }

  function removeElement(node) {
    if (node && node.parentNode) node.parentNode.removeChild(node);
  }

  function init() {
    I18n = RRMS.I18n;
    Auth = RRMS.Auth;
    UI = RRMS.UI;
    Icons = RRMS.Icons;
    Config = RRMS.Config;
    Motion = RRMS.Motion;

    if (Motion) {
      Motion.initTheme();
      Motion.initPressFeedback();
    }

    I18n.init();
    Icons.hydrate(document);
    document.title = t('login.documentTitle');

    var seg = document.getElementById('loginLangSegment');
    if (seg && Motion) {
      seg.classList.add('has-indicator');
      langIndicator = Motion.attachSlidingIndicator(seg, 'button', '.is-active', { axis: 'x', response: 0.28 });
    }
    updateLanguageButtons(true);

    var passwordFields = document.getElementById('passwordFields');
    var demoBox = document.getElementById('demoBox');
    var googleOnly = Auth && typeof Auth.isGoogleOnly === 'function' ? Auth.isGoogleOnly() : false;
    if (!Config.demoMode && googleOnly) {
      removeElement(passwordFields);
    }
    if (!Config.demoMode) {
      removeElement(demoBox);
    }

    var urlError = Auth && typeof Auth.parseAuthErrorFromUrl === 'function'
      ? Auth.parseAuthErrorFromUrl(window.location)
      : null;
    if (urlError) {
      var errKey = errorKeyForCode(urlError);
      if (errKey) setError(t(errKey), errKey);
      cleanErrorUrl();
    } else if (Auth && typeof Auth.init === 'function') {
      Auth.init().then(function (session) {
        if (session) goDashboard();
      }).catch(function () { /* stay on login page */ });
    }

    var themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn && Motion) {
      themeBtn.addEventListener('click', function () {
        Motion.toggleTheme();
      });
    }

    document.querySelectorAll('[data-lang-inline]').forEach(function (button) {
      button.addEventListener('click', function () {
        I18n.setLanguage(button.getAttribute('data-lang-inline'));
        I18n.apply(document);
        updateLanguageButtons(false);
      });
    });

    var googleBtn = document.getElementById('googleSignInBtn');
    if (googleBtn) {
      googleBtn.addEventListener('click', function () {
        setError('');
        setGoogleLoading(true);
        Auth.signInWithGoogle().catch(function (err) {
          setGoogleLoading(false);
          if (err && err.message === 'DEMO_MODE_GOOGLE_UNAVAILABLE') {
            setError(t('login.googleDemoUnavailable'), 'login.googleDemoUnavailable');
          } else {
            setError(t('login.errorOAuthFailed'), 'login.errorOAuthFailed');
          }
        });
      });
    }

    var form = document.getElementById('loginForm');
    var email = document.getElementById('email');
    var password = document.getElementById('password');

    var toggle = document.getElementById('togglePassword');
    if (toggle) {
      toggle.addEventListener('click', function () {
        if (!password) return;
        password.type = password.type === 'password' ? 'text' : 'password';
        updatePasswordToggle();
      });
    }

    var demoFill = document.getElementById('demoFill');
    if (demoFill) {
      demoFill.addEventListener('click', function () {
        if (email) email.value = Config.demoCredentials.email;
        if (password) password.value = Config.demoCredentials.password;
        setError('');
        if (email) email.focus();
      });
    }

    var demoLogin = document.getElementById('demoLogin');
    if (demoLogin) {
      demoLogin.addEventListener('click', function () {
        if (Auth.signInDemo()) goDashboard();
      });
    }

    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        if (!email || !password) {
          if (googleBtn) googleBtn.click();
          return;
        }
        setError('');
        var emailValue = email.value.trim();
        var passwordValue = password.value;
        if (!emailValue || !passwordValue) {
          setError(t('login.required'), 'login.required');
          if (!emailValue) email.focus();
          else password.focus();
          return;
        }
        setLoading(true);
        Auth.signIn(emailValue, passwordValue).then(function () {
          goDashboard();
        }).catch(function (err) {
          setLoading(false);
          if (err && err.message === 'INVALID_CREDENTIALS') {
            setError(t('login.invalid'), 'login.invalid');
          } else if (err && err.message === 'GOOGLE_ONLY_AUTH') {
            setError(t('login.errorGoogleOnly'), 'login.errorGoogleOnly');
          } else if (err && err.message === 'UNAUTHORIZED') {
            setError(t('login.errorUnauthorized'), 'login.errorUnauthorized');
          } else {
            setError(t('common.error'), 'common.error');
          }
          password.focus();
          password.select();
        });
      });
    }

    if (email) email.focus();
    else if (googleBtn) googleBtn.focus();

    document.addEventListener('rrms:language', function () {
      updateLanguageButtons(false);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
