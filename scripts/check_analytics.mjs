// Run with: node --test scripts/check_analytics.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../assets/analytics.js', import.meta.url), 'utf8');
const key = 'mwp-analytics-consent-v1';
const id = 'G-R56G0E8T1J';
const days = 180 * 86400 * 1000;

function browser({saved, host = 'mikkelwintherpedersen.dk', storageBlocked = false} = {}) {
  const listeners = new Map();
  class Element {
    constructor(dataset = {}) { this.dataset = dataset; this.hidden = true; this.listeners = {}; this.attrs = {}; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    setAttribute(name, value) { this.attrs[name] = value; }
    focus() { document.activeElement = this; }
    contains(element) { return [accept, reject, close].includes(element); }
    querySelector() { return reject; }
    querySelectorAll() { return [accept, reject]; }
    click() { this.listeners.click?.({target: this}); }
  }
  const panel = new Element(), settings = new Element(), close = new Element();
  const status = new Element({granted: 'On', denied: 'Off'});
  const accept = new Element({consent: 'granted'}), reject = new Element({consent: 'denied'});
  const scripts = [], cookieWrites = [], storage = new Map();
  if (saved !== undefined) storage.set(key, typeof saved === 'string' ? saved : JSON.stringify(saved));
  const document = {
    documentElement: {lang: 'da'}, activeElement: null,
    referrer: 'https://www.linkedin.com/feed/?private=hidden',
    getElementById: name => ({'analytics-consent': panel, 'consent-status': status}[name]),
    querySelector: name => ({'[data-consent-settings]': settings, '[data-consent-close]': close}[name]),
    addEventListener: (name, fn) => listeners.set('document:' + name, fn),
    createElement: () => ({}), head: {appendChild: script => scripts.push(script)},
    get cookie() { return '_ga=previous; _ga_R56G0E8T1J=previous; other=keep'; },
    set cookie(value) { cookieWrites.push(value); }
  };
  const location = {hostname: host, origin: 'https://' + host, pathname: '/press.html',
    href: 'https://' + host + '/press.html?email=private#hidden', reloads: 0,
    reload() { this.reloads++; }};
  const window = {addEventListener: (name, fn) => listeners.set('window:' + name, fn)};
  const localStorage = {
    getItem: name => { if(storageBlocked) throw Error('blocked'); return storage.get(name) ?? null; },
    setItem: (name, value) => { if(storageBlocked) throw Error('blocked'); storage.set(name,value); },
    removeItem: name => storage.delete(name)
  };
  let now = Date.now();
  class Clock extends Date { static now() { return now; } }
  vm.runInNewContext(source, {window, document, location, localStorage, URL, Date: Clock,
    setTimeout: () => 1, clearTimeout: () => {} });
  return {window, document, location, scripts, cookieWrites, storage, panel, settings, close, status, accept, reject,
    commands: () => Array.from(window.dataLayer || [], item => Array.from(item)),
    clickLink(path) { listeners.get('document:click')({target: {closest: () => ({href: new URL(path,location.href).href})}}); },
    sync(value) { if(value) storage.set(key,JSON.stringify(value)); else storage.delete(key); listeners.get('window:storage')({key}); },
    expire() { now += days + 1; listeners.get('document:visibilitychange')(); }
  };
}
const choice = value => ({version: 1, value, expiresAt: Date.now() + days - 1000});

test('new or invalid consent never loads Google or sends download events', () => {
  for(const saved of [undefined, '{broken', {...choice('granted'), version: 2}, {...choice('granted'),expiresAt: 1}]) {
    const b = browser({saved});
    b.clickLink('/downloads/CV-example.pdf');
    assert.equal(b.scripts.length,0); assert.equal(b.commands().length,0);
    assert.equal(b.window['ga-disable-'+id],true); assert.equal(b.panel.hidden,false);
  }
});
test('rejecting and returning with a rejection leaves tracking disabled', () => {
  const b = browser(); b.reject.click(); b.clickLink('/downloads/photo.jpg');
  assert.equal(b.scripts.length,0); assert.equal(b.panel.hidden,true);
  assert.equal(JSON.parse(b.storage.get(key)).value,'denied');
  const next=browser({saved:b.storage.get(key)});
  assert.equal(next.scripts.length,0);assert.equal(next.panel.hidden,true);
});
test('acceptance starts exactly once with advertising denied and clean URLs', () => {
  const b=browser(); b.accept.click(); b.settings.click(); b.accept.click();
  assert.equal(b.scripts.length,1); assert.ok(b.scripts[0].src.endsWith('id='+id));
  const commands=b.commands();
  assert.equal(commands[0][0],'consent'); assert.equal(commands[0][2].ad_storage,'denied');
  assert.equal(commands[0][2].ad_user_data,'denied'); assert.equal(commands[0][2].ad_personalization,'denied');
  assert.equal(commands[1][2].analytics_storage,'granted');
  const config=commands.find(c=>c[0]==='config')[2];
  assert.equal(config.allow_google_signals,false); assert.equal(config.allow_ad_personalization_signals,false);
  assert.equal(config.cookie_update,false); assert.ok(config.cookie_expires <= days/1000);
  assert.equal(config.page_location,'https://mikkelwintherpedersen.dk/press.html');
  assert.equal(config.page_referrer,'https://www.linkedin.com/feed/');
});
test('valid saved consent works on another page without asking again', () => {
  const b=browser({saved:choice('granted')});
  assert.equal(b.panel.hidden,true); assert.equal(b.scripts.length,1);
  b.settings.click(); assert.equal(b.panel.hidden,false); assert.equal(b.status.textContent,'On');
  b.close.click(); assert.equal(b.panel.hidden,true);
});
test('only local CV, photo and biography links produce the expected named events', () => {
  const b=browser();b.accept.click();
  for(const path of ['/downloads/CV-example.pdf','/downloads/press-photo.jpg?email=hidden',
    '/downloads/Mikkel-kort-biografi.txt','https://example.com/downloads/file.jpg','/group.html']) b.clickLink(path);
  const events=b.commands().filter(c=>c[0]==='event');
  assert.deepEqual(events.map(c=>c[1]),['cv_download','press_photo_download','biography_download']);
  assert.equal(events[1][2].link_url,'https://mikkelwintherpedersen.dk/downloads/press-photo.jpg');
  assert.ok(events.every(e=>e[2].send_to===id && e[2].page_language==='da'));
});
test('withdrawing disables immediately, removes analytics cookies and reloads without re-enabling', () => {
  const b=browser({saved:choice('granted')});b.settings.click();b.reject.click();
  assert.equal(b.window['ga-disable-'+id],true); assert.equal(b.location.reloads,1);
  assert.ok(b.cookieWrites.some(c=>c.startsWith('_ga=; Max-Age=0')));
  assert.ok(b.cookieWrites.some(c=>c.startsWith('_ga_R56G0E8T1J=; Max-Age=0')));
  assert.ok(b.cookieWrites.every(c=>!c.startsWith('other=')));
  b.clickLink('/downloads/CV-example.pdf');assert.equal(b.commands().filter(c=>c[0]==='event').length,0);
  assert.equal(browser({saved:b.storage.get(key)}).scripts.length,0);
});
test('expiry and changes from another tab revoke consent', () => {
  for(const revoke of [b=>b.expire(),b=>b.sync(choice('denied')),b=>b.sync(null)]) {
    const b=browser({saved:choice('granted')});revoke(b);
    assert.equal(b.window['ga-disable-'+id],true);assert.equal(b.location.reloads,1);
  }
});
test('blocked storage and local previews do not start tracking automatically', () => {
  const blocked=browser({storageBlocked:true});assert.equal(blocked.scripts.length,0);
  blocked.accept.click();assert.equal(blocked.scripts.length,1); // explicit in-page consent is still valid
  assert.equal(browser({storageBlocked:true}).scripts.length,0);
  for(const host of ['localhost','127.0.0.1','miwipe.github.io']) {
    const b=browser({host,saved:choice('granted')});b.clickLink('/downloads/test.jpg');
    assert.equal(b.scripts.length,0); assert.equal(b.commands().length,0);
  }
});
