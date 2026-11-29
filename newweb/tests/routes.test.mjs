import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRouteHash, routeHash, safeReturnRoute, screenFromHash } from '../src/routes.mjs';

test('new routes, old tool paths, query parameters, and unknown paths share one interpretation', () => {
  for (const [hash, screen] of [
    ['', 'landing'], ['#/', 'landing'], ['#/signup', 'signup'], ['#/login', 'login'],
    ['#/app', 'sandbox'], ['#/app/verify', 'verify'], ['#/sandbox', 'sandbox'], ['#/verify', 'verify'],
    ['#/records/742?sample=intact', 'verify'], ['#/findings', 'sandbox'],
    ['#/examples', 'sandbox'], ['#/telemetry', 'sandbox'], ['#/404-test', 'not-found'],
    ['#/404-test/details', 'not-found'],
  ]) assert.equal(screenFromHash(hash), screen, hash);
  assert.deepEqual({ kind: parseRouteHash('#/records/742?sample=px4&record=42').kind, screen: parseRouteHash('#/records/742?sample=px4&record=42').screen, tab: parseRouteHash('#/records/742?sample=px4&record=42').tab, redirect: parseRouteHash('#/records/742?sample=px4&record=42').redirect }, { kind: 'workspace', screen: 'verify', tab: 'records', redirect: '#/app/verify?sample=px4&record=42&tab=records' });
  assert.equal(parseRouteHash('#/records/742?sample=px4&record=42').params.get('record'), '42');
  assert.equal(routeHash('verify'), '#/app/verify');
  assert.equal(routeHash('landing'), '#/');
  assert.equal(routeHash('404-test'), '#/not-found');
  assert.equal(safeReturnRoute('#/app/receipts?sample=px4&record=9'), '#/app/verify?sample=px4&record=9&tab=receipts');
  assert.equal(safeReturnRoute('https://attacker.example/'), '#/app/sandbox');
  assert.equal(safeReturnRoute('#/login'), '#/app/sandbox');
});

test('direct product routes preserve tab-local queries and legacy hashes', async () => {
  const { parseLocation, productHref } = await import('../src/routes.mjs');
  for (const [pathname, screen] of [['/', 'overview'], ['/verify', 'verify'], ['/benchmarks', 'benchmarks'], ['/system', 'system']]) {
    const route = parseLocation({ pathname, search: '?sample=tampered&record=7', hash: '' });
    assert.equal(route.screen, screen);
    assert.equal(route.kind, 'workspace');
    assert.equal(route.direct, true);
    assert.equal(route.sample, 'tampered');
    assert.equal(route.record, '7');
  }
  assert.equal(parseLocation({ pathname: '/flightseal/console/', hash: '', search: '' }).screen, 'landing');
  assert.equal(parseLocation({ pathname: '/', hash: '#/app/receipts', search: '' }).screen, 'verify');
  assert.equal(parseLocation({ pathname: '/api/missing', hash: '', search: '' }).screen, 'not-found');
  assert.equal(productHref('sandbox', { sample: 'intact', record: 4 }), '/workbench?sample=intact&record=4');
  assert.equal(productHref('system'), '/settings');
  assert.equal(productHref('records', { record: 3 }), '#/app/verify?record=3&tab=records');
});

test('canonical workspaces are distinct and verification remains a real workbench tool', async () => {
  const { parseLocation, productHref } = await import('../src/routes.mjs');
  for (const page of ['overview','workbench','reports','settings']) {
    const route=parseLocation({pathname:'/'+page,search:'',hash:''});
    assert.equal(route.kind,'workspace');assert.equal(route.canonical,page);
  }
  assert.equal(parseLocation({pathname:'/workbench',search:'?tool=verify&sample=intact',hash:''}).screen,'verify');
  assert.equal(productHref('verify',{sample:'intact'}),'/workbench?sample=intact&tool=verify');
});

test('Seal keeps the job list search and page in the URL, and only those; old Jobs links redirect to Seal', () => {
  assert.equal(parseRouteHash('#/app/jobs?q=J-10&page=2').screen, 'protect');
  assert.equal(parseRouteHash('#/app/jobs?q=J-10&page=2').redirect, '#/app/protect?q=J-10&page=2');
  assert.equal(parseRouteHash('#/jobs').screen, 'protect');
  assert.equal(routeHash('jobs', { q: 'roof north', page: 2 }), '#/app/protect?q=roof+north&page=2');
  assert.equal(routeHash('jobs', { q: '', page: 1 }), '#/app/protect');
  assert.equal(routeHash('verify', { q: 'x', page: 3 }), '#/app/verify', 'other routes ignore q and page');
  assert.equal(routeHash('jobs', { q: 'x', status: 'registered', page: 2 }), '#/app/protect?q=x&page=2&status=registered');
  assert.equal(routeHash('jobs', { status: 'bogus' }), '#/app/protect', 'an unknown status is dropped');
  assert.equal(routeHash('verify', { status: 'waiting' }), '#/app/verify', 'only Seal keeps a status');
});

test('receipt deep links retain their selected public receipt position',()=>{
 assert.equal(routeHash('receipts',{sample:'rewritten',receipt:2}),'#/app/verify?sample=rewritten&receipt=2&tab=receipts');
 assert.equal(safeReturnRoute('#/app/receipts?sample=intact&receipt=2'),'#/app/verify?sample=intact&receipt=2&tab=receipts');
 assert.equal(routeHash('receipts',{receipt:-1}),'#/app/verify?tab=receipts');
});

test('moved pages: Help is Trust, Records and Receipts are Verify tabs, and the new pages parse', () => {
  assert.equal(parseRouteHash('#/app/help').screen, 'trust');
  assert.equal(parseRouteHash('#/app/help').redirect, '#/app/trust');
  assert.equal(routeHash('help'), '#/app/trust');
  for (const screen of ['trust', 'guide', 'mavlink', 'video', 'benchmarks']) assert.equal(parseRouteHash(`#/app/${screen}`).screen, screen);
  assert.equal(parseRouteHash('#/app/trust').redirect, undefined, 'a current page is not redirected');
  assert.equal(parseRouteHash('#/app/verify?tab=records').tab, 'records');
  assert.equal(parseRouteHash('#/app/verify?tab=bogus').tab, null);
  assert.equal(routeHash('verify', { tab: 'bogus' }), '#/app/verify');
});
