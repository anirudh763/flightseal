const screens = new Set(['protect', 'sandbox', 'verify', 'trust', 'guide', 'mavlink', 'video', 'benchmarks', 'system', 'overview', 'workbench', 'reports', 'settings']);
const aliases = new Map([['findings', 'sandbox'], ['examples', 'sandbox'], ['telemetry', 'sandbox']]);
// Old pages that moved: Trust has its own path, Jobs lives at the bottom of Seal, and Records and Receipts are tabs of a Verify result.
const moved = new Map([['help', ['trust']], ['jobs', ['protect']], ['records', ['verify', 'records']], ['receipts', ['verify', 'receipts']]]);
const tabs = new Set(['records', 'receipts']);
const samples = new Set(['intact', 'byte-flip', 'tampered', 'rewritten', 'truncated', 'px4', 'px4-tampered', 'px4-full']);

export function parseRouteHash(hash) {
  const raw = String(hash || '');
  const body = raw.replace(/^#/, '');
  const [path = '', query = ''] = body.split('?', 2);
  const parts = path.split('/').filter(Boolean);
  const params = new URLSearchParams(query);
  const requestedSample = params.get('sample');
  const base = { params, rawPath: path, legacy: false, sample: samples.has(requestedSample) ? requestedSample : null, record: params.get('record') };

  if (parts.length === 0) return { ...base, kind: 'landing', route: '/', screen: 'landing' };
  if (['privacy', 'terms', 'security'].includes(parts[0]) && parts.length === 1) return { ...base, kind: 'legal', route: `/${parts[0]}`, screen: parts[0], page: parts[0] };
  if (parts[0] === 'signup' || parts[0] === 'login') return { ...base, kind: parts[0], route: `/${parts[0]}`, screen: parts[0] };
  const workspace = (requested, detail, legacy) => {
    const [target, tab] = moved.get(requested) || [aliases.get(requested) || requested];
    if (!screens.has(target)) return null;
    const shown = tab || (target === 'verify' && tabs.has(params.get('tab')) ? params.get('tab') : null);
    // `redirect` is the canonical hash for a moved page; the app replaces the address with it.
    const redirect = moved.has(requested) ? routeHash(requested, { sample: base.sample, record: params.get('record') ?? undefined, receipt: params.get('receipt') || (requested === 'receipts' ? detail : undefined), q: params.get('q'), page: params.get('page'), status: params.get('status') }) : null;
    return { ...base, kind: 'workspace', route: `/app/${target}`, screen: target, tab: shown, detail: detail || null, ...(legacy && { legacy: true }), ...(redirect && { redirect }) };
  };
  if (parts[0] === 'app') return workspace(parts[1] || 'sandbox', parts[2]) || { ...base, kind: 'not-found', route: '/not-found', screen: 'not-found' };
  return workspace(parts[0], parts[1], true) || { ...base, kind: 'not-found', route: '/not-found', screen: 'not-found' };
}

export function screenFromHash(hash) {
  const route = parseRouteHash(hash);
  return route.kind === 'workspace' ? route.screen : route.screen;
}

export function routeHash(target, params = {}) {
  const [movedTo, movedTab] = moved.get(target) || [];
  if (movedTo) return routeHash(movedTo, { ...params, tab: movedTab || params.tab });
  let path;
  if (target === '/' || target === 'landing') path = '/';
  else if (target === 'signup' || target === 'login') path = `/${target}`;
  else if (target === 'not-found' || !screens.has(target)) path = '/not-found';
  else path = `/app/${target}`;
  const query = new URLSearchParams();
  if (params.sample && samples.has(params.sample)) query.set('sample', params.sample);
  else if (target === 'verify' && params.sample === 'support-case') query.set('sample', 'support-case'); // the support-case sample, loaded by Verify
  if (Number.isSafeInteger(Number(params.record)) && Number(params.record) >= 0 && params.record !== '') query.set('record', String(Number(params.record)));
  if (Number.isSafeInteger(Number(params.receipt)) && Number(params.receipt)>0) query.set('receipt',String(Number(params.receipt)));
  if (target === 'verify' && tabs.has(params.tab)) query.set('tab', params.tab); // a Verify result's Records or Receipts tab
  if (target === 'protect' && params.q) query.set('q', String(params.q).slice(0, 200)); // Seal's job list: the search and the page are in the URL
  if (target === 'protect' && Number.isSafeInteger(Number(params.page)) && Number(params.page) > 1) query.set('page', String(Number(params.page)));
  if (target === 'protect' && ['waiting', 'registered', 'problems'].includes(params.status)) query.set('status', params.status); // the flag-on status filter
  return `#${path}${query.size ? `?${query.toString()}` : ''}`;
}

export function safeReturnRoute(value) {
  if (typeof value !== 'string' || value.length > 120) return routeHash('sandbox');
  const normalized = value.startsWith('#') ? value : `#${value}`;
  const parsed = parseRouteHash(normalized);
  if (parsed.kind !== 'workspace') return routeHash('sandbox');
  const sample = samples.has(parsed.params.get('sample')) ? parsed.params.get('sample') : undefined;
  const rawRecord = parsed.params.get('record');
  const record = rawRecord && /^\d+$/.test(rawRecord) && Number.isSafeInteger(Number(rawRecord)) ? Number(rawRecord) : undefined;
  return routeHash(parsed.screen, { sample, record, receipt:parsed.params.get('receipt'), tab: parsed.tab });
}

export const workspaceScreens = Object.freeze([...screens]);

// Keep Pages/hash links; local product paths share the same workspace state.
const productPaths = Object.freeze({ overview:'/overview',workbench:'/workbench',sandbox:'/workbench',verify:'/workbench',reports:'/reports',benchmarks:'/reports',settings:'/settings',system:'/settings' });
export function parseLocation({ pathname = '/', search = '', hash = '' }) {
  if (hash) return parseRouteHash(hash);
  if (pathname === '/flightseal/console/' || pathname === '/console/') return parseRouteHash('');
  const legacy = { '/verify':'verify','/benchmarks':'benchmarks','/system':'system' };
  const canonical = pathname==='/'?'overview':pathname.slice(1);
  let screen = legacy[pathname] || ({overview:'overview',workbench:'sandbox',reports:'reports',settings:'settings'})[canonical];
  if(pathname==='/workbench'&&new URLSearchParams(search).get('tool')==='verify')screen='verify';
  if (!screen) return parseRouteHash('#/not-found');
  return { ...parseRouteHash(routeHash(screen) + search), direct: true, route: pathname, canonical:legacy[pathname]?({verify:'workbench',benchmarks:'reports',system:'settings'})[screen]:canonical };
}
export function productHref(screen, params = {}) {
  if (!(screen in productPaths)) return routeHash(screen, params);
  const query = new URLSearchParams(routeHash(screen, params).split('?')[1]);
  if(screen==='verify')query.set('tool','verify');
  return productPaths[screen] + (query.size ? `?${query}` : '');
}
