/* ==========================================================================
   RBMS — Shared form validation rules
   --------------------------------------------------------------------------
   Pure, DOM-free validation used by the management forms and Settings. The
   Store remains the enforcement seam; this module only produces the inline
   messages and first-invalid focus before a write is attempted.

   Rule shape:
     { name, required, type, min, max, integer, minField, minDigits,
       code, when(values), validate(value, values) }
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  function isEmpty(value) {
    return value === null || value === undefined || String(value).trim() === '';
  }

  function isDate(value) {
    var text = String(value === null || value === undefined ? '' : value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    var parts = text.split('-');
    var year = Number(parts[0]);
    var month = Number(parts[1]);
    var day = Number(parts[2]);
    var date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day;
  }

  function isEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
  }

  function digits(value) {
    return String(value === null || value === undefined ? '' : value).replace(/\D/g, '');
  }

  function makeError(rule, code, params) {
    return {
      name: rule.name,
      code: rule.code || code,
      params: params || {}
    };
  }

  function validate(values, rules) {
    var source = values || {};
    var errors = [];

    (rules || []).forEach(function (rule) {
      if (!rule || !rule.name) return;
      if (typeof rule.when === 'function' && !rule.when(source)) return;

      var raw = source[rule.name];
      var value = raw === null || raw === undefined ? '' : raw;

      if (rule.required && isEmpty(value)) {
        errors.push(makeError(rule, 'required'));
        return;
      }
      if (isEmpty(value)) return;

      if (rule.type === 'number') {
        var number = Number(value);
        if (!isFinite(number)) {
          errors.push(makeError(rule, 'number'));
          return;
        }
        if (rule.integer && Math.floor(number) !== number) {
          errors.push(makeError(rule, 'integer'));
        }
        if (rule.min !== undefined && number < rule.min) {
          errors.push(makeError(rule, 'min', { min: rule.min }));
        }
        if (rule.max !== undefined && number > rule.max) {
          errors.push(makeError(rule, 'max', { max: rule.max }));
        }
      }

      if (rule.type === 'date' && !isDate(value)) {
        errors.push(makeError(rule, 'date'));
      }

      if (rule.type === 'email' && !isEmail(value)) {
        errors.push(makeError(rule, 'email'));
      }

      if (rule.type === 'phone' && digits(value).length < (rule.minDigits || 8)) {
        errors.push(makeError(rule, 'phone'));
      }

      if (rule.minField) {
        var other = source[rule.minField];
        if (!isEmpty(other)) {
          if (rule.type === 'date' && String(value) < String(other)) {
            errors.push(makeError(rule, 'dateOrder'));
          } else if (rule.type === 'number' && Number(value) < Number(other)) {
            errors.push(makeError(rule, 'min', { min: other }));
          }
        }
      }

      if (typeof rule.validate === 'function') {
        var custom = rule.validate(value, source);
        if (custom) {
          errors.push(typeof custom === 'string'
            ? makeError(rule, custom)
            : {
              name: custom.name || rule.name,
              code: custom.code || 'invalid',
              params: custom.params || {}
            });
        }
      }
    });

    return {
      ok: errors.length === 0,
      errors: errors,
      first: errors.length ? errors[0] : null
    };
  }

  function messageKey(error) {
    return 'validation.' + ((error && error.code) || 'invalid');
  }

  RRMS.Validation = {
    isEmpty: isEmpty,
    isDate: isDate,
    isEmail: isEmail,
    validate: validate,
    messageKey: messageKey
  };
})();
