import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditAll, auditExtension } from '../src/shared/extensions.js';

test('broad host access and powerful permissions raise risk', () => {
  const a = auditExtension({ hostPermissions: ['<all_urls>'], permissions: ['debugger', 'cookies'] });
  assert.equal(a.risk, 3);
  assert.deepEqual(a.reasons, ['can read and change every site you visit', 'can drive any tab like a remote control (debugger)', 'can read your login cookies']);
  assert.deepEqual(auditExtension({ hostPermissions: ['https://*.example.com/*'], permissions: ['storage'] }), { risk: 0, broad: false, reasons: [] });
});

test('auditAll skips Scout, disabled extensions, apps and harmless ones, riskiest first', () => {
  const list = [
    { id: 'self', name: 'Scout', enabled: true, type: 'extension', hostPermissions: ['<all_urls>'] },
    { id: 'a', name: 'Coupon Helper', enabled: true, type: 'extension', hostPermissions: ['<all_urls>'], permissions: ['cookies'] },
    { id: 'b', name: 'Dark Reader', enabled: true, type: 'extension', hostPermissions: ['<all_urls>'] },
    { id: 'c', name: 'Old thing', enabled: false, type: 'extension', permissions: ['debugger'] },
    { id: 'd', name: 'Notes', enabled: true, type: 'extension', permissions: ['storage'] },
  ];
  assert.deepEqual(auditAll(list, 'self').map((e) => e.name), ['Coupon Helper', 'Dark Reader']);
});

test('cookie access is named for the sites it covers, not as a blanket claim', () => {
  const gmail = auditExtension({ hostPermissions: ['https://mail.google.com/*'], permissions: ['cookies'] });
  assert.equal(gmail.broad, false);
  assert.deepEqual(gmail.reasons, ['can read your login cookies on mail.google.com']);
  const keepa = auditExtension({ hostPermissions: ['*://*.keepa.com/*', '*://*.amazon.com/*', '*://*.amazon.de/*', '*://*.amazon.fr/*'], permissions: ['cookies'] });
  assert.deepEqual(keepa.reasons, ['can read your login cookies on keepa.com, amazon.com and 2 other sites']);
  assert.deepEqual(auditExtension({ hostPermissions: [], permissions: ['cookies'] }).reasons, [], 'no sites, no cookies');
});

test('Google Docs Offline, which Chrome installs itself, is no sideload; anything else is', () => {
  assert.deepEqual(auditExtension({ id: 'ghbmnnjooekpmoecnnnilnnbdlolhkhi', name: 'Google Docs Offline', installType: 'sideload' }).reasons, []);
  assert.match(auditExtension({ id: 'aaaabbbbccccddddeeeeffffgggghhhh', name: 'Google Docs Offline', installType: 'sideload' }).reasons[0], /sideload/);
});
