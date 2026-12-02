/* Basic, opt-in analytics. No Google script or request before consent. */
(() => {
  'use strict';
  const measurementId = 'G-R56G0E8T1J';
  const storageKey = 'mwp-analytics-consent-v1';
  const lifetime = 180 * 24 * 60 * 60 * 1000;
  const disableKey = 'ga-disable-' + measurementId;
  const production = ['mikkelwintherpedersen.dk', 'www.mikkelwintherpedersen.dk'].includes(location.hostname);
  const panel = document.getElementById('analytics-consent');
  const settings = document.querySelector('[data-consent-settings]');
  const close = document.querySelector('[data-consent-close]');
  const status = document.getElementById('consent-status');
  if (!panel || !settings || !close || !status) return;

  let started = false;
  let expiryTimer;
  let returnFocus = false;
  window[disableKey] = true;

  function readChoice() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (saved && saved.version === 1 && ['granted', 'denied'].includes(saved.value) &&
          Number.isFinite(saved.expiresAt) && saved.expiresAt > Date.now() &&
          saved.expiresAt <= Date.now() + lifetime) return saved;
    } catch (_) { /* Unavailable storage is never permission to track. */ }
    return null;
  }
  let choice = readChoice();

  function removeCookies() {
    const domains = ['', location.hostname, '.' + location.hostname,
      'mikkelwintherpedersen.dk', '.mikkelwintherpedersen.dk'];
    const paths = ['/', '/en', '/en/'];
    for (const cookie of document.cookie.split(';')) {
      const name = cookie.trim().split('=')[0];
      if (!/^_ga(?:_|$)/.test(name)) continue;
      for (const domain of domains) for (const path of paths) {
        document.cookie = name + '=; Max-Age=0; Path=' + path +
          (domain ? '; Domain=' + domain : '') + '; SameSite=Lax; Secure';
      }
    }
  }

  function showPanel(fromSettings = false) {
    returnFocus = fromSettings;
    status.hidden = !choice;
    status.textContent = choice ? status.dataset[choice.value] : '';
    close.hidden = !choice;
    panel.hidden = false;
    settings.setAttribute('aria-expanded', 'true');
    if (fromSettings) panel.querySelector('[data-consent="denied"]').focus();
  }
  function hidePanel() {
    panel.hidden = true;
    settings.setAttribute('aria-expanded', 'false');
    if (returnFocus || panel.contains(document.activeElement)) settings.focus({preventScroll: true});
    returnFocus = false;
  }

  function cleanUrl(value) {
    try { const url = new URL(value); return url.origin + url.pathname; }
    catch (_) { return ''; }
  }
  function startAnalytics() {
    if (started || !production || choice?.value !== 'granted') return;
    started = true;
    window[disableKey] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', {
      analytics_storage: 'denied', ad_storage: 'denied',
      ad_user_data: 'denied', ad_personalization: 'denied'
    });
    window.gtag('consent', 'update', {analytics_storage: 'granted'});
    window.gtag('set', 'ads_data_redaction', true);
    window.gtag('set', 'url_passthrough', false);
    window.gtag('js', new Date());
    window.gtag('config', measurementId, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_expires: Math.max(1, Math.floor((choice.expiresAt - Date.now()) / 1000)),
      cookie_update: false,
      cookie_flags: 'SameSite=Lax;Secure',
      page_location: cleanUrl(location.href),
      page_referrer: cleanUrl(document.referrer)
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
    document.head.appendChild(script);
  }

  function stopAnalytics() {
    window[disableKey] = true;
    removeCookies();
    // Reload removes the loaded library and its automatic event listeners.
    // The disabled flag blocks collection during unload; the saved rejection
    // prevents the library from loading on the new page.
    if (started) location.reload();
  }
  function scheduleExpiry() {
    clearTimeout(expiryTimer);
    if (!choice) return;
    const remaining = choice.expiresAt - Date.now();
    if (remaining <= 0) {
      choice = null;
      try { localStorage.removeItem(storageKey); } catch (_) {}
      stopAnalytics();
      showPanel();
      return;
    }
    expiryTimer = setTimeout(scheduleExpiry, Math.min(remaining, 2147483647));
  }
  function choose(value) {
    choice = {version: 1, value, expiresAt: Date.now() + lifetime};
    try { localStorage.setItem(storageKey, JSON.stringify(choice)); } catch (_) {}
    hidePanel();
    if (value === 'granted') startAnalytics(); else stopAnalytics();
    scheduleExpiry();
  }

  settings.hidden = false;
  settings.addEventListener('click', () => showPanel(true));
  close.addEventListener('click', hidePanel);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && choice) hidePanel();
  });
  for (const button of panel.querySelectorAll('[data-consent]')) {
    button.addEventListener('click', () => choose(button.dataset.consent));
  }
  // Keep the choice consistent between Danish/English pages and open tabs.
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    choice = readChoice();
    if (choice?.value === 'granted') startAnalytics(); else stopAnalytics();
    if (choice) hidePanel(); else showPanel();
    scheduleExpiry();
  });
  document.addEventListener('visibilitychange', scheduleExpiry);
  document.addEventListener('click', event => {
    scheduleExpiry();
    if (choice?.value !== 'granted' || !started || window[disableKey]) return;
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/downloads/')) return;
    const filename = url.pathname.split('/').pop();
    let name;
    if (/^CV-.*\.pdf$/i.test(filename)) name = 'cv_download';
    else if (/\.(jpe?g|png|webp)$/i.test(filename)) name = 'press_photo_download';
    else if (/biograf|biograph/i.test(filename)) name = 'biography_download';
    if (!name) return;
    window.gtag('event', name, {
      send_to: measurementId,
      file_name: filename,
      file_extension: filename.split('.').pop().toLowerCase(),
      link_url: cleanUrl(url.href),
      page_language: document.documentElement.lang,
      transport_type: 'beacon'
    });
  });

  if (choice?.value === 'granted') startAnalytics(); else removeCookies();
  if (!choice) showPanel();
  scheduleExpiry();
})();
