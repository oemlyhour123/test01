/* ==========================================================================
   RRMS — Application configuration
   --------------------------------------------------------------------------
   Phases 2–7 run in demo mode with deterministic sample records plus browser-
   local management changes. To connect Supabase later:
     1. Set demoMode to false.
     2. Fill in supabase.url and supabase.anonKey (NEVER the service-role key).
     3. Run database/schema.sql and database/seed.sql in the Supabase SQL editor.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  var Config = {
    version: '0.7.0',
    phase: 7,
    demoMode: false,

    supabase: {
      url: 'https://nxypzumkkkcfblkhmbtd.supabase.co',
      anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im54eXB6dW1ra2tjZmJsa2htYnRkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NDgyNjYsImV4cCI6MjExMjQyNDI2Nn0.01ROdtfDyYV0mpywjxKj3avzxGgP-WyqWdXt3gpNsE8',
      jsUrl: 'assets/vendor/supabase.umd.js'
    },

    auth: {
      googleOnly: true,
      redirectPath: 'pages/dashboard.html',
      adminAccountsFunction: 'admin-accounts'
    },

    defaultLanguage: 'km',
    languages: ['km', 'en'],

    currency: 'USD',
    secondaryCurrency: 'KHR',
    usdToKhr: 4100,
    locale: 'en-US',

    invoiceDueDay: 5,
    sessionHours: 12,

    demoCredentials: {
      email: 'admin@rrms.local',
      password: 'rrms2026'
    },

    keys: {
      language: 'rrms.lang',
      session: 'rrms.session',
      sidebar: 'rrms.sidebar.collapsed',
      sidebarWidth: 'rrms.sidebar.width',
      theme: 'rrms.theme',
      demoData: 'rrms.demo.v2'
    },

    isSupabaseConfigured: function () {
      return !Config.demoMode &&
        /^https?:\/\//.test(Config.supabase.url) &&
        Config.supabase.anonKey.length > 20;
    },

    appName: function (lang) {
      return lang === 'en'
        ? 'Lotus Residence — Residential Rental Management'
        : 'Lotus Residence — ប្រព័ន្ធគ្រប់គ្រងការជួលបន្ទប់';
    }
  };

  RRMS.Config = Config;
})();
