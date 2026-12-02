import { createProofBundle, makeProofReport, openProofBundle, proofReportItem, readSignedReport, validCaseId } from './proof-bundle.mjs';
import { CASE_LIMITS, CASE_ROLES, SUPPORT_FORMAT, caseReportLines, caseStatus, makeSupportCaseReport } from './support-case.mjs';
import { ReviewQueue } from './review-queue.jsx';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowRight, Building2, Check, Copy, Download, Gauge, ChevronDown, CircleHelp, ClipboardList, FileCheck2, FileLock2, KeyRound, Mail, FlaskConical, List, MapPin, Menu, ShieldCheck, Stamp, UserRound, Video } from 'lucide-react';
import { hashFile, importFile, IMPORT_MAX_BYTES, VERIFY_MAX_BYTES, verifyFile, sealFile, SEAL_MAX_BYTES, recoverTemporaryOutputs } from '../../docs/wasm/client.mjs';
import { encodeManifest, MANIFEST_LIMITS, manifestHandoverText, manifestRecordsBlob, newSalt, verifySealedManifest } from '../../docs/manifest.mjs';
import { WEAK_KEY_MESSAGE, blobSource, checkReceipts, decodeReceipts, parseHex, parseReceipts, readRecord, scanLog, summarize, weakPublicKey } from '../../docs/verifier.js';
import { mutateFile, readIndexedRecords, recordAt } from '../../docs/records.mjs';
import { parseLocation, parseRouteHash, productHref, routeHash, safeReturnRoute } from './routes.mjs';
import {
  announceLocalLogout, authenticateLocalProfile, clearLocalSession, createLocalProfile, dropRevokedLocalSession, getLocalSession,
  listLocalProfiles, readWorkspaceContext, removeLocalProfile, removeWorkspaceContext, saveWorkspaceContext, setLocalSession,
  subscribeToLocalLogout,
} from './local-auth.mjs';
import './style.css';
import './server-workspace.js';
import './server-workspace.css';
import { BenchmarkPage, SystemPage } from './product-pages.jsx';
import { CaptureInspection } from './mavlink/inspection.jsx';
import { FeedbackDialog, FooterLinks, InstallGuide, LegalPage, QuickStart, ShareDialog } from './pwa-ui.jsx';
import { detectInstallKind, invokeInstallPrompt, invokeNativeShare } from './platform.mjs';
import { convertTelemetryFile, inspectCsvFile } from './telemetry-import.mjs';
import { fileToRecords, handoverText, parseHandover, recordsToFile, RAW_MAX_BYTES } from '../../docs/rawfile.js';
import { generateEd25519SigningKey, validateEd25519PrivateKey } from './signing-keys.mjs';
import { createStoreZip } from './zip-store.mjs';
import { FrontDoor, SkipLink } from './front-door.jsx';
import { FileTotals, Handoff, SigningLine, exactBytes } from './seal-send.jsx';
import { CompareTable, VerdictBlock } from './compare-table.jsx';
import { JobsPage } from './jobs.jsx';
import { deleteJobsDb, openJobsStore } from './jobs-store.mjs';
import { LinkStep, VERIFY_OPENS_ON, VerifyChooser } from './verify-start.jsx';
import { createEncryptedProfileBackup, inspectEncryptedProfileBackup, commitBackupRestore, previewBackupRestore } from './profile-backup.mjs';
import { createSyncProvider } from './sync-provider.mjs';
import { CONFIRM_MESSAGE, PINS_CHANGED, SOURCES, addTrustedCompany, fingerprintHex, formatFingerprint, listCompromisedFingerprints, listTrustedHistory, listTrustedKeys, markCompromised, markFingerprintCompromised, pinTrustedKey, removeTrustedKey, setPilotKeys, trustForKey, trustForProof } from './trusted-keys.mjs';
import { RegistryBarLink, RegistryBoundary, RegistryPanel, RegistryShareNote, RegistrySigningLine, SealedOnDevice, ShareRecordPanel, getRegistry, useRegistryRecordCheck, useShareRecord, useJobsRegistry, registryLogout, registryScope, registrySealStart, registrySealed, useRegistryTimeField, useRegistryUnsent } from './registry-ui.jsx';
import { CompanyKeysPanel } from './company-keys.jsx';
import { BYTES_DIFFER, PILOT_AUTHORIZATION_ACCEPTED, TRUST_KIND, composeNote, completenessLine, countsLine, offersOriginal, pairFiles, pilotAccepted, pilotRecheckDelay, verdict, landingLine, manifestReport, parseLandingLine, parseNote, parseSealedLine, timeFields, timeSource, toIsoFromLocal, trustLine } from './recipient-trust.mjs';

const syncProvider = createSyncProvider({ supabaseUrl: import.meta.env.VITE_SUPABASE_URL, supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY });

const MAX_UI_BYTES = VERIFY_MAX_BYTES;
const PAGE_SIZE = 50;
function closeDisclosure(event) {
  if (event.key !== 'Escape' || !event.currentTarget.open) return; // a closed disclosure lets Escape reach the mobile menu
  event.preventDefault(); event.stopPropagation();
  event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus();
}
const PRIMARY_NAV = [['protect', 'Seal', FileLock2], ['verify', 'Verify', ShieldCheck], ['trust', 'Trust', KeyRound]];
const MORE_NAV = [['sandbox', 'Flight-log samples', FlaskConical], ['mavlink', 'Inspect MAVLink', Activity], ['benchmarks', 'Benchmarks', Gauge]];
// Pages reached from a result, the footer or the local server rather than from the sidebar.
const OTHER_PAGES = [['video', 'Video', Video], ['guide', 'Help', CircleHelp], ['system', 'System', Activity], ['records', 'Records', List], ['receipts', 'Receipts', Stamp], ['jobs', 'Seal', ClipboardList], ['help', 'Trust', CircleHelp]];
const NAV = [...PRIMARY_NAV, ...MORE_NAV, ...OTHER_PAGES];
const WORKBENCH_SCREENS = new Set(['verify', 'sandbox']);
const CANONICAL_NAV = [['overview','Overview',Gauge],['workbench','Workbench',FlaskConical],['reports','Reports',List],['settings','Settings',Activity]];
const asBig = (value) => typeof value === 'bigint' ? value : BigInt(value ?? 0);
const csvMappingSummary = (mapping) => Object.entries(mapping || {}).filter(([key, value]) => key.endsWith('Column') && value).map(([key, value]) => {
  const field = key.slice(0, -6);
  const unit = mapping[`${field}Unit`];
  return `${field}: “${value}”${unit ? ` (${unit})` : ''}`;
}).join('; ');
function nearestTelemetryIndex(points, record, timestamp) {
  if (timestamp == null) return null;
  const target = asBig(timestamp);
  let bestIndex = null;
  let bestDistance = null;
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    if (Number(point.record) !== Number(record)) continue;
    const time = asBig(point.timestampUs);
    const distance = time >= target ? time - target : target - time;
    if (bestDistance == null || distance < bestDistance) { bestIndex = index; bestDistance = distance; }
  }
  if (bestIndex != null) return bestIndex;
  for (let index = 0; index < points.length; index++) {
    const time = asBig(points[index].timestampUs);
    const distance = time >= target ? time - target : target - time;
    if (bestDistance == null || distance < bestDistance) { bestIndex = index; bestDistance = distance; }
  }
  return bestIndex;
}
const fmtBig = (value) => new Intl.NumberFormat('en-US').format(asBig(value));
const fmtBytes = (value) => {
  const n = Number(value);
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n / 1024 / 1024)} MiB`;
};
const humanStatus = (status) => ({
  intact: ['Intact', 'ok'], 'bad-link': ['Hash chain break', 'bad'], 'bad-crc': ['Checksum mismatch', 'bad'],
  'bad-seq': ['Sequence break', 'bad'], 'bad-length': ['Invalid record length', 'bad'],
  'bad-header': ['Not a supported .fseal log', 'bad'], 'torn-tail': ['Torn final record', 'warn'],
  incomplete: ['Incomplete', 'warn'], tampered: ['Tampered', 'bad'], unverified: ['Unverified', 'warn'],
}[status] || [String(status || 'Unknown'), 'warn']);
const titleFor = (screen) => ({ landing: 'HashWing', signup: 'New local profile', login: 'Local profile', privacy: 'Privacy', terms: 'Terms of Use', security: 'Security & Offline Data', settings: 'Settings', guide: 'Help', 'not-found': 'Page not found' }[screen] || NAV.find(([key]) => key === screen)?.[1] || 'Not found');
// Saved views keep the names they were stored under before Trust moved to #/app/trust; routeHash maps them back.
const storedScreen = (screen) => (screen === 'trust' ? 'help' : screen);
const loginHash = (returnTo = '') => `#/login${returnTo ? `?returnTo=${encodeURIComponent(safeReturnRoute(returnTo))}` : ''}`;
function activeLocalSession() {
  try { return getLocalSession(); } catch { return null; }
}
function localProfileFor(session) {
  if (session?.kind !== 'account') return null;
  try {
    const profile = listLocalProfiles().find((entry) => entry.id === session.userId);
    return profile ? { id: profile.id, email: profile.email } : null;
  }
  catch { return null; }
}

function download(name, content, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const problemLabel = (token) => ({
  'bad-link': 'Hash link mismatch', 'bad-crc': 'CRC mismatch', 'bad-seq': 'Sequence mismatch',
  'bad-length': 'Invalid record length', 'bad-header': 'Invalid file header', 'torn-tail': 'Incomplete record data',
}[token] || String(token || 'Unknown failure'));

function App() {
  const [route, setRoute] = useState(() => parseLocation(location));
  // Uncoached trial link (#/app/verify?trial=hw-trial-001): the support-case sample is that trial's discrepancy run,
  // so a tab opened from the link hides every way to it, for the rest of the tab (sessionStorage).
  const trialLink = route.params?.get('trial') === 'hw-trial-001';
  if (trialLink) try { sessionStorage.setItem('hashwing-trial', 'hw-trial-001'); } catch { /* the URL still hides it */ }
  const trialMode = trialLink || (() => { try { return sessionStorage.getItem('hashwing-trial') === 'hw-trial-001'; } catch { return false; } })();
  const screen = route.screen;
  const productMode = !location.pathname.startsWith('/flightseal/') && location.pathname !== '/console/';
  const canonicalPage = productMode ? route.canonical : null;
  const pageTitle = canonicalPage ? CANONICAL_NAV.find(([key])=>key===canonicalPage)?.[1] : route.direct ? ({sandbox:'Flight Log Uploader and Sealer',verify:'Tamper and Ed25519 Receipt Auditor',benchmarks:'Crash-Safety and Throughput Explorer',system:'Health and Metrics'}[screen]||titleFor(screen)) : titleFor(screen);
  const workspaceHref = (target, params = {}) => productMode ? productHref(target, params) : routeHash(target, params);
  const [activeSession, setActiveSession] = useState(activeLocalSession);
  const [localProfile, setLocalProfile] = useState(() => localProfileFor(activeLocalSession()));
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef(null);
  const advancedRef = useRef(null); // Verify's flight-log check: opens itself when it has something to show
  useLayoutEffect(() => { if (advancedRef.current && (logFile || (result && result !== protectResult) || canonicalPage)) advancedRef.current.open = true; }); // eslint-disable-line no-use-before-define -- runs after render
  // Set the DOM directly: a <details> toggle event arrives late, so a mirrored state value can be stale.
  useLayoutEffect(() => { if (moreRef.current) moreRef.current.open = MORE_NAV.some(([key]) => key === screen); }, [screen]); // opens on a secondary page, tidies away on a primary one
  // A moved page (Help → Trust, Jobs → Seal, Records and Receipts → Verify tabs) and, on hosted copies, System → Verify.
  useLayoutEffect(() => {
    const next = route.redirect || (!productMode && screen === 'system' ? routeHash('verify') : null);
    if (!next) return;
    history.replaceState(null, '', next);
    setRoute(parseLocation(location));
  }, [route.redirect, screen, productMode]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [logFile, setLogFile] = useState(null);
  const [reloadedWithFiles] = useState(() => { try { return sessionStorage.getItem('hashwing-files-chosen') === '1'; } catch { return false; } });
  const [receiptText, setReceiptText] = useState('');
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptSelected, setReceiptSelected] = useState(false);
  const [receiptInputError, setReceiptInputError] = useState('');
  const [keyText, setKeyText] = useState('');
  const [selectedRecord, setSelectedRecord] = useState(0);
  const [recordDetail, setRecordDetail] = useState(null);
  const [recordError, setRecordError] = useState('');
  const [pageRows, setPageRows] = useState([]);
  const [firstRecord, setFirstRecord] = useState(null);
  const [telemetry, setTelemetry] = useState([]);
  const [selectedTelemetryIndex, setSelectedTelemetryIndex] = useState(null);
  const [hasImportedOutput, setHasImportedOutput] = useState(false);
  const [page, setPage] = useState(0);
  const [sealFileInput, setSealFileInput] = useState(null);
  const [sealSourceMetadata, setSealSourceMetadata] = useState(null);
  const [protectFile, setProtectFile] = useState(null);
  const [protectMode, setProtectMode] = useState('manifest'); // Seal opens on files, case details and the proof ZIP
  const [manifestSealActive, setManifestSealActive] = useState(false);
  const [manifestCheckActive, setManifestCheckActive] = useState(false);
  const [protectSealed, setProtectSealed] = useState(null);
  const [checkFile, setCheckFile] = useState(null);
  const [checkText, setCheckText] = useState('');
  const [checkCompany, setCheckCompany] = useState(''); // a trusted company's name: its key must have signed the receipt
  const [checkKey, setCheckKey] = useState(''); // More options: a key the sender gave separately (overrides the company)
  const [proofInput, setProofInput] = useState(null);
  const [checkIsList, setCheckIsList] = useState(false); // the chosen sealed file holds a list (manifest), so Originals show
  const [checkError, setCheckError] = useState(null); // { field, message }: read with its field (focus table)
  const [verifyMode, setVerifyMode] = useState(null); // null: from the URL (?mode=), a share link, or VERIFY_OPENS_ON
  const [linkToken, setLinkToken] = useState(''); // a pasted share link's token: tab memory only, never stored
  const [protectResult, setProtectResult] = useState(null);
  const [restored, setRestored] = useState(null);
  const [protectLanding, setProtectLanding] = useState(''); // datetime-local value; goes in the handover as an unsigned line
  const [jobRef, setJobRef] = useState(''); // a local label only: never signed, never in the receipt message, never sent to the registry
  const [protectStep, setProtectStep] = useState(0); // 1-4 while a small file is being sealed (PROTECT_STEPS)
  const [carryToLarge, setCarryToLarge] = useState(null); // { file }: a too-large small-file pick handed to Large files
  const [protectError, setProtectError] = useState(''); // shown under the file field, which names it through aria-describedby
  const pasteFocusRef = useRef('');
  const [manifestOutput, setManifestOutput] = useState(null); // ManifestSeal's result: kept here so it survives a route trip, like protectSealed
  const [manifestSealed, setManifestSealed] = useState(false); // ManifestSeal has a result, so its handoff replaces the step panel
  const protectRunRef = useRef(0);
  const handoffRef = useRef(null);
  const sealStartFocusRef = useRef(false);
  const [protectTimes, setProtectTimes] = useState(null); // { for: result, sealedAt, landing } parsed from the pasted message
  const [copyCompare, setCopyCompare] = useState(null); // { for: result, name, bytes, sha256, expected, matches }
  const [keyTrust, setKeyTrust] = useState(null); // { for: result, status, entry? }
  const pinsVersion = usePinsVersion();
  const [trustTick, setTrustTick] = useState(0); // bumps when a pilot authorization on screen ends, to re-read the trust
  useEffect(() => { // a page left open never keeps Verified past the authorization's not_after
    const delay = pilotRecheckDelay(keyTrust);
    if (delay == null) return undefined;
    const timer = setTimeout(() => setTrustTick((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [keyTrust]);
  // A registry share token rides only in the URL fragment and is read from the current route, so the record panel
  // shows only while the link is open. Never stored or logged.
  const shareToken = __REGISTRY_URL__ && route.screen === 'verify' ? (linkToken || route.params.get('share')) : null;
  // AC-65: only a build that can open a share link offers the link choice.
  const linkChoice = !!__REGISTRY_URL__;
  const routeMode = route.params.get('mode');
  const shownVerifyMode = !linkChoice ? 'files' : verifyMode || (['link', 'files'].includes(routeMode) ? routeMode : route.params.get('share') ? 'link' : VERIFY_OPENS_ON);
  // The choice is in the URL (#/app/verify?mode=…) without a history entry, so arrowing through it never fills Back.
  const chooseVerifyMode = (mode) => {
    setVerifyMode(mode);
    const [path, query = ''] = location.hash.split('?');
    const params = new URLSearchParams(query); params.set('mode', mode);
    if (path.startsWith('#/')) history.replaceState(history.state, '', `${path}?${params}`);
  };
  useEffect(() => { if (__REGISTRY_URL__) getRegistry(); }, []); // resume this tab's registry sign-in, if any
  // Unsent proofs are saved per local profile (guests share one scope), so a logout never deletes them and another profile never sees them.
  const localScope = activeSession ? (activeSession.kind === 'account' ? `profile:${activeSession.userId}` : 'guest') : null;
  useEffect(() => { if (__REGISTRY_URL__) registryScope(localScope); }, [localScope]);
  // Jobs (jobs-store.mjs) use the same local scope. Rows of another scope are never shown, even for one render (AC-57).
  const [jobsState, setJobsState] = useState({ scope: null, rows: [], storage: 'indexeddb', error: '' });
  const jobsStoreRef = useRef(null); // { scope, store } while that scope is the current one
  const removedScopesRef = useRef(new Set()); // removed profiles: a seal finishing late never recreates their jobs
  const [jobsNotice, setJobsNotice] = useState('');
  const jobs = jobsState.scope === localScope ? jobsState : { rows: [], storage: 'indexeddb', error: '' };
  const reloadJobs = useCallback(async (held = jobsStoreRef.current) => {
    if (!held) return;
    try { const rows = await held.store.list(); if (jobsStoreRef.current === held) setJobsState({ scope: held.scope, rows, storage: held.store.storage, error: '' }); }
    catch { if (jobsStoreRef.current === held) setJobsState({ scope: held.scope, rows: [], storage: held.store.storage, error: "Couldn't open this device's saved list. Your sealed files aren't affected. Try reloading." }); }
  }, []);
  useEffect(() => {
    setJobsNotice('');
    if (!localScope) return undefined;
    let held = null, live = true;
    openJobsStore(localScope).then((store) => { if (!live) { store.close(); return; } held = { scope: localScope, store }; jobsStoreRef.current = held; reloadJobs(held); });
    return () => { live = false; if (jobsStoreRef.current === held) jobsStoreRef.current = null; held?.store.close(); };
  }, [localScope, reloadJobs]);
  // A job is written to the scope that was current when sealing began; a failed write never fails the seal.
  const addJob = async (row, scope) => {
    if (!scope || removedScopesRef.current.has(scope)) return;
    let store;
    try {
      const held = jobsStoreRef.current;
      store = held?.scope === scope ? held.store : await openJobsStore(scope);
      if (removedScopesRef.current.has(scope)) { store.close(); store = null; await deleteJobsDb(scope); return; } // removed while opening
      await store.put(row);
      setJobsNotice('');
    } catch (cause) {
      setJobsNotice(cause instanceof RangeError ? "This browser's job list is full (1,000 jobs). Remove old jobs under Sealed on this device to keep new ones." : "Couldn't add this to Sealed on this device. The sealed file and receipt message above are not affected.");
    } finally { if (store && store !== jobsStoreRef.current?.store) store.close(); }
    if (jobsStoreRef.current?.scope === scope) reloadJobs();
  };
  const removeJob = async (id) => { const held = jobsStoreRef.current; if (!held) return; try { await held.store.remove(id); } finally { await reloadJobs(held); } };
  const newJobId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const [copyStatus, setCopyStatus] = useState('');
  const [sealSourceOriginal, setSealSourceOriginal] = useState(null);
  const [csvDraft, setCsvDraft] = useState(null);
  const [signingKey, setSigningKey] = useState(null);
  // Option B: the enrolled pilot key's authorization line, kept for this exact signing-key object only (tab memory).
  const [pilotAuth, setPilotAuth] = useState(null);
  const pilotLine = __REGISTRY_URL__ && pilotAuth?.key === signingKey ? pilotAuth.line : '';
  const [sealInterval, setSealInterval] = useState(1000);
  const [sealOutput, setSealOutput] = useState(null);
  const [sealOutputAcknowledged, setSealOutputAcknowledged] = useState(false);
  const [manifestUnsaved, setManifestUnsaved] = useState(null); // { files, markSaved } from ManifestSeal while its result is not saved
  const [rescue, setRescue] = useState(null); // { reason, files }: unsaved work kept after a logout this tab did not choose
  const [unsavedAsk, setUnsavedAsk] = useState(null); // the parts in a download the user has not yet confirmed finished
  const [unsavedError, setUnsavedError] = useState('');
  const [discardAsk, setDiscardAsk] = useState(false);
  const registryUnsent = __REGISTRY_URL__ ? useRegistryUnsent() : 0; // the flag is a build-time constant, so the hook order never changes
  const jobsRegistry = __REGISTRY_URL__ ? useJobsRegistry() : null; // eslint-disable-line react-hooks/rules-of-hooks -- a build-time constant
  const [videoInfo, setVideoInfo] = useState(null);
  const [videoUrl, setVideoUrl] = useState('');
  const [videoOffset, setVideoOffset] = useState('0');
  const [demoLabel, setDemoLabel] = useState('');
  const [operationStatus, setOperationStatus] = useState('');
  const [offlineStatus, setOfflineStatus] = useState('');
  const [offlineReady, setOfflineReady] = useState(false);
  const [waitingUpdate, setWaitingUpdate] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [privateResetVersion, setPrivateResetVersion] = useState(0);
  const [serviceWorkerRegistration, setServiceWorkerRegistration] = useState(null);
  const [currentSample, setCurrentSample] = useState(null);
  const [demoScenario, setDemoScenario] = useState(() => route.sample === 'byte-flip' ? 'byte-flip' : 'intact');
  const demoGuardRef = useRef(null);
  demoGuardRef.current = { sealOutput, sealOutputAcknowledged, logFile, receiptSelected, currentSample };
  const [profileMenuMessage, setProfileMenuMessage] = useState('');
  const [savedContext, setSavedContext] = useState(null);
  const [savedContextError, setSavedContextError] = useState('');
  const [quickStartDismissed, setQuickStartDismissed] = useState(false);
  const runRef = useRef(0);
  const controllerRef = useRef(null);
  const recordRef = useRef(0);
  const receiptReadRef = useRef(0);
  const receiptInputRef = useRef(null);
  const receiptInvalidRef = useRef(false);
  const receiptInvalidMessageRef = useRef('');
  const telemetrySelectionRef = useRef(0);
  const videoRef = useRef(null);
  const videoUrlRef = useRef(null);
  const routeEpochRef = useRef(0);
  const workbenchFileRef = useRef(null);
  const sealPickerRef = useRef(false);
  const importDisposeRef = useRef(null);
  const focusedRouteRef = useRef(null);
  const mutationFocusRef = useRef(null);
  const initialLegacyLoadedRef = useRef(false);
  const legacyGuestInitializedRef = useRef(false);
  const authEpochRef = useRef(0);
  const signingKeyReadRef = useRef(0);
  const workspaceScreenRef = useRef('sandbox');
  const authAttemptRef = useRef({ mode: null, email: null });
  const updateSafeRef = useRef(true);
  // Everything in this tab that a reload, logout or account switch would lose. Each part can mark itself saved.
  const protectUnsaved = !!protectSealed && !(protectSealed.saved?.receipt && protectSealed.saved?.file);
  const hasUnsavedWork = (!!sealOutput && !sealOutputAcknowledged) || protectUnsaved || !!manifestUnsaved || registryUnsent > 0 || !!rescue;
  const unsavedParts = () => {
    const bytes = (t) => new TextEncoder().encode(t);
    const safeName = (name) => String(name || 'sealed').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 100) || 'sealed';
    const unsent = __REGISTRY_URL__ && registryUnsent ? getRegistry().unsentExport() : null;
    return [
      ...(sealOutput && !sealOutputAcknowledged ? [((so) => ({ files: [{ name: 'sealed.fseal', blob: new Blob([so.log]) }, { name: 'sealed.receipts', bytes: bytes(so.receipts) }, { name: 'sealed-public-key.txt', bytes: bytes(`${so.publicKey}\n`) }], markSaved: () => { if (sealOutputRef.current === so) setSealOutputAcknowledged(true); } }))(sealOutput)] : []),
      ...(protectUnsaved ? [((log) => ({ files: [{ name: safeName(log.name), blob: log }, { name: `${safeName(protectSealed.name)}.receipt.txt`, bytes: bytes(protectSealed.handover) }], markSaved: () => setProtectSealed((current) => (current?.log === log ? { ...current, saved: { receipt: true, file: true } } : current)) }))(protectSealed.log)] : []),
      ...(manifestUnsaved ? [manifestUnsaved] : []),
      ...(unsent ? [{ files: [{ name: 'hashwing-pending-proofs.json', bytes: bytes(unsent.text) }], markSaved: unsent.markSaved }] : []),
      ...(rescue ? [((kept) => ({ files: kept.files, markSaved: () => setRescue((current) => (current === kept ? null : current)) }))(rescue)] : []),
    ];
  };
  const sealOutputRef = useRef(sealOutput);
  sealOutputRef.current = sealOutput;
  // The same unique names in the zip and on the per-file buttons, grouped by part so a part is saved only when all of its files are.
  const listUnsaved = (parts) => {
    const seen = new Set();
    return parts.map((part) => ({ part, files: part.files.map((file) => { let name = file.name; for (let n = 2; seen.has(name); n++) name = `${n}-${file.name}`; seen.add(name); return { ...file, name }; }) }));
  };
  const unsavedRef = useRef(unsavedParts);
  unsavedRef.current = unsavedParts;
  const protectLogRef = useRef(null);
  protectLogRef.current = protectSealed?.log;
  // field 'requested' (a Download click) or 'saved' (the user said so, or the clipboard took the receipt); only this exact result
  const markProtectSaved = (log, part, field = 'saved') => setProtectSealed((current) => (current?.log === log ? { ...current, [field]: { ...current[field], [part]: true } } : current));
  const downloadUnsaved = async () => {
    const listed = listUnsaved(unsavedRef.current());
    if (!listed.length) return;
    const files = listed.flatMap((p) => p.files);
    try {
      const zip = await createStoreZip(files, { maxBytes: 1024 * 1024 * 1024 }); // ponytail: one in-memory zip; past 1 GiB the per-file buttons below still work
      const url = URL.createObjectURL(zip); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'hashwing-unsaved-work.zip'; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      setUnsavedError(''); setUnsavedAsk({ listed, done: new Set(files.map((f) => f.name)) }); // a started download can still be cancelled or blocked: keep everything until the user says it finished
    } catch (cause) {
      setUnsavedError(`Couldn't make one download (${cause?.message || 'unknown error'}). Your work is still here, so download each file on its own.`);
      setUnsavedAsk({ listed, done: new Set() });
    }
  };
  const downloadOneUnsaved = (file) => {
    download(file.name, file.blob || file.bytes, 'application/octet-stream');
    setUnsavedAsk((ask) => ask && { ...ask, done: new Set([...ask.done, file.name]) });
  };
  const confirmUnsavedSaved = () => { // only parts whose every file was downloaded
    for (const p of unsavedAsk?.listed || []) if (p.files.every((f) => unsavedAsk.done.has(f.name))) p.part.markSaved();
    setUnsavedAsk(null); setUnsavedError('');
  };
  // One control wherever unsaved work blocks the next step: download, then confirm it finished; per-file buttons if the zip fails.
  const askFiles = unsavedAsk ? unsavedAsk.listed.flatMap((p) => p.files) : [];
  const askDone = unsavedAsk ? askFiles.filter((f) => unsavedAsk.done.has(f.name)).length : 0;
  const askComplete = unsavedAsk ? unsavedAsk.listed.some((p) => p.files.every((f) => unsavedAsk.done.has(f.name))) : false;
  // Sealed results whose every unsaved part was downloaded from the handoff: the user can confirm them without a second download.
  // Each names what "I saved it" would confirm: the file, plus its receipt when only the receipt's download was started.
  const startedName = (r, name) => (r.bundle || r.saved?.receipt ? [name] : [name, `${name.replace(/(\.manifest)?\.fseal$/, '')}.receipt.txt`]);
  const startedParts = [...(protectUnsaved && startedAll(protectSealed) ? [{ names: startedName(protectSealed, protectSealed.log.name), markSaved: () => { markProtectSaved(protectSealed.log, 'file'); markProtectSaved(protectSealed.log, 'receipt'); } }] : []),
    ...(manifestUnsaved?.requested ? [{ ...manifestUnsaved, names: startedName(manifestOutput || {}, manifestUnsaved.name) }] : [])];
  const startedNames = startedParts.flatMap((p) => p.names);
  const savedLabel = (n) => (n > 2 ? 'I saved them' : n === 2 ? 'I saved both' : 'I saved it');
  // After "I saved it" the control goes away: focus moves on to the action it was blocking (Log out, the sign-in form).
  const focusNext = (event) => {
    const root = event.currentTarget.closest('.profile-menu, #auth-main');
    requestAnimationFrame(() => {
      const next = root?.isConnected && (root.querySelector('.profile-logout:not([disabled]), #auth-email') || root.querySelector('button:not([disabled]), input:not([disabled])'));
      (next || document.getElementById('main') || document.querySelector('main'))?.focus(); // the rescue notice goes away entirely: its page
    });
  };
  const unsavedControl = <div className="unsaved-download">
    {unsavedError && <><p className="receipt-error" role="alert">{unsavedError}</p>
      <div className="actions-row">{askFiles.map((file) => <button key={file.name} type="button" className="button secondary" onClick={() => downloadOneUnsaved(file)}>{file.name}</button>)}</div></>}
    {askDone > 0 && askDone === askFiles.length ? <><p role="status">{unsavedError ? `Download started for ${askDone} of ${askFiles.length} files.` : 'Download started: hashwing-unsaved-work.zip. Check your Downloads folder.'} Did {askDone > 1 && unsavedError ? 'they' : 'it'} save?</p>
      <div className="actions-row"><button type="button" className="button primary" onClick={(e) => { confirmUnsavedSaved(); focusNext(e); }}>{unsavedError ? savedLabel(askDone) : 'I saved it'}</button><button type="button" className="button secondary" onClick={downloadUnsaved}>Download again</button></div></>
      : askDone > 0 ? <><p role="status">Download started for {askDone} of {askFiles.length} files. Download the rest.</p>
        {askComplete && <div className="actions-row"><button type="button" className="button secondary" onClick={(e) => { confirmUnsavedSaved(); focusNext(e); }}>I saved these</button></div>}</>
      : !unsavedError && <>{startedParts.length > 0 && <p role="status">You started a download of {startedNames.join(' and ')}. Did {startedNames.length > 1 ? 'they' : 'it'} save?</p>}
        <div className="actions-row"><button type="button" className="button primary" onClick={downloadUnsaved}><Download aria-hidden="true" size={16} />Download unsaved work</button>{startedParts.length > 0 && <button type="button" className="button secondary" onClick={(e) => { startedParts.forEach((p) => p.markSaved()); focusNext(e); }}>{savedLabel(startedNames.length)}</button>}</div></>}
  </div>;
  // Jobs' Resume: the after-sealing step for that job. Its bytes are held only while it is this tab's current result
  // (matched by job id); otherwise `resumedJob` shows the receipt message and asks for the file again by name.
  const [resumedJob, setResumedJob] = useState(null);
  const [pendingResume, setPendingResume] = useState(null); // { job, go }: waiting on the one question about an unsaved result
  const resumeFocusRef = useRef('');
  const protectDone = !!resumedJob || (protectMode === 'embedded' ? !!protectSealed : manifestSealed);
  // Chosen before the Seal button, below the files and case details (audit C-1; decision 25 keeps Small file below).
  // It sits above each mode's own Seal button, so a mode change remounts it: keep focus on the chosen radio.
  const modeFocusRef = useRef(false);
  const chooseMode = (mode) => (e) => { modeFocusRef.current = e.target === document.activeElement; setProtectMode(mode); };
  useLayoutEffect(() => {
    if (!modeFocusRef.current) return;
    modeFocusRef.current = false;
    document.querySelector('input[name="protect-mode"]:checked')?.focus();
  }, [protectMode]);
  const modeChoice = <fieldset className="mode-choice">
    <legend>What are you sealing?</legend>
    <label><input type="radio" name="protect-mode" value="manifest" checked={protectMode === 'manifest'} disabled={!!busy} onChange={chooseMode('manifest')} />Large files: fingerprint only, files stay where they are</label>
    <label><input type="radio" name="protect-mode" value="embedded" checked={protectMode === 'embedded'} onChange={chooseMode('embedded')} />Small file: seal the whole file, up to 45 MiB</label>
  </fieldset>;
  const [manifestRunning, setManifestRunning] = useState(false); // Large files is reading or sealing
  const sealRunning = protectStep > 0 || manifestRunning; // a seal in progress: Resume would hide it and then its result
  const resumeJob = (job) => {
    if (sealRunning) return; // the job list on Seal also disables Resume and says why (SEAL_RUNNING)
    const open = (mode, focus) => { setProtectMode(mode); resumeFocusRef.current = focus; if (screen === 'protect') setResumeTick((n) => n + 1); else navigate('protect'); };
    setPendingResume(null);
    if (protectSealed?.jobId === job.id) { setResumedJob(null); open('embedded', 'handoff-title'); return; }
    if (manifestOutput?.jobId === job.id) { setResumedJob(null); open('manifest', 'manifest-handoff-title'); return; }
    // Replacing a result that isn't saved asks the one question first (Handoff); its answer runs this again.
    if (protectUnsaved) { setResumedJob(null); setPendingResume({ job }); open('embedded', 'seal-more-ask-action'); return; }
    if (manifestUnsaved) { setResumedJob(null); setPendingResume({ job }); open('manifest', 'seal-more-ask-action'); return; }
    if (protectSealed) { invalidateCheck(); setProtectSealed(null); setProtectFile(null); setProtectResult(null); setRestored(null); setCopyStatus(''); setProtectError(''); } // saved: let it go, like Seal more files
    if (manifestOutput) setManifestOutput(null);
    setResumedJob(job); open(job.mode === 'large' ? 'manifest' : 'embedded', 'resumed-handoff-title');
  };
  const [resumeTick, setResumeTick] = useState(0);
  useEffect(() => { if (pendingResume?.go) resumeJob(pendingResume.job); }, [pendingResume]); // eslint-disable-line react-hooks/exhaustive-deps -- the question was answered: try again with the result gone
  useEffect(() => { // after the route's own heading focus (one frame later)
    if (screen !== 'protect' || !resumeFocusRef.current) return;
    const id = resumeFocusRef.current; resumeFocusRef.current = '';
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.focus()));
  }, [screen, resumeTick]);
  // Seal more files (or the question's Discard it / I saved it): go on to a waiting Resume, else back to the first step.
  const afterSealMore = () => { if (pendingResume) setPendingResume((p) => p && { ...p, go: true }); else sealStartFocusRef.current = true; };
  const copyResumed = async () => {
    const job = resumedJob;
    try { await navigator.clipboard.writeText(job.receipt); setCopyStatus('Copied. Paste it into an email or message to the person who will keep it.'); }
    catch { setCopyStatus('This browser blocked copying. Select the text in the box and copy it, or download the receipt.'); }
  };
  useEffect(() => { // old receipts say "open #/app/protect and paste this whole message"
    if (screen !== 'protect' || busy) return undefined; // a seal in progress is never cancelled by a paste: ignore it
    const onPaste = (event) => {
      if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!text.includes('fseal-receipt v1')) return;
      event.preventDefault();
      proofPickRevision.current++; setProofInput(null); pickCheckFile(null); setCheckText(text); setVerifyMode('files'); // one form takes a file's or a list's message
      pasteFocusRef.current = 'check-file'; // next step: choose the sealed file or list
      navigate('verify');
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [screen, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // after the route's own heading focus (one frame later), go on to the next step
    if (screen !== 'verify' || !pasteFocusRef.current) return;
    const id = pasteFocusRef.current; pasteFocusRef.current = '';
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.focus()));
  }, [screen]);
  useEffect(() => { if (protectSealed?.log) handoffRef.current?.focus(); }, [protectSealed?.log]); // seal finished: the handoff heading
  useEffect(() => { if (!protectDone && sealStartFocusRef.current) { sealStartFocusRef.current = false; document.getElementById('seal-what-title')?.focus(); } }, [protectDone]);
  updateSafeRef.current = !busy && !manifestSealActive && !manifestCheckActive && !(sealOutput && !sealOutputAcknowledged);

  // Jobs' search and page live in the URL: a page change adds a history entry, typing replaces it (see JobsPage).
  const setJobsUrl = (params, mode) => {
    const next = routeHash('protect', params);
    if (mode === 'replace') history.replaceState(null, '', next); else history.pushState(null, '', next);
    setRoute(parseLocation(location));
  };
  const navigate = useCallback((next, options = {}) => {
    const routeName = [...NAV,...CANONICAL_NAV].some(([key]) => key === next) ? next : 'not-found';
    const params = {
      sample: options.sample === undefined ? currentSample : options.sample,
      record: 'record' in options ? options.record : selectedRecord, // { record: undefined } leaves it out of the URL
      tab: options.tab,
    };
    const nextUrl = productMode ? productHref(routeName, params) : routeHash(routeName, params);
    history.pushState(null, '', nextUrl);
    setRoute(parseLocation(location));
    setMenuOpen(false);
    setError('');
    setOperationStatus('');
  }, [currentSample, selectedRecord, productMode]);

  useEffect(() => {
    const onInstallPrompt = (event) => { event.preventDefault(); setInstallPrompt(event); };
    addEventListener('beforeinstallprompt', onInstallPrompt);
    return () => removeEventListener('beforeinstallprompt', onInstallPrompt);
  }, []);

  useEffect(() => {
    const update = () => {
      setRoute(parseLocation(location));
      setMenuOpen(false);
    };
    addEventListener('hashchange', update);
    addEventListener('popstate', update);
    return () => { removeEventListener('hashchange', update); removeEventListener('popstate', update); };
  }, []);

  useEffect(() => {
    if (activeSession?.kind !== 'account') { setSavedContext(null); setSavedContextError(''); return; }
    try { setSavedContext(readWorkspaceContext(activeSession.userId)); setSavedContextError(''); }
    catch (cause) { setSavedContext(null); setSavedContextError(cause?.message || 'Saved view data is invalid. Remove it before saving another view.'); }
  }, [activeSession?.kind, activeSession?.userId]);

  useEffect(() => {
    const scope = activeSession?.kind === 'account' ? `profile_${activeSession.userId}` : `guest_${activeSession?.userId || 'anonymous'}`;
    try { setQuickStartDismissed(localStorage.getItem(`flightseal_quickstart_${scope}_v1`) === 'dismissed'); }
    catch { setQuickStartDismissed(false); }
  }, [activeSession?.kind, activeSession?.userId]);

  useEffect(() => { if (route.kind === 'workspace') workspaceScreenRef.current = route.screen; }, [route.kind, route.screen]);

  useEffect(() => {
    try { if (protectFile || checkFile || logFile) sessionStorage.setItem('hashwing-files-chosen', '1'); else sessionStorage.removeItem('hashwing-files-chosen'); } catch { /* nothing to tell after a reload */ }
  }, [protectFile, checkFile, logFile]);
  useEffect(() => { if (reloadedWithFiles) setOperationStatus('This tab was reloaded, so the files you had chosen are no longer selected. Choose them again.'); }, [reloadedWithFiles]);

  useEffect(() => {
    if (!hasUnsavedWork && !busy && !manifestSealActive) return undefined; // a seal still running is lost on reload too
    const warnBeforeUnload = (event) => { event.preventDefault(); event.returnValue = ''; };
    addEventListener('beforeunload', warnBeforeUnload);
    return () => removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnsavedWork, busy, manifestSealActive]);

  useEffect(() => {
    const input = workbenchFileRef.current;
    if (!input) return undefined;
    const resetSealPickerIntent = () => { sealPickerRef.current = false; };
    input.addEventListener('cancel', resetSealPickerIntent);
    return () => input.removeEventListener('cancel', resetSealPickerIntent);
  }, [route.kind]);

  useEffect(() => {
    document.title = pageTitle === 'HashWing' ? 'HashWing' : `${pageTitle} · HashWing`;
    if (focusedRouteRef.current !== null && focusedRouteRef.current !== route.route) {
      requestAnimationFrame(() => document.getElementById(`page-${screen}`)?.focus());
    }
    focusedRouteRef.current = route.route;
  }, [screen, route.route, pageTitle]);

  useEffect(()=>{
    if(!menuOpen)return;
    const close=event=>{if(event.key==='Escape'&&!event.defaultPrevented){setMenuOpen(false);document.querySelector('.rail-menu')?.focus();event.preventDefault();}};
    addEventListener('keydown',close);document.querySelector('#primary-nav a')?.focus();return()=>removeEventListener('keydown',close);
  },[menuOpen]);

  useLayoutEffect(() => {
    if (busy) return;
    const restore = mutationFocusRef.current;
    mutationFocusRef.current = null;
    restore?.();
  }, [busy, result, error]);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      mutationFocusRef.current?.(false);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (import.meta.env.DEV) {
      setOfflineStatus('Offline caching is available in the built preview. Live development stays online.');
      return;
    }
    if (!('serviceWorker' in navigator)) {
      setOfflineStatus('Offline caching is unavailable in this browser. Files loaded during this visit can still be checked.');
      return;
    }
    setOfflineStatus('Checking offline readiness…');
    let active = true;
    const requestOfflineStatus = (worker=navigator.serviceWorker.controller) => worker?.postMessage({ type: 'GET_OFFLINE_STATUS' });
    const onControllerChange = () => { setWaitingUpdate(false); requestOfflineStatus(); };
    const onWorkerMessage = ({ data, ports }) => {
      if (data?.type === 'flightseal-cache-warning') setOfflineStatus('Offline copies could not be saved. Keep this page online or use the CLI.');
      if (data?.type === 'OFFLINE_STATUS') {
        setOfflineReady(data.ready === true);
        setOfflineStatus(data.ready ? 'Offline verifier and included sample are ready on this device.' : data.error || 'Offline setup is incomplete. Connect and prepare again.');
      }
      if (data?.type === 'UPDATE_CAN_ACTIVATE') ports?.[0]?.postMessage({ type: 'UPDATE_SAFE', safe: updateSafeRef.current });
      if (data?.type === 'UPDATE_DEFERRED') setOfflineStatus('Update deferred while another tab has active work or has not responded.');
      if (data?.type === 'CONTROLLER_ACTIVE') requestOfflineStatus();
    };
    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    const workerBase = location.pathname.startsWith('/flightseal/') ? '/flightseal/' : '/';
    navigator.serviceWorker.register(`${workerBase}sw.js`, { scope: workerBase })
      .then((registration) => {
        if (!active) return;
        setServiceWorkerRegistration(registration);
        setWaitingUpdate(!!registration.waiting);
        const inspect = () => {
          const installing = registration.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) setWaitingUpdate(true);
          });
        };
        registration.addEventListener('updatefound', inspect);
        requestOfflineStatus();
        navigator.serviceWorker.ready.then(ready=>{if(active)requestOfflineStatus(ready.active);});
      })
      .catch(() => { if (active) setOfflineStatus('Offline caching could not be started here. Files loaded during this visit can still be checked.'); });
    return () => { active = false; navigator.serviceWorker.removeEventListener('message', onWorkerMessage); navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange); };
  }, []);

  const prepareOffline = () => {
    if (!navigator.serviceWorker?.controller) { setOfflineStatus('The worker is not controlling this page yet. Reload online, then prepare offline.'); return; }
    setOfflineStatus('Preparing the app shell, verifier and small included sample…');
    navigator.serviceWorker.controller.postMessage({ type: 'PREPARE_OFFLINE' });
  };
  const activateWaitingUpdate = () => {
    if (!serviceWorkerRegistration?.waiting) { setWaitingUpdate(false); return; }
    serviceWorkerRegistration.waiting.postMessage({ type: 'ACTIVATE_UPDATE' });
    setOfflineStatus('Checking whether open tabs can safely apply the update…');
  };
  const installApp = async () => {
    if (!installPrompt) { setInstallDialogOpen(true); return; }
    const outcome = await invokeInstallPrompt(installPrompt);
    setInstallPrompt(null);
    setOperationStatus(outcome === 'accepted' ? 'The browser accepted the install prompt. HashWing cannot confirm final installation.' : 'The browser install prompt was dismissed.');
  };
  const shareSummary = result ? `HashWing verification summary\nChain: ${humanStatus(result.native.status)[0]}\nReceipt signature status: ${result.needsTrustedKey ? 'unchecked: trusted key missing' : result.receiptChecks.length ? result.receiptChecks.map((receipt) => receipt.check).join(', ') : 'no receipts supplied'}\nReceipt coverage: ${fmtBig(result.receiptCoverage?.covered ?? result.native.covered)} covered / ${fmtBig(result.native.records)} records\nIntegrity does not establish sensor truth, capture time, identity or independent custody.` : '';
  const shareUrl = typeof location === 'undefined' ? '' : new URL(routeHash(screen === 'landing' ? 'sandbox' : screen, { sample: currentSample, record: selectedRecord }), location.href).toString();

  const invalidateCheck = () => {
    runRef.current++;
    controllerRef.current?.abort();
    setBusy(''); setResult(null); setRecordDetail(null); setRecordError('');
    setOperationStatus('');
  };

  const disposeImportedOutput = async () => {
    const dispose = importDisposeRef.current;
    importDisposeRef.current = null;
    setHasImportedOutput(false);
    if (typeof dispose !== 'function') return;
    try { await dispose(); }
    catch (cause) { setError(cause?.message || 'Could not remove the previous temporary import output.'); }
  };

  const runVerify = useCallback(async (file, receipts = '', trustedKey = '', label = file?.name || 'local file', source = null, onError = setError, message = '') => {
    if (receiptInvalidRef.current) {
      onError(receiptInvalidMessageRef.current || 'Remove the invalid receipts file or choose a valid one before checking.');
      return null;
    }
    if (!file) { invalidateCheck(); onError('Choose a sealed log first.'); return null; }
    if (file.size > MAX_UI_BYTES) { invalidateCheck(); onError(`Files over ${fmtBytes(MAX_UI_BYTES)} are not supported here. Use the CLI for larger files.`); return null; }
    const operation = ++runRef.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy('Checking log…');
    setError(''); setOperationStatus('');
    setResult(null); setRecordDetail(null); setRecordError('');
    try {
      const parsedReceipts = receipts ? parseReceipts(receipts) : null;
      if (parsedReceipts?.error) {
        const message = `Receipts line ${parsedReceipts.error.line} is not valid. Remove receipts or choose a valid receipt file.`;
        receiptInvalidRef.current = true; receiptInvalidMessageRef.current = message; setReceiptInputError(message);
        throw new Error(message);
      }
      const needsTrustedKey = !!receipts && !trustedKey.trim();
      // A receipt carrying a weak key proves nothing, whatever key field or pin is used later.
      if (needsTrustedKey && parsedReceipts?.receipts?.some((receipt) => weakPublicKey(receipt.key))) throw new Error(WEAK_KEY_MESSAGE);
      const engineReceipts = needsTrustedKey ? '' : receipts;
      const engineKey = needsTrustedKey ? '' : trustedKey;
      const [native, indexed] = await Promise.all([
        verifyFile(file, engineReceipts, engineKey, { signal: controller.signal }),
        scanLog(blobSource(file), { maxRows: 65536, sparse: true, signal: controller.signal, linksAt: parsedReceipts?.receipts.map((receipt) => receipt.count) || [] }),
      ]);
      if (operation !== runRef.current) return null;
      const indexedStatus = native.status === 'intact' ? 'ok' : native.status;
      if (indexedStatus !== indexed.status || asBig(native.records) !== BigInt(indexed.records)) {
        throw new Error('The native result and record index disagree. Do not treat this run as complete.');
      }
      let receiptIndex = null;
      if (receipts && !needsTrustedKey) {
        const trusted = parseHex(trustedKey.trim().toLowerCase(), 32);
        receiptIndex = trusted ? await checkReceipts(parsedReceipts.receipts, trusted, indexed, controller.signal) : null;
      }
      if (operation !== runRef.current) return null;
      const oracle = summarize(indexed, receiptIndex);
      if (!needsTrustedKey && receiptIndex?.signaturesChecked !== false && oracle.result !== native.verdict.toUpperCase()) {
        const checks = receiptIndex?.results?.map((r) => r.result).join(', ') || 'none';
        throw new Error(`The native verdict (${native.verdict}) and browser oracle (${oracle.result}; scan ${indexed.status}; signatures ${receiptIndex?.signaturesChecked}; receipts ${checks}) disagree. Do not treat this run as complete.`);
      }
      if (!needsTrustedKey && receiptIndex?.signaturesChecked && indexed.status === 'ok' && receiptIndex.results.some((receipt, i) => receipt.result !== native.receipts[i]?.check)) {
        throw new Error('The native receipt checks and browser oracle disagree. Do not treat this run as complete.');
      }
      const receiptChecks = needsTrustedKey ? parsedReceipts.receipts.map((receipt) => ({
          count: String(receipt.count), head: Array.from(receipt.head, (byte) => byte.toString(16).padStart(2, '0')).join(''),
          key: Array.from(receipt.key, (byte) => byte.toString(16).padStart(2, '0')).join(''),
          check: 'unverified', description: 'No trusted key entered; signature was not checked',
        })) : native.receipts;
      const overallVerdict = needsTrustedKey && native.verdict === 'intact' ? 'unverified' : native.verdict;
      const completed = {
        native, indexed, receiptIndex, receiptChecks, file, receipts, key: trustedKey, label, source,
        overallVerdict,
        receiptCoverage: needsTrustedKey ? { covered: '0', uncovered: String(native.records) } : { covered: native.covered, uncovered: native.uncovered },
        needsTrustedKey,
        ...(PILOT_AUTHORIZATION_ACCEPTED ? { message } : {}), // the raw receipt message, for trustForProof
      };
      setResult(completed);
      const rowCount = Number(native.records) + Number(!!indexed.problem && indexed.problem.record === Number(native.records));
      const initialRecord = indexed.problem?.record ?? Math.max(0, rowCount - 1);
      const displayRecord = initialRecord < rowCount ? initialRecord : Math.max(0, rowCount - 1);
      setSelectedRecord(displayRecord);
      setPage(Math.floor(displayRecord / PAGE_SIZE));
      setDemoLabel(label);
      setOperationStatus(needsTrustedKey
        ? 'Enter and verify a trusted public key before treating these receipts as evidence.'
        : receiptIndex?.signaturesChecked === false
          ? 'C++ verified the receipts. The independent JavaScript signature check is unavailable.'
          : '');
      return completed;
    } catch (cause) {
      if (operation !== runRef.current || cause?.name === 'AbortError') return null;
      onError(cause?.message || 'Could not verify this file. Choose it again and retry.');
      setOperationStatus('');
      return null;
    } finally {
      if (operation === runRef.current) setBusy('');
    }
  }, []);

  const loadDemo = useCallback(async (sample = false) => {
    const pending = demoGuardRef.current;
    if (pending.sealOutput && !pending.sealOutputAcknowledged) {
      setError('Download the current sealed files or confirm you no longer need them before replacing them.');
      return;
    }
    if (!pending.currentSample && (pending.logFile || pending.receiptSelected) && !window.confirm('Switch to the included sample? This replaces the selected verification inputs in this tab. Your original files and signing key stay unchanged.')) return;
    setTelemetry([]); setSelectedTelemetryIndex(null);
    const selectedSample = sample === false ? 'intact' : sample === true ? 'px4' : sample === 'full' ? 'px4-full' : sample;
    setCurrentSample(['intact', 'byte-flip', 'tampered', 'rewritten', 'truncated', 'px4', 'px4-tampered', 'px4-full'].includes(selectedSample) ? selectedSample : 'intact');
    if (['intact', 'byte-flip'].includes(selectedSample)) setDemoScenario(selectedSample);
    // Only public fixture IDs and record positions enter the URL.
    const activeRoute = parseLocation(location);
    if (activeRoute.kind === 'workspace') {
      const params = { sample: selectedSample, record: activeRoute.params.get('record') || 0,receipt:activeRoute.params.get('receipt') || undefined, tab: activeRoute.tab };
      history.replaceState(null, '', activeRoute.direct ? productHref(activeRoute.screen, params) : routeHash(activeRoute.screen, params));
      setRoute(parseLocation(location));
    }
    setReceiptText(''); setKeyText('');
    let operation = ++runRef.current;
    controllerRef.current?.abort();
    receiptReadRef.current++;
    setReceiptLoading(false); setReceiptSelected(false); setReceiptInputError('');
    receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
    if (receiptInputRef.current) receiptInputRef.current.value = '';
    const controller = new AbortController(); controllerRef.current = controller;
    const aliases = {
      intact: { log: 'intact.fseal', receipts: 'flight.receipts', key: 'pubkey.txt', label: '800-record included demo' },
      tampered: { log: 'tampered.fseal', receipts: 'flight.receipts', key: 'pubkey.txt', label: 'Tampered included sample' },
      rewritten: { log: 'rewritten.fseal', receipts: 'flight.receipts', key: 'pubkey.txt', label: 'Rewritten included sample' },
      truncated: { log: 'truncated.fseal', receipts: 'flight.receipts', key: 'pubkey.txt', label: 'Truncated included sample' },
      px4: { log: 'px4-intact.fseal', receipts: 'px4-flight.receipts', key: 'px4-pubkey.txt', label: '2,422-record PX4 example' },
      'px4-tampered': { log: 'px4-tampered.fseal', receipts: 'px4-flight.receipts', key: 'px4-pubkey.txt', label: 'Tampered PX4 sample' },
      'px4-full': { log: 'px4-full.fseal', receipts: 'px4-full.receipts', key: 'px4-full-pubkey.txt', label: 'full PX4 example' },
    };
    const sampleKey = sample === false ? 'intact' : sample === true ? 'px4' : sample === 'full' ? 'px4-full' : sample;
    const chosen = aliases[sampleKey] || aliases.intact;
    const size = chosen.label;
    const { log: logName, receipts: receiptName, key: keyName } = chosen;
    setBusy(`Loading ${size} from the included sample…`); setError(''); setResult(null); setRecordDetail(null); setRecordError('');
    await disposeImportedOutput();
    if (operation !== runRef.current) return;
    try {
      const [logResponse, receiptResponse, keyResponse] = await Promise.all([
        fetch(`/flightseal/samples/${logName}`, { signal: controller.signal }),
        fetch(`/flightseal/samples/${receiptName}`, { signal: controller.signal }),
        fetch(`/flightseal/samples/${keyName}`, { signal: controller.signal }),
      ]);
      if (operation !== runRef.current) return;
      if (![logResponse, receiptResponse, keyResponse].every((r) => r.ok)) throw new Error('Included sample files could not be loaded.');
      const [logBlob, receipts, key] = await Promise.all([logResponse.blob(), receiptResponse.text(), keyResponse.text()]);
      if (operation !== runRef.current || controller.signal.aborted) return;
      const file = new File([logBlob], logName, { type: 'application/octet-stream' });
      let verified = await runVerify(file, receipts, key, size);
      if (!verified) return;
      operation = runRef.current;
      if (sampleKey === 'byte-flip') {
        const verificationRun = runRef.current;
        setBusy('Changing a copy of sample record 0…'); setResult(null);
        const changed = await mutateFile(file, verified.indexed, 'flip', { signal: controllerRef.current.signal });
        if (verificationRun !== runRef.current) return;
        verified = await runVerify(changed.file, receipts, key, `${size} · ${changed.description}`);
      }
      if (verified) {
        setLogFile(verified.file); setReceiptText(receipts); setKeyText(key);
        setReceiptSelected(true);

        const params = parseLocation(location).params;
        const requestedRecord = params.get('record');
        if (requestedRecord && /^\d+$/.test(requestedRecord)) {
          const index = Number(requestedRecord);
          const available = Number(verified.native.records) + Number(!!verified.indexed.problem && Number(verified.indexed.problem.record) === Number(verified.native.records));
          if (Number.isSafeInteger(index) && index >= 0 && index < available) {
            setSelectedRecord(index); setPage(Math.floor(index / PAGE_SIZE));
          }
        }
      }
    } catch (cause) {
      if (operation !== runRef.current || cause?.name === 'AbortError') return;
      setBusy(''); setError(cause?.message || 'Could not load the included sample. Reload and retry.');
    }
  }, [runVerify]);

  useEffect(() => {
    const initial = parseLocation(location);
    if (initial.kind !== 'workspace') return;
    let session = activeLocalSession();
    if (!session) {
      try { session = setLocalSession({ kind: 'guest' }); }
      catch {
        session = { app: 'hashwing', schema: 1, kind: 'guest', userId: crypto.randomUUID?.() || `${Date.now()}-guest` };
      }
      setActiveSession(session);
      setLocalProfile(null);
      if (initial.legacy) legacyGuestInitializedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (route.kind !== 'workspace' || !activeSession) return;
    if (route.sample && route.sample !== currentSample) {
      loadDemo(route.sample);
      return;
    }
    if (route.legacy && route.screen === 'verify' && !route.tab && !route.sample) { // an old #/verify opens the empty check form, never a hidden sample (old Records/Receipts links still load one)
      history.replaceState(null, '', route.direct ? productHref('verify') : routeHash('verify'));
      setRoute(parseLocation(location));
      return;
    }
    if (route.legacy && !initialLegacyLoadedRef.current && !route.sample) {
      initialLegacyLoadedRef.current = true;
      loadDemo(false);
    }
  }, [route.kind, route.legacy, route.sample, activeSession?.userId, currentSample, loadDemo]);

  useEffect(() => {
    let active = true;
    recoverTemporaryOutputs()
      .then((removed) => { if (active && removed > 0) setOperationStatus(`Cleared ${removed} abandoned temporary import output${removed === 1 ? '' : 's'} from an earlier session.`); })
      .catch((cause) => { if (active) setError(cause?.message || 'Could not clean up earlier temporary import outputs. Verification remains available.'); });
    return () => { active = false; };
  }, []);

  const cancel = () => {
    runRef.current++;
    controllerRef.current?.abort();
    setBusy(''); setOperationStatus('Verification cancelled. Choose Run check to retry.');
  };

  const clearImportedSession = async () => {
    invalidateCheck(); setResult(null); setRecordDetail(null); setTelemetry([]); setSelectedTelemetryIndex(null); setLogFile(null); setDemoLabel('');
    receiptReadRef.current++;
    setReceiptText(''); setReceiptLoading(false); setReceiptSelected(false); setReceiptInputError(''); setKeyText('');
    receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
    if (receiptInputRef.current) receiptInputRef.current.value = '';
    if (workbenchFileRef.current) workbenchFileRef.current.value = '';
    const operation = runRef.current;
    await disposeImportedOutput();
    if (operation !== runRef.current) return;
    setOperationStatus('');
  };

  const verifyPicked = async () => {
    await runVerify(logFile, receiptText, receiptText ? keyText : '', logFile?.name || 'local file');
  };

  const chooseLog = async (file) => {
    const selectedRoute = parseLocation(location);
    if (selectedRoute.kind === 'workspace') {
      history.replaceState(null, '', selectedRoute.direct ? productHref(selectedRoute.screen) : routeHash(selectedRoute.screen));
      setRoute(parseLocation(location));
    }
    const replacingSample = !!currentSample; // a sample's bundled receipts and key must never carry over to the user's own log
    setCurrentSample(null);
    const replacingImportedSession = hasImportedOutput;
    const clearAttachedEvidence = replacingSample || replacingImportedSession || !receiptSelected || receiptLoading;
    invalidateCheck();
    const operation = runRef.current;
    setBusy('Preparing selected log…'); setResult(null); setRecordDetail(null);
    await disposeImportedOutput();
    if (operation !== runRef.current) return;
    setTelemetry([]); setSelectedTelemetryIndex(null);
    if (clearAttachedEvidence) {
      setReceiptText(''); setReceiptLoading(false); setReceiptSelected(false); setReceiptInputError(''); setKeyText('');
      receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
      if (receiptInputRef.current) receiptInputRef.current.value = '';
    }
    receiptReadRef.current++;
    setReceiptLoading(false);
    setLogFile(file);
    if (file && file.size > MAX_UI_BYTES) setError(`Files over ${fmtBytes(MAX_UI_BYTES)} are not supported here. Use the CLI for larger files.`);
    else if (file) setError('');
    setBusy('');
  };
  const importUlog = async (file, { label = `${file.name} · native ULog import`, synthetic = false } = {}) => {
    setCurrentSample(null);
    if (file.size > IMPORT_MAX_BYTES) {
      setError(`Source files over ${fmtBytes(IMPORT_MAX_BYTES)} are not supported here. Use the CLI for larger captures.`);
      return;
    }
    invalidateCheck(); setResult(null); setRecordDetail(null); setTelemetry([]); setSelectedTelemetryIndex(null);
    receiptReadRef.current++;
    setReceiptText(''); setReceiptLoading(false); setReceiptSelected(false); setReceiptInputError(''); setKeyText('');
    receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
    if (receiptInputRef.current) receiptInputRef.current.value = '';
    const op = ++runRef.current;
    setBusy('Preparing ULog import…');
    await disposeImportedOutput();
    if (op !== runRef.current) return;
    const controller = new AbortController(); controllerRef.current = controller;
    setBusy('Importing and sealing the local ULog…'); setError('');
    try {
      const imported = await importFile(file, { every: Number(sealInterval), signal: controller.signal });
      if (op !== runRef.current) { await imported.dispose?.(); return; }
      setTelemetry(imported.telemetry || []);
      setReceiptSelected(false); setReceiptInputError('');
      receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
      if (receiptInputRef.current) receiptInputRef.current.value = '';
      setReceiptText(imported.receipts); setKeyText(imported.publicKey);
      const verified = await runVerify(imported.log, imported.receipts, imported.publicKey, label, imported.source);
      if (!verified) { setTelemetry([]); setSelectedTelemetryIndex(null); await imported.dispose?.(); return; }
      importDisposeRef.current = typeof imported.dispose === 'function' ? imported.dispose.bind(imported) : null;
      setHasImportedOutput(true);
      const lastPointIndex = (imported.telemetry?.length || 0) - 1;
      let initialRecord = 0;
      if (lastPointIndex >= 0) {
        const point = imported.telemetry[lastPointIndex];
        initialRecord = Number(point.record);
        telemetrySelectionRef.current++;
        setSelectedTelemetryIndex(lastPointIndex); setSelectedRecord(Number(point.record)); setPage(Math.floor(Number(point.record) / PAGE_SIZE));
      }
      setOperationStatus('');
      navigate('sandbox', { sample: null, record: initialRecord });
    } catch (cause) {
      if (op !== runRef.current || cause?.name === 'AbortError') return;
      setError(cause?.message || 'Native ULog import failed. Check the capture and try again.');
    } finally { if (op === runRef.current) setBusy(''); }
  };
  const loadTelemetrySample = async () => {
    invalidateCheck(); setResult(null); setRecordDetail(null); setTelemetry([]); setSelectedTelemetryIndex(null);
    const operation = ++runRef.current;
    await disposeImportedOutput();
    if (operation !== runRef.current) return;
    const controller = new AbortController(); controllerRef.current = controller;
    setBusy('Loading the bundled synthetic ULog…'); setError('');
    try {
      const response = await fetch('/flightseal/samples/telemetry-demo.ulg', { signal: controller.signal });
      if (!response.ok) throw new Error('The bundled telemetry ULog could not be loaded.');
      const file = new File([await response.blob()], 'telemetry-demo.ulg', { type: 'application/octet-stream' });
      if (operation !== runRef.current) return;
      await importUlog(file, { label: 'Synthetic telemetry demonstration', synthetic: true });
    } catch (cause) {
      if (operation !== runRef.current || cause?.name === 'AbortError') return;
      setError(cause?.message || 'Could not load the bundled synthetic ULog.');
    } finally { if (operation === runRef.current) setBusy(''); }
  };
  const chooseWorkbenchFile = async (file) => {
    const forSeal = sealPickerRef.current;
    sealPickerRef.current = false;
    if (!file) return;
    const extension = file.name.toLowerCase().split('.').pop();
    if (forSeal && !['tsv', 'txt', 'csv', 'json', 'tlog'].includes(extension)) { setError('Choose a timestamped TSV/TXT, CSV, JSON or MAVLink Tlog source to seal.'); return; }
    if (!['fseal', 'ulg', 'tsv', 'txt', 'csv', 'json', 'tlog'].includes(extension)) {
      setError('Unsupported source format. Choose a .fseal log, a PX4 .ulg capture, a timestamped TSV/TXT file, or CSV, JSON or MAVLink .tlog telemetry. To seal any other file, use Seal.');
      return;
    }
    setCsvDraft(null);
    setCurrentSample(null);
    navigate(extension === 'fseal' ? 'verify' : 'sandbox', { sample: null, record: 0 });
    if (sealOutputAcknowledged) { setSealOutput(null); setSealOutputAcknowledged(false); }
    if (extension !== 'tsv' && extension !== 'txt') { setSealFileInput(null); setSealSourceMetadata(null); setSealSourceOriginal(null); }
    if (extension === 'fseal') {
      await chooseLog(file);
      navigate('verify', { sample: null, record: 0 });
      return;
    }
    if (extension === 'tsv' || extension === 'txt') {
      invalidateCheck(); const operation = runRef.current; setBusy('Preparing timestamped source…'); setResult(null); setTelemetry([]); setSelectedTelemetryIndex(null); await disposeImportedOutput();
      if (operation !== runRef.current) return;
      setSealFileInput(file); setSealSourceMetadata(null); setSealSourceOriginal(null); setTelemetry([]); setSelectedTelemetryIndex(null); setError(''); setBusy(''); navigate('sandbox', { sample: null, record: 0 });
      return;
    }
    if (['csv', 'json', 'tlog'].includes(extension)) {
      invalidateCheck(); const operation = runRef.current; setBusy('Validating telemetry source…'); setResult(null); setRecordDetail(null); setTelemetry([]); setSelectedTelemetryIndex(null); await disposeImportedOutput();
      if (operation !== runRef.current) return;
      if (extension === 'csv') {
        setSealFileInput(null); setSealSourceMetadata(null); setSealSourceOriginal(null);
        try {
          const preview = await inspectCsvFile(file);
          if (operation !== runRef.current) return;
          setCsvDraft({ file, ...preview, mapping: { timestampColumn: '', timestampUnit: '', latitudeColumn: '', latitudeUnit: '', longitudeColumn: '', longitudeUnit: '', altitudeColumn: '', altitudeUnit: '', speedColumn: '', speedUnit: '' } });
          setTelemetry([]); setSelectedTelemetryIndex(null); setBusy(''); setError(''); setOperationStatus('CSV preview ready. Map the columns and declared units before converting.');
        } catch (cause) {
          if (operation !== runRef.current) return;
          setBusy(''); setError(cause?.message || 'Could not preview this CSV file.');
        }
        return;
      }
      const controller = new AbortController(); controllerRef.current = controller;
      try {
        const converted = await convertTelemetryFile(file, { signal: controller.signal });
        if (operation !== runRef.current) return;
        setSealFileInput(converted.file); setSealSourceMetadata(converted.source); setSealSourceOriginal(file); setTelemetry(converted.telemetry);
        setSelectedTelemetryIndex(converted.telemetry.length ? 0 : null); setSelectedRecord(0); setPage(0);
        setError(''); setOperationStatus(`${converted.records.toLocaleString()} ${converted.source.format} records converted locally. Source SHA-256 recorded; MAVLink frame checksums are not verified by the Tlog converter.`); setBusy('');
        navigate('sandbox', { sample: null, record: 0 });
      } catch (cause) {
        if (operation !== runRef.current) return;
        setBusy('');
        if (cause?.name === 'AbortError') { setOperationStatus('Telemetry import canceled. No source was sealed.'); return; }
        setError(cause?.message || 'Could not parse this telemetry file. Check the documented schema and retry.');
      }
      return;
    }
    if (extension !== 'ulg') {
      setError('Unsupported source format. Choose a .fseal log, a PX4 .ulg capture, a timestamped TSV/TXT file, or CSV, JSON or MAVLink .tlog telemetry. To seal any other file, use Seal.');
      return;
    }
    await importUlog(file);
  };
  const convertCsvDraft = async () => {
    if (!csvDraft) return;
    invalidateCheck(); const operation = runRef.current; const { file, mapping } = csvDraft;
    setBusy('Converting mapped CSV locally…'); setError('');
    const controller = new AbortController(); controllerRef.current = controller;
    try {
      const converted = await convertTelemetryFile(file, { signal: controller.signal, csvMapping: mapping });
      if (operation !== runRef.current) return;
      setSealFileInput(converted.file); setSealSourceMetadata(converted.source); setSealSourceOriginal(file);
      setTelemetry(converted.telemetry); setSelectedTelemetryIndex(converted.telemetry.length ? 0 : null); setSelectedRecord(0); setPage(0);
      setCsvDraft(null); setOperationStatus(`${converted.records.toLocaleString()} CSV records converted locally with the selected mapping. Source SHA-256 recorded; original columns retained.`);
      navigate('sandbox', { sample: null, record: 0 });
    } catch (cause) {
      if (operation !== runRef.current || cause?.name === 'AbortError') return;
      setError(cause?.message || 'Could not convert this CSV using the selected mapping.');
    } finally { if (operation === runRef.current) setBusy(''); }
  };
  const chooseReceipts = async (file) => {
    const token = ++receiptReadRef.current;
    invalidateCheck();
    setReceiptText(''); setReceiptLoading(false); setReceiptSelected(!!file); setReceiptInputError('');
    receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
    if (!file) return;
    setReceiptLoading(true);
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('Receipt file is larger than 4 MiB. Remove receipts or choose a smaller file.');
      const text = decodeReceipts(new Uint8Array(await file.arrayBuffer()));
      if (token !== receiptReadRef.current) return;
      if (!text.trim()) throw new Error('The selected receipts file is empty. Remove receipts to verify the chain without witness evidence.');
      setReceiptText(text); setError('');
    } catch (cause) {
      if (token !== receiptReadRef.current) return;
      const message = cause?.message === 'The selected receipts file is empty. Remove receipts to verify the chain without witness evidence.' || cause?.message?.startsWith('Receipt file is larger')
        ? cause.message
        : 'Could not read the receipts file. Remove receipts or choose the file again to retry.';
      setReceiptText(''); setReceiptInputError(message); setError(message);
      receiptInvalidRef.current = true; receiptInvalidMessageRef.current = message;
    } finally { if (token === receiptReadRef.current) setReceiptLoading(false); }
  };
  const removeReceipts = () => {
    receiptReadRef.current++;
    invalidateCheck();
    setReceiptText(''); setReceiptLoading(false); setReceiptSelected(false); setReceiptInputError(''); setError('');
    receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
    if (receiptInputRef.current) receiptInputRef.current.value = '';
  };

  const doMutation = async (kind, trigger) => {
    if (!result || busy) return;
    const focused = document.activeElement === trigger;
    let moved = false;
    const onFocus = (event) => { if (event.target !== trigger && event.target !== document.body) moved = true; };
    const onPointer = (event) => { if (!trigger.contains(event.target)) moved = true; };
    const onKey = (event) => { if (event.key === 'Tab') moved = true; };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    mutationFocusRef.current = (restore = true) => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      const target = trigger.isConnected && !trigger.disabled ? trigger : document.getElementById(`page-${screen}`);
      if (restore && focused && !moved && document.activeElement === document.body) target?.focus({ preventScroll: true });
    };
    const selectedResult = result;
    const operation = ++runRef.current;
    controllerRef.current?.abort();
    const controller = new AbortController(); controllerRef.current = controller;
    setBusy('Preparing sandbox copy…'); setResult(null);
    try {
      const { file, indexed, receipts, key, label } = selectedResult;
      const changed = await mutateFile(file, indexed, kind, { signal: controller.signal });
      if (operation !== runRef.current || selectedResult !== result) return;
      setTelemetry([]); setSelectedTelemetryIndex(null);
      await runVerify(changed.file, receipts, key, `${label} · ${changed.description}`);
      // The bounded mutation may be a Blob assembled from slices of the imported
      // OPFS-backed file. Keep that source alive until the whole session is cleared.
    } catch (cause) {
      if (operation === runRef.current && cause?.name !== 'AbortError') setError(cause?.message || 'Could not prepare a bounded sandbox copy. Choose the file again and retry.');
    } finally {
      if (operation === runRef.current) setBusy('');
    }
  };

  const loadRecord = useCallback(async (index, runId = runRef.current) => {
    const total = result ? Number(result.native.records) + Number(!!result.indexed.problem && result.indexed.problem.record === Number(result.native.records)) : 0;
    if (!result || index < 0 || index >= total) return;
    const token = ++recordRef.current;
    const telemetrySelection = telemetrySelectionRef.current;
    setSelectedRecord(index); setRecordError(''); setRecordDetail(null);
    try {
      const source = blobSource(result.file);
      const indexedRow = await recordAt(source, result.indexed, index);
      if (token !== recordRef.current || runId !== runRef.current) return;
      if (telemetrySelection === telemetrySelectionRef.current) {
        setSelectedTelemetryIndex((current) => current != null && Number(telemetry[current]?.record) === Number(index)
          ? current
          : nearestTelemetryIndex(telemetry, index, indexedRow.ts));
      }
      const row = await readRecord(source, indexedRow.offset);
      row.index = indexedRow.index;
      if (token !== recordRef.current || runId !== runRef.current) return;
      setRecordDetail(row);
    } catch {
      if (token !== recordRef.current || runId !== runRef.current) return;
      setRecordError(`Could not read record ${index}. Retry loading this record.`);
    }
  }, [result, telemetry]);

  useEffect(() => {
    if (result && (result.indexed.records > 0 || result.indexed.problem)) loadRecord(selectedRecord);
  }, [result, selectedRecord, loadRecord]);

  useEffect(() => {
    if (!result) { setPageRows([]); setFirstRecord(null); return; }
    const epoch = ++routeEpochRef.current;
    const source = blobSource(result.file);
    const controller = new AbortController();
    readIndexedRecords(source, result.indexed, page * PAGE_SIZE, PAGE_SIZE, { signal: controller.signal })
      .then((rows) => { if (epoch === routeEpochRef.current) setPageRows(rows); })
      .catch((cause) => { if (cause?.name !== 'AbortError' && epoch === routeEpochRef.current) setRecordError('Could not load this record page. Retry by changing pages.'); });
    recordAt(source, result.indexed, 0, { signal: controller.signal })
      .then((row) => { if (epoch === routeEpochRef.current) setFirstRecord(row); })
      .catch(() => { if (epoch === routeEpochRef.current) setFirstRecord(null); });
    return () => { controller.abort(); routeEpochRef.current++; };
  }, [result, page]);

  const generateSigningKey = async () => {
    const owner = authEpochRef.current, read = ++signingKeyReadRef.current;
    const isCurrent = () => owner === authEpochRef.current && read === signingKeyReadRef.current;
    setError('');
    try {
      const generated = await generateEd25519SigningKey();
      if (!isCurrent()) return;
      setSigningKey({ ...generated, origin: 'Generated in this tab' });
      setOperationStatus('Ed25519 key generated in memory. Keep an explicit private-key backup before relying on it; no identity is verified.');
    } catch (cause) { if (isCurrent()) setError(cause?.message || 'Could not generate an Ed25519 key in this browser.'); }
  };
  const importSigningKey = async (file) => {
    if (!file) return;
    const owner = authEpochRef.current, read = ++signingKeyReadRef.current;
    const isCurrent = () => owner === authEpochRef.current && read === signingKeyReadRef.current;
    if (file.size > 16 * 1024) { setError('Private key PEM files are limited to 16 KiB.'); return; }
    try {
      const text = await file.text();
      if (!isCurrent()) return;
      const privateKeyPem = await validateEd25519PrivateKey(text);
      if (!isCurrent()) return;
      setSigningKey({ privateKeyPem, publicKeyHex: '', backupFilename: file.name, origin: 'Imported for this tab only' });
      setOperationStatus('Private key loaded in memory for this tab. Import its matching public key separately for verification.');
      setError('');
    } catch (cause) { if (isCurrent()) setError(cause?.message || 'Could not load this private key.'); }
  };
  const clearSigningKey = () => {
    signingKeyReadRef.current++;
    setSigningKey(null);
    const input = document.getElementById('private-key-file');
    if (input) input.value = '';
    setOperationStatus('Private key cleared from app state.');
  };
  const downloadPrivateKeyBackup = () => {
    if (!signingKey?.privateKeyPem) return;
    if (!window.confirm('Download a plaintext private-key backup to this device? Anyone with this file can create matching receipt signatures.')) return;
    download(signingKey.backupFilename || 'hashwing-ed25519-private-key.pem', signingKey.privateKeyPem, 'application/x-pem-file');
    setOperationStatus('Private-key backup downloaded. HashWing does not store or recover it.');
  };
  const downloadSigningPublicKey = () => {
    if (signingKey?.publicKeyHex) download('hashwing-ed25519-public-key.txt', `${signingKey.publicKeyHex}\n`, 'text/plain;charset=utf-8');
  };

  const runSeal = async () => {
    if (sealOutput && !sealOutputAcknowledged) {
      setError('Download the current sealed files or confirm you no longer need them before replacing them.'); setOperationStatus('');
      return;
    }
    receiptReadRef.current++; setReceiptLoading(false);
    invalidateCheck(); setResult(null); setRecordDetail(null);
    const op = ++runRef.current;
    setBusy('Preparing sealed output…');
    await disposeImportedOutput();
    if (op !== runRef.current) return;
    if (!sealFileInput) { setError('Choose a tab-separated timestamp and payload file first.'); setBusy(''); return; }
    if (sealFileInput.size > SEAL_MAX_BYTES) { setError(`The C++ sealer accepts source files up to ${SEAL_MAX_BYTES / 1024 / 1024} MiB.`); setBusy(''); return; }
    controllerRef.current?.abort();
    const controller = new AbortController(); controllerRef.current = controller;
    setBusy('Sealing TSV…'); setError(''); setSealOutput(null);
    try {
      const sealed = await sealFile(sealFileInput, { every: Number(sealInterval), signal: controller.signal, privateKeyPem: signingKey?.privateKeyPem || '' });
      if (op !== runRef.current) return;
      const output = { ...sealed, filename: sealSourceMetadata?.filename || sealFileInput.name, source: sealSourceMetadata, originalSource: sealSourceOriginal };
      setSealOutput(output);
      setSealOutputAcknowledged(false);
      setReceiptText(''); setReceiptSelected(false); setReceiptInputError('');
      receiptInvalidRef.current = false; receiptInvalidMessageRef.current = '';
      if (receiptInputRef.current) receiptInputRef.current.value = '';
      setReceiptText(sealed.receipts); setKeyText(sealed.publicKey);
      const verified = await runVerify(new File([sealed.log], 'sealed.fseal'), sealed.receipts, sealed.publicKey, output.filename, output.source);
      if (!verified) return;
      setOperationStatus('');
    } catch (cause) {
      if (op !== runRef.current || cause?.name === 'AbortError') return;
      setError(cause?.message || 'Could not seal this file. Check the TSV format and retry.');
    } finally { if (op === runRef.current) setBusy(''); }
  };

  // Seal & send: seal the exact bytes of any file, hand one receipt to a witness, later check and give the original back.
  const runProtectSeal = async () => {
    invalidateCheck(); setProtectSealed(null); setProtectResult(null); setRestored(null); setCopyStatus(''); setError(''); setProtectError('');
    const fail = (message) => { setProtectError(message); requestAnimationFrame(() => document.getElementById('protect-file')?.focus()); };
    if (!protectFile) { fail('Choose the file you want to seal.'); return; }
    if (protectFile.size > RAW_MAX_BYTES) { fail(TOO_LARGE_FOR_SMALL); return; }
    let op = ++runRef.current;
    const run = ++protectRunRef.current;
    const controller = new AbortController(); controllerRef.current = controller;
    const sealStart = __REGISTRY_URL__ ? registrySealStart() : null; // the registry owner when sealing began, not when it ends
    const jobScope = localScope;
    setBusy('Sealing your file on this device…'); setProtectStep(1);
    try {
      const packed = await fileToRecords(protectFile);
      if (op !== runRef.current) return;
      setProtectStep(2);
      const sealed = await sealFile(packed.records, { every: 1000000, signal: controller.signal, privateKeyPem: signingKey?.privateKeyPem || '' });
      if (op !== runRef.current) return;
      const log = new File([sealed.log], `${packed.name}.fseal`, { type: 'application/octet-stream' });
      setProtectStep(3);
      const verified = await runVerify(log, sealed.receipts, sealed.publicKey, `${packed.name} (just sealed)`);
      if (!verified) return;
      op = runRef.current; // runVerify started its own operation; Cancel or a newer action changes it
      setBusy('Rebuilding the original from the sealed copy to double-check it…'); setProtectStep(4);
      const back = await recordsToFile(log);
      if (op !== runRef.current) return;
      if (verified.overallVerdict !== 'intact' || !back?.matches) { setResult(null); throw new Error('The sealed copy did not check out, so it was discarded. Choose the file again and retry.'); }
      const landing = toIsoFromLocal(protectLanding);
      const lines = handoverText({ ...packed, receipts: sealed.receipts, publicKey: sealed.publicKey, sealedAt: new Date().toISOString(), checkUrl: `${location.origin}${location.pathname}#/app/verify` }).split('\n');
      if (landing) lines.splice(2, 0, landingLine(landing)); // right after "Sealed:"; embedded mode has no signed slot for it
      if (__REGISTRY_URL__) withPilotLine(lines, pilotLine);
      const fingerprint = await fingerprintHex(sealed.publicKey);
      if (op !== runRef.current) return;
      setProtectTimes(null);
      setProtectResult(verified);
      const jobId = newJobId();
      setResumedJob(null); setPendingResume(null);
      setProtectSealed({ jobId, name: packed.name, bytes: packed.bytes, sha256: packed.sha256, log, savedKey: !!signingKey?.privateKeyPem, fingerprint, handover: lines.join('\n'), jobRef: jobRef.trim() }); setProtectLanding('');
      addJob({ id: jobId, jobRef: jobRef.trim(), name: log.name, mode: 'small', items: 1, bytes: Number(packed.bytes) || log.size, receipt: lines.join('\n'), sealedAt: Date.now() }, jobScope);
      if (__REGISTRY_URL__) registrySealed(sealed.receipts, packed.name, sealStart);
    } catch (cause) {
      if (op !== runRef.current || cause?.name === 'AbortError') return;
      setBusy(''); fail(cause?.message || 'Could not seal this file. Choose it again and retry.');
    } finally { if (op === runRef.current) setBusy(''); if (run === protectRunRef.current) setProtectStep(0); }
  };
  const cancelProtectSeal = () => {
    runRef.current++; protectRunRef.current++;
    controllerRef.current?.abort();
    setBusy(''); setProtectStep(0); setOperationStatus('Sealing cancelled. Your files are still chosen.');
    requestAnimationFrame(() => document.getElementById('protect-seal')?.focus());
  };
  // "Seal more files": the result and the selection go; the step panel comes back with its heading focused.
  const sealMoreProtect = () => {
    invalidateCheck(); setProtectSealed(null); setProtectFile(null); setProtectResult(null); setRestored(null); setCopyStatus(''); setProtectError(''); setProtectLanding(''); setJobRef('');
    afterSealMore();
  };

  const checkFileRef = useRef(null);
  const pickCheckFile = (file, isBundle = false) => {
    invalidateCheck(); checkFileRef.current = file; setCheckFile(file); setProtectResult(null); setRestored(null); setError(''); setCheckError(null); setCheckIsList(isBundle);
    if (isBundle) return;
    // A list holds one record whose payload starts "hashwing-manifest v1"; the real check is verifySealedManifest.
    file?.slice(0, 96).text().then((head) => { if (checkFileRef.current === file) setCheckIsList(head.includes('hashwing-manifest v1 salt=')); }, () => {});
  };
  const proofPickRevision = useRef(0);
  const pickProofInput = async (file) => {
    const revision = ++proofPickRevision.current;
    const hadBundle = Boolean(proofInput);
    setProofInput(null);
    pickCheckFile(null);
    if (hadBundle || /\.zip$/i.test(file?.name || '')) setCheckText('');
    if (!/\.zip$/i.test(file?.name || '')) { pickCheckFile(file); return; }
    try {
      const proof = await openProofBundle(file);
      if (revision !== proofPickRevision.current) return;
      pickCheckFile(proof.log, true);
      proof.bundleName = file.name; // the session strip names the ZIP the user chose, not the list inside it
      setProofInput(proof);
      setCheckText(proof.text);
      return proof;
    } catch (cause) {
      if (revision === proofPickRevision.current) failCheck('check-file', cause.message);
    }
  };
  // "Try a sample": #/app/verify?sample=support-case loads the synthetic HW-TRIAL-001 case (docs/trial/hw-trial-001)
  // into the ordinary check, with its originals, and the check runs as if the files had been chosen by hand.
  const [caseSample, setCaseSample] = useState(null); // { proof, originals } while the sample is the loaded bundle
  const [caseSampleError, setCaseSampleError] = useState('');
  const [caseSampleTry, setCaseSampleTry] = useState(0);
  const caseSampleWanted = route.kind === 'workspace' && route.screen === 'verify' && route.params.get('sample') === 'support-case' && !trialMode;
  const caseSampleActive = !!caseSample && proofInput === caseSample.proof;
  useEffect(() => {
    if (!caseSampleWanted) { if (caseSample) { setCaseSample(null); if (proofInput === caseSample.proof) void pickProofInput(null); } setCaseSampleError(''); return undefined; }
    if (caseSampleActive) return undefined;
    if ((proofInput || checkFile || manifestCheckActive) && !window.confirm('Load the sample support case? This replaces the files chosen on Verify in this tab.')) return undefined;
    let live = true;
    setCaseSampleError('');
    const base = '/flightseal/trial/hw-trial-001/';
    const get = async (path, name) => { const response = await fetch(base + path); if (!response.ok) throw new Error(`${path} returned ${response.status}`); return new File([await response.blob()], name); };
    Promise.all([get('HW-TRIAL-001.hashwing.zip', 'HW-TRIAL-001.hashwing.zip'), get('operator/flight.tlog', 'flight.tlog'), get('reviewer/inspection-note.txt', 'inspection-note.txt')])
      .then(async ([bundle, ...originals]) => { if (!live) return; const proof = await pickProofInput(bundle); if (live && proof) setCaseSample({ proof, originals }); })
      .catch(() => { if (live) setCaseSampleError("The sample couldn't be loaded. Check your connection, then try again."); });
    return () => { live = false; };
  }, [caseSampleWanted, caseSampleTry]); // eslint-disable-line react-hooks/exhaustive-deps
  // The key that checks the signature: one typed under More options, else the one in the message. A chosen company
  // is checked against the signer's fingerprint and never silently dropped (see companyFingerprint).
  const checkAnchorKey = (stated) => checkKey.trim().toLowerCase() || stated;
  const companyFingerprint = () => checkCompany ? (readCompanies().find((pin) => pin.name === checkCompany)?.fingerprint || 'missing') : '';
  const [companyMismatch, setCompanyMismatch] = useState(null); // { for: result, name }: the chosen company did not sign this result
  // A check error is read with its field (focus table): the field gets focus and names the message.
  const failCheck = (field, message) => { setCheckError({ field, message }); requestAnimationFrame(() => document.getElementById(field)?.focus()); };
  const runProtectCheck = async () => {
    invalidateCheck(); setProtectResult(null); setRestored(null); setError(''); setCheckError(null); setCompanyMismatch(null);
    if (!checkFile) { failCheck('check-file', 'Choose the sealed file or list you were given.'); return; }
    // Only the fseal-receipt line is signed. The message's other lines ("Original file", "Files listed", "Sealed")
    // are unsigned text anyone can edit: never show them as facts (parseSealedLine is shown as the sender's clock only).
    const { receipts, publicKey, keyConflict } = parseHandover(checkText);
    if (keyConflict) { failCheck('check-text', 'This message names more than one public key. Paste only the receipt message you received when the flight was sealed.'); return; }
    if (!receipts || !publicKey) { failCheck('check-text', 'Paste the receipt message you received when the flight was sealed. Without it, a rewritten file cannot be told apart from the original.'); return; }
    // The key that must have signed: one typed under More options, else the chosen company's, else the one in the
    // message (then the result can't be green: the signer isn't confirmed).
    let anchor = checkAnchorKey(publicKey);
    const expected = companyFingerprint();
    // Option B (step 6): a typed company key that isn't the message's key still checks a pilot proof under the message
    // key, but only when that proof's signed authorization names exactly the typed key under a pilot-keys pin.
    if (PILOT_AUTHORIZATION_ACCEPTED && anchor !== publicKey && pilotAccepted(await trustForProof(publicKey, checkText).catch(() => null), { companyKey: anchor })) anchor = publicKey;
    let mismatch = expected && (await fingerprintHex(anchor).catch(() => '')) !== expected;
    // ...and a chosen company accepts a pilot of its own, through a pin with exactly that fingerprint.
    if (PILOT_AUTHORIZATION_ACCEPTED && mismatch && pilotAccepted(await trustForProof(anchor, checkText).catch(() => null), { companyFingerprint: expected })) mismatch = false;
    const verified = await runVerify(checkFile, receipts, anchor, checkFile.name, null, (message) => failCheck('check-file', message), PILOT_AUTHORIZATION_ACCEPTED ? checkText : '');
    if (!verified) return;
    if (mismatch) { setCompanyMismatch({ for: verified, name: checkCompany }); setProtectTimes({ for: verified, sealedAt: parseSealedLine(checkText), landing: parseLandingLine(checkText) }); setProtectResult(verified); return; } // never offers the original for another company's key
    const op = runRef.current;
    setProtectTimes({ for: verified, sealedAt: parseSealedLine(checkText), landing: parseLandingLine(checkText) });
    setProtectResult(verified);
    if (verified.overallVerdict !== 'intact' || Number(verified.receiptCoverage.uncovered) !== 0) return;
    setBusy('Rebuilding the original file…');
    try {
      const back = await recordsToFile(checkFile);
      if (op === runRef.current) setRestored(back || 'none');
    } catch (cause) { if (op === runRef.current) failCheck('check-file', cause.message); }
    finally { if (op === runRef.current) setBusy(''); }
  };

  const copyHandover = async () => {
    const { log, handover } = protectSealed; // the copy can finish after this result was discarded and another sealed
    try { await navigator.clipboard.writeText(handover); markProtectSaved(log, 'receipt'); if (protectLogRef.current === log) setCopyStatus('Copied. Paste it into an email or message to the person who will keep it.'); }
    catch { if (protectLogRef.current === log) setCopyStatus('This browser blocked copying. Select the text in the box and copy it, or download the receipt.'); }
  };

  // SHA-256 of a copy the recipient already has, against the digest inside the verified sealed file.
  const compareCopy = async (file) => {
    const target = result;
    setCopyCompare(null);
    if (!file || !restored?.sha256 || target !== protectResult) return;
    try {
      const { bytes, sha256 } = await hashFile(file);
      setCopyCompare({ for: target, name: file.name, bytes, sha256, expected: restored.sha256, matches: sha256 === restored.sha256 });
    } catch (cause) { setError(cause?.message || 'Could not read this copy. Choose it again.'); }
  };

  const clearVideo = () => {
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    videoUrlRef.current = null; setVideoUrl(''); setVideoInfo(null);
    if (videoRef.current) { videoRef.current.removeAttribute('src'); videoRef.current.load(); }
  };
  const inspectVideo = (file) => {
    clearVideo();
    if (!file) return;
    const url = URL.createObjectURL(file); videoUrlRef.current = url;
    setVideoUrl(url);
    setVideoOffset('0');
    setVideoInfo({ url, name: file.name, size: file.size, state: 'Reading browser media metadata…' });
  };

  const setHashRoute = (hash) => {
    if (location.hash !== hash) location.hash = hash.slice(1);
    setRoute(parseRouteHash(hash));
    setMenuOpen(false);
    setError('');
  };
  const beginDemo = () => {
    if (hasUnsavedWork) { setProfileMenuMessage('Download your unsaved work before switching sessions.'); return false; }
    if (activeSession) clearSensitiveWorkspace();
    let session;
    try { session = setLocalSession({ kind: 'guest' }); }
    catch {
      session = { app: 'hashwing', schema: 1, kind: 'guest', userId: globalThis.crypto?.randomUUID?.() || `volatile-${Date.now()}-${Math.random()}` };
      setOperationStatus('Browser session storage is unavailable. This demo session will not be remembered after this tab closes.');
    }
    setActiveSession(session);
    setLocalProfile(null);
    initialLegacyLoadedRef.current = true;
    setHashRoute(routeHash('sandbox', { sample: 'intact' }));
    return true;
  };
  const clearSensitiveWorkspace = () => {
    if (__REGISTRY_URL__) registryLogout();
    authEpochRef.current++;
    signingKeyReadRef.current++;
    setPrivateResetVersion((version) => version + 1);
    runRef.current++;
    controllerRef.current?.abort(); controllerRef.current = null;
    recordRef.current++; routeEpochRef.current++; receiptReadRef.current++;
    const dispose = importDisposeRef.current; importDisposeRef.current = null;
    if (typeof dispose === 'function') Promise.resolve().then(() => dispose()).catch(() => {});
    setBusy(''); setResult(null); setLogFile(null); setReceiptText(''); setReceiptLoading(false); setReceiptSelected(false);
    setReceiptInputError(''); setKeyText(''); setSelectedRecord(0); setRecordDetail(null); setRecordError(''); setPageRows([]); setFirstRecord(null);
    setTelemetry([]); setSelectedTelemetryIndex(null); setHasImportedOutput(false); setPage(0); setSealFileInput(null); setSealSourceMetadata(null); setSealSourceOriginal(null); setSigningKey(null);
    setCsvDraft(null); setShareDialogOpen(false); setFeedbackDialogOpen(false); setInstallDialogOpen(false);
    setUnsavedAsk(null); setUnsavedError(''); setDiscardAsk(false);
    setSealOutput(null); setSealOutputAcknowledged(false); setCurrentSample(null); setDemoLabel(''); setError(''); setOperationStatus('');
    setVideoOffset('0'); clearVideo();
    setManifestUnsaved(null); setManifestOutput(null); setProtectFile(null); setCarryToLarge(null); setProtectSealed(null); setProtectResult(null); setRestored(null); setProtectLanding(''); setProtectTimes(null); setCopyCompare(null); setCopyStatus(''); proofPickRevision.current++; checkFileRef.current = null; setProofInput(null); setCheckFile(null); setCheckText(''); setCheckKey(''); setCheckCompany(''); setCheckIsList(false); setCheckError(null); setLinkToken(''); setVerifyMode(null); setJobRef(''); setProtectStep(0); setProtectError(''); setManifestSealed(false); setResumedJob(null); setPendingResume(null); protectRunRef.current++;
    receiptInvalidRef.current = false; receiptInvalidMessageRef.current = ''; sealPickerRef.current = false;
    if (receiptInputRef.current) receiptInputRef.current.value = '';
    if (workbenchFileRef.current) workbenchFileRef.current.value = '';
    document.querySelectorAll('#root input[type="file"]').forEach((input) => { input.value = ''; });
  };
  // A logout this tab did not choose (another tab, or the workspace server) keeps the unsaved files in memory for one download.
  const keepUnsavedThenClear = (reason) => {
    const parts = unsavedRef.current();
    const files = parts.flatMap((part) => part.files);
    for (const part of parts) part.markSaved(); // it lives in the rescue now
    clearSensitiveWorkspace();
    if (files.length) setRescue({ reason, files });
  };
  const logout = () => {
    if (hasUnsavedWork) { setProfileMenuMessage('Download your unsaved work before logging out.'); return; }
    try { announceLocalLogout({ userId: activeSession?.userId || null }); }
    catch { clearLocalSession(); }
    clearSensitiveWorkspace();
    setActiveSession(null); setLocalProfile(null); setSavedContext(null); setSavedContextError(''); setProfileMenuMessage('');
    legacyGuestInitializedRef.current = false; initialLegacyLoadedRef.current = false;
    history.replaceState(null, '', `${location.pathname}${location.search}#/`);
    setRoute(parseRouteHash('#/'));
    setMenuOpen(false);
  };
  const logoutFromAnotherTab = (message) => {
    const sameActiveProfile = activeSession && message?.userId === activeSession.userId;
    const removedProfile = message?.scope === 'profiles' && activeSession?.kind === 'account' && !message.profileIds?.includes(activeSession.userId);
    const storageWasCleared = message?.scope === 'all';
    const pendingLoginMatches = !activeSession && route.kind === 'login' && authAttemptRef.current.mode === 'login' &&
      localProfileFor({ kind: 'account', userId: message?.userId })?.email === authAttemptRef.current.email;
    if (!sameActiveProfile && !removedProfile && !storageWasCleared && !pendingLoginMatches) return;
    authEpochRef.current++;
    if (!activeSession) { keepUnsavedThenClear('other-tab'); return; }
    clearLocalSession();
    keepUnsavedThenClear('other-tab'); // collects this tab's unsent proofs before clearSensitiveWorkspace signs the registry out
    setActiveSession(null); setLocalProfile(null); setSavedContext(null); setSavedContextError(''); setProfileMenuMessage('');
    legacyGuestInitializedRef.current = false; initialLegacyLoadedRef.current = false;
    history.replaceState(null, '', `${location.pathname}${location.search}#/`);
    setRoute(parseRouteHash('#/'));
  };
  useEffect(() => subscribeToLocalLogout(logoutFromAnotherTab), [activeSession?.userId, route.kind]);
  // A tab that was frozen or hidden when its profile logged out elsewhere may have missed the message.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'hidden' || activeSession?.kind !== 'account') return;
      if (dropRevokedLocalSession()) logoutFromAnotherTab({ type: 'logout', userId: activeSession.userId });
    };
    const events = ['pageshow', 'focus', 'resume', 'visibilitychange'];
    for (const name of events) (name === 'pageshow' || name === 'focus' ? window : document).addEventListener(name, check);
    return () => { for (const name of events) (name === 'pageshow' || name === 'focus' ? window : document).removeEventListener(name, check); };
  }, [activeSession?.userId, route.kind]);

  const finishAuthentication = async (profile, requestedRoute, importGuest, submittedEpoch) => {
    if (submittedEpoch !== authEpochRef.current) return { error: 'Opening the profile was canceled because the local session changed. Try again.' };
    if (hasUnsavedWork) return { error: 'This tab has work that is not saved yet. Download it first, then open the profile.' };
    const guestContext = activeSession?.kind === 'guest' && importGuest && currentSample
      ? { screen: storedScreen(workspaceScreenRef.current), sample: currentSample, record: selectedRecord } : null;
    try {
      if (guestContext) await saveWorkspaceContext(profile.id, guestContext, { isCurrent: () => submittedEpoch === authEpochRef.current });
      if (submittedEpoch !== authEpochRef.current) return { error: 'Opening the profile was canceled because the local session changed. Try again.' };
      setLocalSession({ kind: 'account', userId: profile.id });
    } catch (cause) { return { error: cause?.message || 'Could not start the local profile session.' }; }
    clearSensitiveWorkspace();
    setActiveSession({ app: 'hashwing', schema: 1, kind: 'account', userId: profile.id });
    setLocalProfile({ id: profile.id, email: profile.email });
    let saved = null;
    try { saved = readWorkspaceContext(profile.id); setSavedContextError(''); }
    catch (cause) { setSavedContextError(cause?.message || 'Saved view data is invalid. Remove it before saving another view.'); setProfileMenuMessage(cause?.message || 'Saved view data is invalid. Remove it before saving another view.'); }
    const target = requestedRoute
      ? safeReturnRoute(requestedRoute)
      : guestContext
        ? routeHash(guestContext.screen, { sample: guestContext.sample, record: guestContext.record })
        : saved
          ? routeHash(saved.screen, { sample: saved.sample, record: saved.record })
          : routeHash('sandbox', { sample: 'intact' });
    setSavedContext(saved || guestContext);
    setHashRoute(target);
    return { ok: true };
  };
  const saveCurrentView = async () => {
    if (activeSession?.kind !== 'account' || !currentSample) return;
    const saveEpoch = authEpochRef.current;
    try {
      if (savedContextError) { setProfileMenuMessage(savedContextError); return; }
      const saved = await saveWorkspaceContext(activeSession.userId, { screen: resultTab || storedScreen(screen), sample: currentSample, record: selectedRecord }, { isCurrent: () => authEpochRef.current === saveEpoch && activeSession?.kind === 'account' && activeSession.userId === localProfile?.id });
      setSavedContext({ screen: saved.screen, sample: saved.sample, record: saved.record });
      setSavedContextError('');
      setProfileMenuMessage('Included-sample view saved on this device.');
    } catch (cause) { setProfileMenuMessage(cause?.message || 'Could not save this view.'); }
  };
  const restoreSavedView = () => {
    if (activeSession?.kind !== 'account') return;
    let saved;
    try { saved = readWorkspaceContext(activeSession.userId); }
    catch (cause) { setSavedContextError(cause?.message || 'Saved view data is invalid.'); setProfileMenuMessage(cause?.message || 'Saved view data is invalid.'); return; }
    setSavedContext(saved);
    if (!saved) { setProfileMenuMessage('No saved view is available on this device.'); return; }
    setProfileMenuMessage('Restored the saved included-sample view.');
    setHashRoute(routeHash(saved.screen, { sample: saved.sample, record: saved.record }));
  };
  const deleteSavedView = async () => {
    if (activeSession?.kind !== 'account') return;
    const deleteEpoch = authEpochRef.current;
    try { await removeWorkspaceContext(activeSession.userId, { isCurrent: () => authEpochRef.current === deleteEpoch && activeSession?.kind === 'account' && activeSession.userId === localProfile?.id }); setSavedContext(null); setSavedContextError(''); setProfileMenuMessage('Saved view removed from this device.'); }
    catch (cause) { setProfileMenuMessage(cause?.message || 'Could not remove the saved view.'); }
  };
  const removeActiveProfile = async () => {
    if (activeSession?.kind !== 'account' || !localProfile?.id) return;
    if (hasUnsavedWork) { setProfileMenuMessage('Download your unsaved work before removing this profile.'); return; }
    if (!window.confirm('Remove this local profile, its saved view and its jobs from this browser? This cannot be undone.')) return;
    const id = localProfile.id;
    const epoch = authEpochRef.current;
    try { await removeLocalProfile(id, { isCurrent: () => authEpochRef.current === epoch && activeSession?.kind === 'account' && activeSession.userId === id }); }
    catch (cause) { setProfileMenuMessage(cause?.message || 'Could not remove this local profile.'); return; }
    const scope = `profile:${id}`;
    removedScopesRef.current.add(scope); // before the store closes: both seal paths write jobs through addJob
    if (jobsStoreRef.current?.scope === scope) { jobsStoreRef.current.store.close(); jobsStoreRef.current = null; } // an open connection would block the delete
    await deleteJobsDb(scope);
    if (authEpochRef.current !== epoch) return;
    announceLocalLogout({ userId: id });
    logout();
  };

  useEffect(() => {
    if (route.kind !== 'workspace' || activeSession) return;
    if (legacyGuestInitializedRef.current && route.legacy) return;
    legacyGuestInitializedRef.current = route.legacy;
    let guest;
    try { guest = setLocalSession({ kind: 'guest' }); }
    catch { guest = { app: 'hashwing', schema: 1, kind: 'guest', userId: globalThis.crypto?.randomUUID?.() || `volatile-${Date.now()}-${Math.random()}` }; }
    setActiveSession(guest); setLocalProfile(null);
  }, [route.kind, route.route, route.legacy, route.screen, route.sample, route.record, activeSession?.userId]);

  const resultTitle = result ? humanStatus(result.overallVerdict || result.native.verdict) : null;
  const evidenceSummary = result ? (result.needsTrustedKey
    ? 'Receipt signatures are unchecked because no trusted key was supplied.'
    : result.receiptChecks.length === 0
      ? 'No receipts were supplied; only the native hash chain was checked.'
      : result.receiptChecks.some((receipt) => receipt.check !== 'ok')
        ? 'One or more receipt checks are unverified or failed.'
        : 'The supplied receipt signatures were checked by the native verifier.') : '';
  // Key trust: only a signature that checked out can be "trusted" or "not in your list"; the lookup is local.
  useEffect(() => {
    if (!result || result.needsTrustedKey || !result.key || !result.receiptChecks.length) return undefined;
    const checks = result.receiptChecks.map((receipt) => receipt.check);
    if (checks.includes('bad-signature')) { setKeyTrust({ for: result, status: 'invalid-signature' }); return undefined; }
    if (checks.includes('wrong-key')) { setKeyTrust({ for: result, status: 'wrong-key' }); return undefined; }
    if (!checks.every((check) => check === 'ok')) return undefined;
    let live = true;
    (PILOT_AUTHORIZATION_ACCEPTED ? trustForProof(result.key, result.message) : trustForKey(result.key)).then((trust) => { if (live) setKeyTrust({ ...trust, for: result }); }, () => {});
    return () => { live = false; };
  }, [result, pinsVersion, trustTick]);
  const protectView = !!result && result === protectResult;
  const serverPersistence = typeof document !== 'undefined' && !!document.querySelector('meta[name="server-persistence"][content="enabled"]');
  const resultTab = screen === 'verify' && result && !protectView ? route.tab : null; // Records and Receipts exist only for a checked flight log
  const registryLine = __REGISTRY_URL__ ? useRegistryTimeField(protectView ? result.receipts : '', { fromLink: !!shareToken }) : null; // eslint-disable-line react-hooks/rules-of-hooks -- a build-time constant
  // AC-37: one share fetch feeds the record panel and both Verify paths; the check compares it with the receipt line.
  const shareView = __REGISTRY_URL__ ? useShareRecord(shareToken) : null; // eslint-disable-line react-hooks/rules-of-hooks -- a build-time constant
  const recordCheck = __REGISTRY_URL__ ? useRegistryRecordCheck(shareView, checkIsList ? parseHandover(checkText).receipts : protectView ? result.receipts : '') : null; // eslint-disable-line react-hooks/rules-of-hooks -- a build-time constant
  const resultTimes = protectView && protectTimes?.for === result ? timeFields({ landing: protectTimes.landing, landingSigned: false, sealedAt: protectTimes.sealedAt, registry: registryLine }) : null;
  // A just-sealed result is the sender's own key, so the recipient's trust line is not shown for it.
  const shownTrust = keyTrust?.for === result && !(protectView && !resultTimes) ? keyTrust : null;
  const trustLines = shownTrust ? [`Key trust: ${trustLine(shownTrust, SOURCES)}`, ...(shownTrust.entry ? [`Key source: ${SOURCES[shownTrust.entry.source] || shownTrust.entry.source}`] : [])] : [];
  const fileComparison = protectView ? [
    ...(restored && restored !== 'none' ? [{ subject: 'Recovered file', name: restored.name, bytes: restored.bytes, sha256: restored.actualSha256, expected: restored.sha256, matches: restored.matches }] : []),
    ...(copyCompare?.for === result ? [{ subject: 'Your copy', ...copyCompare }] : []),
  ] : [];
  // Verify, files form (EXPERIENCE.md "Verify"): the small-file verdict, its lines and its one-row comparison.
  const fieldError = (field) => checkError?.field === field ? checkError.message : '';
  const checkPins = screen === 'verify' ? readCompanies() : []; // re-read on each render; a pin change re-renders through pinsVersion
  const listKey = checkIsList ? (({ publicKey, keyConflict }) => ({ anchor: checkAnchorKey(publicKey), keyConflict }))(parseHandover(checkText)) : { anchor: '', keyConflict: false };
  const checkWhy = !checkFile ? 'Choose the sealed file or list' : !checkText.trim() ? 'Paste the receipt message' : '';
  const toTrust = (e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate('trust'); };
  const checkOptions = <details className="report-details check-options" onKeyDown={closeDisclosure}><summary>More options <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body">
    <label className="field-label" htmlFor="check-key">Public key the sender gave you separately <span>(64 hexadecimal digits)</span></label>
    <input id="check-key" className="mono-input" value={checkKey} autoComplete="off" spellCheck="false" onChange={(e) => { invalidateCheck(); setProtectResult(null); setRestored(null); setCheckKey(e.target.value); }} />
    <TrustedKeyPinControls idPrefix="check-key-pin" value={checkKey} onUse={(value) => { invalidateCheck(); setProtectResult(null); setRestored(null); setCheckKey(value); }} />
  </div></details>;
  const smallChecks = protectView ? result.receiptChecks.map((receipt) => receipt.check) : [];
  const smallSigned = protectView && result.overallVerdict === 'intact' && smallChecks.length > 0 && smallChecks.every((check) => check === 'ok');
  const smallCovered = protectView && Number(result.receiptCoverage.uncovered) === 0;
  const smallRows = protectView ? [
    ...(restored && restored !== 'none' ? [{ key: 'recovered', name: restored.name, status: restored.matches ? 'match' : 'bytes-differ', bytes: restored.bytes, sha256: restored.actualSha256 }] : []),
    ...(copyCompare?.for === result ? [{ key: 'copy', name: `Your copy: ${copyCompare.name}`, status: copyCompare.matches ? 'match' : 'bytes-differ', bytes: copyCompare.bytes, sha256: copyCompare.sha256 }] : []),
  ] : [];
  // Shown once the trust lookup and the rebuild of the original have finished, so the headline never changes under focus.
  const smallMismatch = protectView && companyMismatch?.for === result ? companyMismatch.name : '';
  const smallReady = protectView && resultTimes && (!smallSigned || keyTrust?.for === result) && (!smallSigned || !smallCovered || restored != null || smallMismatch) && !(__REGISTRY_URL__ && recordCheck?.pending);
  // A failing check's sentence comes from the failure only: the chain's description is used when the chain itself
  // failed, never when it passed (it would read "intact" under "Not verified", e.g. a receipt made for other bytes).
  const smallReason = (protectView && [result.native.status !== 'intact' && result.native.description, result.indexed.problem && result.indexed.description].find(Boolean)) || "The sealed file doesn't match the receipt message.";
  const smallChecked = smallReady ? verdict({ company: smallMismatch ? { name: smallMismatch, matches: false } : null, signed: smallSigned, reason: smallReason, trust: keyTrust?.for === result ? keyTrust : null, items: smallRows, coverage: { covered: result.receiptCoverage.covered, total: result.native.records } }) : null;
  // A share link's record can only lower the result (AC-37); every line and report below reads the lowered one.
  const smallRecord = __REGISTRY_URL__ && smallChecked && recordCheck?.apply ? recordCheck.apply(smallChecked) : null;
  const smallVerdict = smallRecord ? smallRecord.result : smallChecked;
  const smallLines = smallVerdict ? [
    ['Signature', smallChecks.length && smallChecks.every((check) => check === 'ok') ? 'Valid' : 'Not valid'],
    ...(smallMismatch ? [['Trusted company', `Not signed by ${smallMismatch}'s key`]] : []),
    // Under a company mismatch the signer's own trust line would read green beside a red headline: shown only when it is bad.
    ...(keyTrust?.for === result && !(smallMismatch && TRUST_KIND[keyTrust.status] !== 'bad') ? [['Key trust', <TrustLine trust={keyTrust} />]] : []),
    ['Files', <span className="mono-values">{countsLine(smallRows, [])}</span>],
    ['Receipt coverage', smallCovered ? 'All items covered' : `Receipts cover ${fmtBig(result.receiptCoverage.covered)} of ${fmtBig(result.native.records)} records`],
    ...(registryLine ? [['Registry', registryLine.value]] : []),
    ...(smallRecord ? [recordRow(smallRecord.line)] : []),
  ] : [];
  // Verify's small-file reports: each starts with the headline's Result line (and the company check, when one was chosen).
  const smallResultLines = smallVerdict ? [`Result: ${smallVerdict.headline}. ${smallVerdict.sentence}`, ...(smallMismatch ? [`Trusted company: not signed by ${smallMismatch}'s key`] : []), ...(smallRecord ? [`${smallRecord.line.label}: ${smallRecord.line.value}`] : [])] : [];
  const smallDownloads = smallVerdict ? [
    ['Download text report', () => download('hashwing-check-report.txt', `${smallResultLines.join('\n')}\n${reportText}`)],
    ['Download Markdown report', () => download('hashwing-check-report.md', `${smallResultLines.join('\n\n')}\n\n${reportMarkdown}`, 'text/markdown;charset=utf-8')],
    ['Download JSON', () => download('hashwing-check-report.json', JSON.stringify({ result: smallResultLines[0], verdict: { key: smallVerdict.key, headline: smallVerdict.headline, sentence: smallVerdict.sentence }, trustedCompany: smallMismatch ? { name: smallMismatch, signed: false } : null, ...JSON.parse(reportJson), ...(smallRecord ? { record: smallRecord.line } : {}) }, null, 2), 'application/json')],
  ] : [];
  const comparisonLine = (item) => `${item.subject} ${item.name}: ${item.matches ? 'Matches' : `${BYTES_DIFFER.title}. ${BYTES_DIFFER.text}`} (SHA-256 ${item.sha256}; sealed ${item.expected})`;
  const selectedTelemetryPoint = selectedTelemetryIndex == null ? null : telemetry[selectedTelemetryIndex];
  const selectedTimestamp = selectedTelemetryPoint?.timestampUs ?? recordDetail?.ts ?? null;
  const firstTimestamp = telemetry[0]?.timestampUs ?? firstRecord?.ts ?? null;
  const syncVideo = () => {
    const media = videoRef.current;
    const feedback = (message) => setVideoInfo((current) => current && ({ ...current, syncMessage: message }));
    if (!media || selectedTimestamp == null || firstTimestamp == null) {
      setError('Load a flight record and choose a local video before syncing.');
      return;
    }
    if (media.error || media.readyState < 1 || !Number.isFinite(media.duration)) {
      feedback('Wait for playable video metadata, or choose another clip. H.264/AAC MP4 is supported by most browsers.');
      return;
    }
    const offset = Number(videoOffset);
    const delta = asBig(selectedTimestamp) - asBig(firstTimestamp);
    if (!Number.isFinite(offset) || delta > BigInt(Number.MAX_SAFE_INTEGER) || delta < BigInt(Number.MIN_SAFE_INTEGER)) {
      feedback('The timestamp gap or offset cannot be aligned safely. Select a closer record and enter a finite offset.');
      return;
    }
    const target = Number(delta) / 1_000_000 + offset;
    if (!Number.isFinite(target) || target < 0 || target > media.duration) {
      feedback('The calculated time is outside this video. Adjust the manual offset.');
      return;
    }
    try {
      media.currentTime = target;
      feedback(`Video positioned at ${target.toFixed(3)} seconds for record ${fmtBig(selectedRecord)}${selectedTelemetryPoint ? ` using telemetry from record ${fmtBig(selectedTelemetryPoint.record)} at ${fmtBig(selectedTelemetryPoint.timestampUs)} µs` : ''}.`);
    } catch {
      feedback('This clip could not seek to the selected record. Reload the clip or convert it to H.264/AAC MP4.');
    }
  };
  const reportText = result ? [
    `HashWing verification report: ${result.label}`,
    `Engine: ${result.native.engine}`,
    `Native chain result: ${result.native.verdict.toUpperCase()} (${result.native.status})`,
    `Overall evidence status: ${(result.overallVerdict || result.native.verdict).toUpperCase()}`,
    `Application evidence: ${evidenceSummary}`,
    `Records checked: ${String(result.native.records)}`,
    `Good bytes: ${String(result.native.goodBytes)}`,
    `Verified log whole-file SHA-256: ${result.native.fileSha256 || 'Unavailable'}`,
    `Head: ${result.native.head}`,
    `Time reversals: ${String(result.native.timeReversals)}`,
    `Receipt coverage: ${String(result.receiptCoverage?.covered ?? result.native.covered)} covered; ${String(result.receiptCoverage?.uncovered ?? result.native.uncovered)} uncovered`,
    ...(result.receiptChecks.length ? ['', 'Receipt checks:', ...result.receiptChecks.map((r, i) => `  ${i + 1}. after ${r.count}: ${r.description} [${r.check}]`)] : ['Receipts: none supplied']),
    ...(result.source ? ['', 'Imported source:', `  Format: ${result.source.format}`, ...(result.source.filename ? [`  Original filename: ${result.source.filename}`] : []), `  Bytes: ${String(result.source.bytes)}`, `  SHA-256: ${result.source.sha256}`, ...(result.source.converterVersion ? [`  Converter: ${result.source.converterVersion}`, ...result.source.transformations.map((step) => `  Transformation: ${step}`)] : []), ...(result.source.fieldMapping ? [`  CSV field mapping: ${csvMappingSummary(result.source.fieldMapping)}`] : [])] : []),
    ...(result.source ? [`  Source mapping: ${result.source.recordMappings?.length || 0} explicit record identifiers; original bytes are retained separately in the evidence bundle when available.`] : []),
    '', 'Custody events: HashWing records the selected input metadata and local processing result only. It does not establish independent acquisition or custody.',
    `Signature basis: ${result.receiptChecks.length ? (result.needsTrustedKey ? 'receipt signatures were not checked against a trusted public key' : 'receipt signatures were checked against the supplied public key; external trust in that key is user-established') : 'no receipt signatures supplied'}`,
    'User-entered identity: none recorded. Key possession does not establish a pilot or operator identity.',
    ...trustLines,
    ...(resultTimes ? ['', 'Times:', ...resultTimes.map((field) => `  ${field.label}: ${field.value} (${field.basis})`)] : []),
    ...(fileComparison.length ? ['', 'File comparison:', ...fileComparison.map((item) => `  ${comparisonLine(item)}`)] : []),
    `Path evidence: ${selectedTelemetryPoint ? `record ${selectedTelemetryPoint.record}, timestamp ${selectedTelemetryPoint.timestampUs} µs${selectedTelemetryPoint.sourceOffset == null ? '' : `, source byte ${selectedTelemetryPoint.sourceOffset}`}; ${Number.isFinite(selectedTelemetryPoint.latitudeDeg) && Number.isFinite(selectedTelemetryPoint.longitudeDeg) ? 'coordinates are source values, not independently authenticated' : 'location unavailable at this record; no GPS point was fabricated'}` : telemetry.length ? 'telemetry records are available; no point was selected and location may be unavailable' : 'location unavailable; no GPS point was fabricated'}`,
    'Time basis: timestamps are source values; no trusted time source or acquisition-time protection is established.',
    ...(result.indexed.problem ? ['', `First failure: ${problemLabel(result.indexed.problem.token)} (${result.indexed.problem.token}) at record ${result.indexed.problem.record}`, `Byte offset: ${result.indexed.problem.offset}`, ...(result.indexed.problem.expected != null ? [`Expected: ${String(result.indexed.problem.expected)}`] : []), ...(result.indexed.problem.actual != null ? [`Actual: ${String(result.indexed.problem.actual)}`] : []), result.indexed.problem.detail || ''] : []),
    '', 'This integrity result does not establish that recorded sensor data was true.',
  ].filter((line) => line !== undefined).join('\n') + '\n' : '';
  const reportJson = result ? JSON.stringify({
    engine: result.native.engine, nativeVerdict: result.native.verdict, overallVerdict: result.overallVerdict || result.native.verdict, status: result.native.status,
    records: String(result.native.records), goodBytes: String(result.native.goodBytes), wholeFileSha256: result.native.fileSha256 || null, head: result.native.head,
    covered: String(result.receiptCoverage?.covered ?? result.native.covered), uncovered: String(result.receiptCoverage?.uncovered ?? result.native.uncovered),
    receiptChecks: result.receiptChecks.map((r) => ({ ...r, count: String(r.count) })),
    source: result.source || null,
    firstFailure: result.indexed.problem ? { type: problemLabel(result.indexed.problem.token), token: result.indexed.problem.token, record: String(result.indexed.problem.record), offset: String(result.indexed.problem.offset), expected: result.indexed.problem.expected ?? null, actual: result.indexed.problem.actual ?? null } : null,
    keyTrust: shownTrust ? { status: shownTrust.status, line: trustLine(shownTrust, SOURCES), company: shownTrust.entry?.name ?? null, source: shownTrust.entry?.source ?? null, sourceLabel: shownTrust.entry ? SOURCES[shownTrust.entry.source] || shownTrust.entry.source : null, fingerprint: shownTrust.fingerprint || null, addedAt: shownTrust.entry?.addedAt || null, confirmedAt: shownTrust.entry?.confirmedAt || null, replacedAt: shownTrust.entry?.replacedAt || null, compromisedAt: shownTrust.compromisedAt || shownTrust.entry?.compromisedAt || null } : null,
    timeProvenance: resultTimes ? { fields: resultTimes } : null,
    fileComparison: fileComparison.length ? { items: fileComparison.map(({ for: _for, ...item }) => ({ ...item, status: item.matches ? 'Matches' : BYTES_DIFFER.title })), bytesDiffer: fileComparison.some((item) => !item.matches) ? BYTES_DIFFER : null } : null,
    report: reportText,
  }, null, 2) : '';
  const reportMarkdown = result ? `# HashWing integrity evidence report\n\n${reportText.split('\n').filter(Boolean).map((line) => line.startsWith('  ') ? `  - ${line.trim()}` : line.endsWith(':') ? `\n## ${line.slice(0, -1)}\n` : line).join('\n')}\n\n## Reverification\n\nUse the exported .fseal log, receipt file, and public key with FlightSeal's independent verifier. Verify the public key with its holder through a separate channel.\n\nThis report does not establish legal admissibility, sensor truth, capture-time integrity, verified personhood, trusted time, or independent custody.\n` : '';
  const downloadPdf = async () => {
    if (!result) return;
    const owner = authEpochRef.current, operation = runRef.current;
    const isCurrent = () => owner === authEpochRef.current && operation === runRef.current;
    try {
      const { createIntegrityPdf, fingerprintPublicKey } = await import('./report-pdf.mjs');
      if (!isCurrent()) return;
      const fingerprint = await fingerprintPublicKey(result.key);
      if (!isCurrent()) return;
      const issue = result.indexed.problem;
      const pdf = await createIntegrityPdf({
        title: 'HashWing integrity report',
        lines: [
          `File: ${result.label}`,
          `Native engine: ${result.native.engine}`,
          `Native chain result: ${result.native.verdict.toUpperCase()} (${result.native.status})`,
          `Overall evidence status: ${(result.overallVerdict || result.native.verdict).toUpperCase()}`,
          `Records checked: ${String(result.native.records)}`,
          `Good bytes: ${String(result.native.goodBytes)}`,
          `Verified log whole-file SHA-256: ${result.native.fileSha256 || 'Unavailable'}`,
          `Full chain head: ${result.native.head}`,
          `Public key SHA-256 fingerprint: ${fingerprint}`,
          `Receipt coverage: ${String(result.receiptCoverage?.covered ?? result.native.covered)} covered; ${String(result.receiptCoverage?.uncovered ?? result.native.uncovered)} uncovered`,
          '## Receipt checks',
          ...(result.receiptChecks.length ? result.receiptChecks.map((receipt) => `After ${receipt.count}: ${receipt.check} - ${receipt.description}; head ${receipt.head}; key ${receipt.key}`) : ['No receipts were supplied.']),
          ...(result.source ? ['## Imported source', `Format: ${result.source.format}`, ...(result.source.filename ? [`Original filename: ${result.source.filename}`] : []), `Bytes: ${String(result.source.bytes)}`, `Source SHA-256: ${result.source.sha256}`, ...(result.source.converterVersion ? [`Converter: ${result.source.converterVersion}`, ...result.source.transformations.map((step) => `Transformation: ${step}`)] : []), ...(result.source.fieldMapping ? [`CSV field mapping: ${csvMappingSummary(result.source.fieldMapping)}`] : [])] : []),
          ...(result.source ? [`Source mapping identifiers: ${result.source.recordMappings?.length || 0}; original source bytes are available separately in the bundle when this was a converted import.`] : []),
          'Custody events: local selection and processing evidence only; no independent custody is established.',
          `Signature/trust basis: ${result.receiptChecks.length ? result.needsTrustedKey ? 'unchecked against trusted public key' : 'checked against user-supplied public key; external trust is user-established' : 'no signatures supplied'}.`,
          'User-entered operator identity: none recorded. Key possession does not establish pilot identity.',
          ...trustLines,
          ...(resultTimes ? ['## Times', ...resultTimes.map((field) => `${field.label}: ${field.value} (${field.basis})`)] : []),
          ...(fileComparison.length ? ['## File comparison', ...fileComparison.map(comparisonLine)] : []),
          `Path evidence: ${selectedTelemetryPoint ? `record ${selectedTelemetryPoint.record} at ${selectedTelemetryPoint.timestampUs} µs${selectedTelemetryPoint.sourceOffset == null ? '' : `, source byte ${selectedTelemetryPoint.sourceOffset}`}; ${Number.isFinite(selectedTelemetryPoint.latitudeDeg) && Number.isFinite(selectedTelemetryPoint.longitudeDeg) ? 'source coordinates are not independently authenticated' : 'location unavailable at this record; no GPS point was fabricated'}` : telemetry.length ? 'telemetry records available; no point selected and location may be unavailable' : 'location unavailable; no GPS point was fabricated'}.`,
          'Timestamps are source values; no trusted time or capture-time protection is established.',
          ...(issue ? ['## First failure', `Type: ${problemLabel(issue.token)} (${issue.token})`, `Record: ${String(issue.record)}`, `Byte offset: ${String(issue.offset)}`, ...(issue.expected != null ? [`Expected: ${String(issue.expected)}`] : []), ...(issue.actual != null ? [`Actual: ${String(issue.actual)}`] : []), issue.detail || ''] : ['First failure: none reported.']),
          'Receipt v1 has no signed issue timestamp.',
          'This integrity report is not a legal guarantee, court-admissible certificate, or claim that sensor data is true.',
        ],
      });
      if (isCurrent()) download('hashwing-integrity-report.pdf', pdf, 'application/pdf');
    } catch (cause) {
      if (isCurrent()) setError(cause?.message || 'Could not create the PDF report. Download the text or JSON report instead.');
    }
  };
  const downloadEvidenceBundle = async () => {
    if (!result) return;
    const owner = authEpochRef.current, operation = runRef.current;
    const isCurrent = () => owner === authEpochRef.current && operation === runRef.current;
    try {
      const { fingerprintPublicKey } = await import('./report-pdf.mjs');
      if (!isCurrent()) return;
      const fingerprint = await fingerprintPublicKey(result.key);
      if (!isCurrent()) return;
      const files = [
        { name: 'verified-log.fseal', blob: result.file },
        ...(sealOutput?.originalSource ? [{ name: `original-source-${sealOutput.originalSource.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 100) || 'source.bin'}`, blob: sealOutput.originalSource }] : []),
        { name: 'receipts.txt', bytes: new TextEncoder().encode(result.receipts || '') },
        { name: 'public-key.txt', bytes: new TextEncoder().encode(`${result.key || ''}\n`) },
        { name: 'verification-report.txt', bytes: new TextEncoder().encode(reportText) },
        { name: 'verification-report.json', bytes: new TextEncoder().encode(reportJson) },
        { name: 'bundle-notes.txt', bytes: new TextEncoder().encode(`HashWing / FlightSeal local verification export\nEngine: ${result.native.engine}\nRecords: ${result.native.records}\nWhole-file SHA-256: ${result.native.fileSha256 || 'unavailable'}\nChain head: ${result.native.head}\nPublic-key SHA-256 fingerprint: ${fingerprint}\nBundle export does not establish sensor truth, acquisition time, key identity, independent custody or legal admissibility.\n${result.source ? `Imported source: ${JSON.stringify(result.source)}\n` : ''}`) },
      ];
      const zip = await createStoreZip(files);
      if (!isCurrent()) return;
      const url = URL.createObjectURL(zip); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'hashwing-evidence-bundle.zip'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
      setOperationStatus('Evidence bundle downloaded. Share the files and key separately; this bundle is not independent custody.');
    } catch (cause) { if (isCurrent()) setError(cause?.message || 'Could not create the evidence bundle. Use the individual report and log downloads.'); }
  };
  const totalRows = result ? Number(result.native.records) + Number(!!result.indexed.problem && result.indexed.problem.record === Number(result.native.records)) : 0;
  const pageCount = result ? Math.max(1, Math.ceil(totalRows / PAGE_SIZE)) : 1;
  const rowStart = page * PAGE_SIZE;
  const activeReceiptChecks = result?.receiptChecks || [];
  // A Records or Receipts tab without a checked flight log is dropped from the address (a sample in the URL loads one first).
  useEffect(() => { const live = parseLocation(location); /* a sample load in this same render may already have written its address */ if (screen === 'verify' && route.tab && !result && !route.sample && !live.sample && !busy) { history.replaceState(null, '', workspaceHref('verify')); setRoute(parseLocation(location)); } }, [screen, route.tab, result, route.sample, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(screen==='verify'&&route.tab==='receipts'&&result&&/^[1-9][0-9]*$/.test(route.params.get('receipt')||''))document.getElementById('receipt-'+route.params.get('receipt'))?.focus();},[screen,result,route.params.get('receipt')]);
  const selectedFileName = workbenchFileRef.current?.files?.[0]?.name || '';
  useEffect(()=>{
    const readCurrent=()=>result ? {kind:result.source?'sealing':'verification',title:result.label,payload:{engine:result.native.engine,verdict:result.overallVerdict||result.native.verdict,status:result.native.status,records:String(result.native.records),good_bytes:String(result.native.goodBytes),sha256:result.native.fileSha256,chain_head:result.native.head,public_key:result.key,receipt_count:result.receiptChecks.length,covered:String(result.receiptCoverage?.covered??result.native.covered),uncovered:String(result.receiptCoverage?.uncovered??result.native.uncovered),first_failure:result.indexed.problem?{type:result.indexed.problem.token,record:String(result.indexed.problem.record),offset:String(result.indexed.problem.offset)}:null,source:result.source||null}} : null;
    globalThis.WorkspaceStore.register({readCurrent,readArtifacts:()=>result?[{name:'source.fseal',blob:result.file},...(result.receipts?[{name:'witness.receipts',blob:new Blob([result.receipts],{type:'text/plain'})}]:[])]:[],onLogout:()=>keepUnsavedThenClear('workspace'),restore:async(run,files,isCurrent)=>{if(!files[0])throw Error('No source artifact was saved with this run. Download its report instead.');const receipts=files[1]?await files[1].text():'';if(!isCurrent())return;navigate('sandbox');await runVerify(new File([files[0]],'saved-source.fseal'),receipts,run.payload.public_key||'',run.title,run.payload.source||null);}});
    globalThis.WorkspaceStore.capture(readCurrent(),{autosave:false});
  },[result]);
  const returnTo = route.params.get('returnTo') || '';
  const renderedAuthEpoch = authEpochRef.current;
  const quickStartScope = activeSession?.kind === 'account' ? `profile_${activeSession.userId}` : `guest_${activeSession?.userId || 'anonymous'}`;
  const quickStartStorageKey = `flightseal_quickstart_${quickStartScope}_v1`;
  const installKind = installPrompt ? 'prompt' : detectInstallKind();

  const checkInputs = <>
          <label className="field-label" htmlFor="check-file">Proof bundle or sealed file <span>(.zip, .fseal)</span></label>
          <input id="check-file" type="file" accept=".zip,.fseal,application/zip,application/octet-stream" aria-invalid={fieldError('check-file') ? 'true' : undefined} aria-describedby={fieldError('check-file') ? 'check-file-error' : undefined} onChange={(e) => {
            const file = e.target.files?.[0] || null;
            const leavingSample = caseSampleActive;
            void pickProofInput(file).then(() => {
              if (!leavingSample) return;
              // The user's own file replaces the sample: drop it from the address, and give the input (remounted outside
              // "Files in this sample") the file it was given, so the form shows what is loaded.
              setHashRoute(routeHash('verify'));
              requestAnimationFrame(() => { const input = document.getElementById('check-file'); if (input && file && !input.files?.length) { const list = new DataTransfer(); list.items.add(file); input.files = list.files; } });
            });
          }} />
          {fieldError('check-file') && <p id="check-file-error" className="field-hint field-error">{fieldError('check-file')}</p>}
          <div hidden={proofInput?.log === checkFile}><label className="field-label" htmlFor="check-text">Receipt message</label>
          <textarea id="check-text" className="mono-input" rows={6} value={checkText} spellCheck="false" aria-invalid={fieldError('check-text') ? 'true' : undefined} aria-describedby={`check-text-hint${fieldError('check-text') ? ' check-text-error' : ''}`} onChange={(e) => { invalidateCheck(); setCheckText(e.target.value); setProtectResult(null); setRestored(null); setError(''); setCheckError(null); }} />
          <p id="check-text-hint" className="field-hint">Paste the whole message you were sent when the files were sealed, not one that arrives with the files now.</p>
          {fieldError('check-text') && <p id="check-text-error" className="field-hint field-error">{fieldError('check-text')}</p>}</div>
          {checkPins.length ? <><label className="field-label" htmlFor="check-company">Trusted company <span>(optional)</span></label>
            <select id="check-company" value={checkCompany} onChange={(e) => { invalidateCheck(); setProtectResult(null); setRestored(null); setCheckCompany(e.target.value); }}><option value="">Not chosen: look the key up in my list</option>{checkPins.map((pin) => <option key={pin.name} value={pin.name}>{pin.name}</option>)}</select></>
            : <><p className="field-label">Trusted company</p><p className="field-hint">No trusted companies yet. <a href={workspaceHref('trust')} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate('trust'); }}>Add one on Trust</a></p></>}
  </>;
  if (route.kind === 'legal') return <><header className="auth-header"><a className="landing-brand" href="#/"><span className="brand-mark" aria-hidden="true">H</span><span>HashWing</span></a><nav className="auth-persistent-actions" aria-label="Workspace"><a href="#/app/sandbox">Launch Workspace</a></nav></header><LegalPage page={route.page} onBack={() => setHashRoute('#/')} onClearCache={() => { navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_FLIGHTSEAL_CACHES' }); setOfflineReady(false); setOfflineStatus('FlightSeal-owned caches were requested for removal. Other apps’ caches are left alone.'); }} cacheStatus={offlineStatus} onFeedback={() => setFeedbackDialogOpen(true)} onInstall={installApp} onRestartQuickStart={() => { setQuickStartDismissed(false); try { localStorage.removeItem(quickStartStorageKey); } catch {} setHashRoute(routeHash('sandbox')); }} /><InstallGuide open={installDialogOpen} onClose={() => setInstallDialogOpen(false)} ios={installKind === 'ios'} /><FeedbackDialog key={`feedback-${privateResetVersion}`} open={feedbackDialogOpen} onClose={() => setFeedbackDialogOpen(false)} route={route.route} /></>;

  const rescueNotice = rescue && <section className="rescue-notice" aria-label="Unsaved work">
    <p role="status">{rescue.reason === 'other-tab' ? 'Your local profile was closed in another tab. This tab kept work that was not saved yet.' : 'Your workspace session ended. This tab kept work that was not saved yet.'} It stays only until you close this tab.</p>
    {unsavedControl}
    {discardAsk ? <><p role="alert">This deletes the only copy of this work.</p>
      <div className="actions-row"><button type="button" className="button secondary" onClick={() => { setRescue(null); setDiscardAsk(false); setUnsavedAsk(null); }}>Delete it</button><button type="button" className="button secondary" onClick={() => setDiscardAsk(false)}>Keep it</button></div></>
      : <div className="actions-row"><button type="button" className="button secondary" onClick={() => setDiscardAsk(true)}>Discard</button></div>}
  </section>;
  if (route.kind === 'landing') return <FrontDoor notice={rescueNotice} key={privateResetVersion} sampleHref={trialMode ? null : routeHash('verify', { sample: 'support-case' })} installKind={installKind} onInstall={installApp} onFeedback={() => setFeedbackDialogOpen(true)} installOpen={installDialogOpen} onInstallClose={() => setInstallDialogOpen(false)} feedbackOpen={feedbackDialogOpen} onFeedbackClose={() => setFeedbackDialogOpen(false)} route={route.route} />;
  if (route.kind === 'signup' || route.kind === 'login') return <AuthPage
    key={privateResetVersion}
    mode={route.kind}
    returnTo={returnTo}
    outputNeedsAck={hasUnsavedWork}
    unsavedControl={unsavedControl}
    onReturnToWorkspace={() => setHashRoute(routeHash('sandbox', { sample: currentSample, record: selectedRecord }))}
    guestCanImport={activeSession?.kind === 'guest' && !!currentSample}
    currentSampleName={demoLabel}
    expectedEpoch={renderedAuthEpoch}
    isCurrent={() => authEpochRef.current === renderedAuthEpoch}
    onLogin={authenticateLocalProfile}
    onSignup={createLocalProfile}
    onAuthAttempt={(email, mode) => { authAttemptRef.current = { email: String(email || '').trim().toLowerCase(), mode }; }}
    onComplete={finishAuthentication}
    onDemo={beginDemo}
    installKind={installKind}
    onInstall={installApp}
    onFeedback={() => setFeedbackDialogOpen(true)}
    installOpen={installDialogOpen}
    onInstallClose={() => setInstallDialogOpen(false)}
    feedbackOpen={feedbackDialogOpen}
    onFeedbackClose={() => setFeedbackDialogOpen(false)}
    route={route.route}
  />;

  // One copy of the signing-key controls, shown on Samples and on Trust (never both at once, so the ids stay unique).
  const signingKeyControls = (<section className="signing-key-controls" aria-labelledby="signing-key-title"><h3 id="signing-key-title">Ed25519 signing key</h3><p>Use a generated or imported key instead of the ephemeral default. The private key stays in tab memory and is never saved. Key possession does not verify operator identity.</p><div className="actions-row"><button type="button" className="button secondary" onClick={generateSigningKey}>Generate Ed25519 key</button><label className="button secondary key-import-button" htmlFor="private-key-file">Import private PEM<input id="private-key-file" type="file" accept=".pem,application/x-pem-file,text/plain" onChange={(event) => { const file = event.target.files?.[0] || null; event.target.value = ''; importSigningKey(file); }} /></label>{signingKey && <><button type="button" className="button secondary" onClick={downloadPrivateKeyBackup}>Download private-key backup</button>{signingKey.publicKeyHex && <button type="button" className="button secondary" onClick={downloadSigningPublicKey}>Download public key</button>}<button type="button" className="text-action" onClick={clearSigningKey}>Clear key</button></>}</div>{signingKey && <p role="status">{signingKey.origin}{signingKey.publicKeyHex ? ` · public key ${signingKey.publicKeyHex}` : ' · import the matching public key separately'}</p>}<p className="field-hint">A plaintext backup is created only after you choose Download. Store it securely outside this browser profile.</p></section>);

  const sealCommon = <>
    <label className="field-label" htmlFor="job-ref">Job reference <span>(optional)</span></label>
    <input id="job-ref" type="text" maxLength={120} autoComplete="off" value={jobRef} aria-describedby="job-ref-hint" onChange={(e) => setJobRef(e.target.value)} />
    <p id="job-ref-hint" className="field-hint">A label on this device only. It isn't signed or sent.</p>
    <SigningLine signingKey={signingKey} trustHref={workspaceHref('trust')} onTrust={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate('trust'); }} registryLine={__REGISTRY_URL__ ? <RegistryBoundary><RegistrySigningLine /></RegistryBoundary> : null} />
  </>;

  const profileControls = (<ProfileMenu
          key={`${privateResetVersion}:${activeSession?.userId || ''}`}
          isCurrent={() => authEpochRef.current === renderedAuthEpoch}
          session={activeSession}
          profile={localProfile}
          currentSample={currentSample}
          savedContext={savedContext}
          savedContextError={savedContextError}
          hasUnacknowledgedOutput={hasUnsavedWork}
          unsavedControl={unsavedControl}
          message={profileMenuMessage}
          onSave={saveCurrentView}
          onRestore={restoreSavedView}
          onDeleteSaved={deleteSavedView}
          onRemoveProfile={removeActiveProfile}
          onLogout={logout}
          onNavigateAuth={(kind) => setHashRoute(`#/${kind}`)}
          syncStatus={syncProvider.status}
        />);

  // AC-66: the session strip and source actions belong to Verify and the More tools pages only.
  const hideWorkbenchStrip = canonicalPage ? canonicalPage !== 'workbench' || screen === 'protect' : !WORKBENCH_SCREENS.has(screen);
  const navLink = ([key, label, Icon]) => <a key={key} href={workspaceHref(key, { sample: currentSample })} aria-current={(productMode ? canonicalPage : screen) === key ? 'page' : undefined} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate(key, { record: undefined }); }}><Icon size={16} strokeWidth={1.8} aria-hidden="true" />{productMode && key === 'sandbox' ? 'Upload and seal' : label}</a>;
  return <div className={`app-shell${canonicalPage ? ` canonical-page canonical-${canonicalPage}` : ''}`}>
    <a className="skip-link" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
    <aside className="workbench-rail" aria-label="HashWing">
      <a className="brand" href={productMode ? '/overview' : '#/'} onClick={(e) => { e.preventDefault(); if(productMode)navigate('overview');else setHashRoute('#/'); }}><span className="brand-mark" aria-hidden="true">H</span><span>HashWing</span></a>
      <button type="button" className="rail-menu" aria-expanded={menuOpen} aria-controls="primary-nav" onClick={() => setMenuOpen((open) => !open)}><Menu size={16} aria-hidden="true" />Menu</button>
      <nav id="primary-nav" className={`nav${menuOpen ? ' open' : ''}`} aria-label="Primary navigation">
        {(productMode ? CANONICAL_NAV : PRIMARY_NAV).map(navLink)}
        {!productMode && <details ref={moreRef} className="nav-more" onKeyDown={closeDisclosure}><summary>Flight-log tools</summary>{MORE_NAV.map(navLink)}</details>}
      </nav>
      <div className="rail-foot"><span className="local-dot" aria-hidden="true" />Local files</div>
    </aside>
    <div className="workspace">
    <header className="topbar commandbar">
      <h1 id={`page-${screen}`} tabIndex="-1">{pageTitle}</h1>
      <div className="command-actions">
        {__REGISTRY_URL__ && !canonicalPage && <RegistryBoundary><RegistryBarLink href={workspaceHref('trust')} onOpen={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate('trust'); }} /></RegistryBoundary>}
        {!canonicalPage && screen !== 'settings' && activeSession?.kind === 'account' && profileControls}
      </div>
    </header>
    {!productMode && (screen === 'protect' || screen === 'verify') && <p className="offline-state" role="status"><a href="#/app/guide">{offlineReady ? 'Ready offline' : 'Not ready offline yet'}</a></p>}
    <section hidden={hideWorkbenchStrip || (screen === 'verify' && !checkFile && !result && !hasImportedOutput)} className="session-strip" aria-label="Current session">
      {screen === 'verify' ? checkFile && <span id="session-file-name" className="session-name" title={proofInput?.bundleName || checkFile.name}>Selected: {proofInput?.bundleName || checkFile.name}</span> // Verify has its own file field: no source prompt here
        : <span id="session-file-name" className="session-name" title={selectedFileName || 'Choose a source or sealed log'}>{selectedFileName ? `Selected: ${selectedFileName}` : 'Choose a source or sealed log'}</span>}
      {result && <span className="session-result-name">Checked: {result.label}</span>}
      {result && <button type="button" className="hash-copy" title={`Copy full chain head ${result.native.head}`} onClick={async () => { try { await navigator.clipboard.writeText(result.native.head); setOperationStatus('Chain head copied.'); } catch { setError('Clipboard access is unavailable. Select the full hash in the report.'); } }}><span>Copy hash</span><code>{`${result.native.head.slice(0, 10)}…${result.native.head.slice(-8)}`}</code></button>}
      {hasImportedOutput && <button type="button" className="clear-session" onClick={clearImportedSession}>Clear imported session</button>}
    </section>
    <main id="main" className="page-wrap" tabIndex="-1">
      {rescueNotice}
    <details hidden={hideWorkbenchStrip || !(screen === 'sandbox' || (screen === 'verify' && result && !protectView))} className="source-actions" open={screen === 'sandbox'} onKeyDown={closeDisclosure}><summary>Source and report actions</summary><div className="source-action-items">
        <label className="command-file-wrap" htmlFor="workbench-file"><span className="visually-hidden">Choose source or sealed log</span><input id="workbench-file" ref={workbenchFileRef} className="command-file-input" type="file" accept=".fseal,.ulg,.tsv,.txt,.tlog,.csv,.json,application/octet-stream,text/plain,application/json,text/csv" disabled={!!busy} aria-label="Choose source or sealed log" aria-describedby="session-file-name" onChange={(e) => chooseWorkbenchFile(e.target.files?.[0] || null)} /></label>
        <button className="button secondary command-seal" type="button" onClick={() => { if (sealFileInput) runSeal(); else { sealPickerRef.current = true; workbenchFileRef.current?.click(); } }} disabled={!!busy}><FileCheck2 size={16} aria-hidden="true" />Seal new log</button>
        {result && <button className="button primary command-export" type="button" onClick={downloadPdf} disabled={!!busy}>Export PDF</button>}

    </div></details>


      {error && <div role="alert" className="alert error-alert"><strong>Could not finish</strong><p>{error}</p><button type="button" className="button secondary" onClick={() => setError('')}>Dismiss</button></div>}
      {busy && !protectStep && <div className="busy-card" role="status" aria-live="polite"><span className="spinner" aria-hidden="true" />{busy}<button className="button secondary" type="button" onClick={cancel}>Cancel</button></div>}
      {operationStatus && !busy && <p className={`operation-status${/before treating|unavailable/i.test(operationStatus) ? ' warning' : ''}`} role="status">{operationStatus}</p>}


      {screen === 'overview' && <section className="overview-content" aria-label="Flight evidence overview">
        <section className="panel"><div className="panel-body"><h2>Flight-log integrity</h2><p>Seal telemetry, check its hash chain, and inspect signed receipts.</p><div className="actions-row"><button className="button primary" disabled={!!busy} onClick={()=>{navigate('sandbox');loadDemo(false);}}>Verify included flight log</button><a className="button secondary" href="/workbench" onClick={event=>{event.preventDefault();navigate('workbench');}}>Open workbench</a></div></div></section>
        <dl className="overview-facts"><div><dt>Current result</dt><dd>{result ? resultTitle[0] : 'No log checked in this tab'}</dd></div><div><dt>Records checked</dt><dd>{result ? fmtBig(result.native.records) : 'Unavailable'}</dd></div><div><dt>Offline verifier</dt><dd>{offlineReady ? 'Ready' : offlineStatus || 'Checking…'}</dd></div></dl>
        <server-workspace view="overview" />
      </section>}
      {canonicalPage === 'workbench' && <nav className="workbench-tabs" aria-label="Log workflow"><a href={workspaceHref('sandbox',{sample:currentSample,record:selectedRecord})} aria-current={screen==='sandbox'?'page':undefined} onClick={event=>{event.preventDefault();navigate('sandbox');}}>Seal and inspect</a><a href={workspaceHref('verify',{sample:currentSample,record:selectedRecord})} aria-current={screen==='verify'?'page':undefined} onClick={event=>{event.preventDefault();navigate('verify');}}>Verify receipts</a><a href={routeHash('records')}>Records</a><a href={routeHash('receipts')}>Receipts</a><a href={routeHash('video')}>Video alignment</a></nav>}
      {screen === 'reports' && <section aria-label="Evidence and saved reports"><server-workspace view="reports" />
        <section className="panel"><div className="panel-body"><h2>Current evidence</h2>{result ? <><button className="button primary" onClick={downloadPdf}>Download PDF</button><ResultPanel result={result} resultTitle={resultTitle} reportText={reportText} onDownloadText={()=>download('verification-report.txt',reportText)} onDownloadMarkdown={()=>download('verification-report.md',reportMarkdown)} onDownloadJson={()=>download('verification-report.json',reportJson,'application/json')} onNavigate={navigate} onShare={()=>setShareDialogOpen(true)} trust={shownTrust} /></> : <p>No checked evidence in this tab. Open Workbench to verify a log, or select a saved run above.</p>}</div></section>
        <details className="report-details"><summary>Benchmarks and recovery evidence</summary><BenchmarkPage /></details>
      </section>}
      {screen === 'settings' && <section aria-label="Workspace settings"><server-workspace view="settings" /><details className="report-details"><summary>Browser profiles and encrypted backups</summary>{profileControls}</details><details className="report-details trusted-companies-details"><summary>Trusted companies <ChevronDown size={17} aria-hidden="true" /></summary><TrustedCompanies /></details><SystemPage /></section>}
      {canonicalPage === 'workbench' && <server-workspace view="workbench" />}
      {screen === 'system' && productMode && <SystemPage />}
      {screen === 'benchmarks' && <BenchmarkPage />}
      {screen === 'not-found' && <section className="screen"><section className="panel empty-state" aria-labelledby="not-found-title"><h2 id="not-found-title">Page not found</h2><p>The address does not match a HashWing page.</p><button className="button primary" type="button" onClick={() => setHashRoute('#/')}>Go to Home</button></section></section>}

      {/* Always mounted (hidden elsewhere), so the chosen files, a running seal and an unsaved result survive a visit to Trust. */}
      <section className="screen protect-screen" aria-label="Seal and send" hidden={screen !== 'protect'}>
        <section className="panel seal-panel" aria-labelledby={resumedJob ? 'resumed-handoff-title' : protectDone ? (protectMode === 'manifest' ? 'manifest-handoff-title' : 'handoff-title') : 'seal-what-title'}><div className="panel-body seal-body">
          {/* One live region that stays mounted: each step (25% at a time), then "Sealed 1 file" as focus moves to the handoff. */}
          <p className="visually-hidden" role="status">{protectMode !== 'embedded' ? '' : protectStep > 0 ? `Step ${protectStep} of 4: ${PROTECT_STEPS[protectStep - 1]}` : protectSealed ? 'Sealed 1 file' : ''}</p>
          {!protectDone && <h2 id="seal-what-title" tabIndex="-1">Files to seal</h2>}
          {resumedJob?.name.endsWith('.hashwing.zip') ? <div className="handover handoff">
            <h2 id="resumed-handoff-title" tabIndex={-1}>Proof bundle</h2>
            <p><code className="wrap">{resumedJob.name}</code> · {resumedJob.items} original files</p>
            <p>Open the ZIP you downloaded and its originals in Verify.</p>
            <div className="actions-row">
              <a className="button primary" href={workspaceHref('verify')}>Open Verify</a>
              <button className="button secondary" type="button" onClick={() => { setResumedJob(null); sealStartFocusRef.current = true; }}>Seal more files</button>
            </div>
          </div> : resumedJob && <Handoff headingId="resumed-handoff-title"
            summary={`Sealed · ${resumedJob.items} file${resumedJob.items === 1 ? '' : 's'}${resumedJob.mode === 'large' ? ` · ${exactBytes(resumedJob.bytes)}` : ''}${resumedJob.jobRef ? ` · ${resumedJob.jobRef}` : ''}`}
            kind={resumedJob.mode === 'large' ? 'list' : 'file'} fileName={resumedJob.name} receiptName={`${resumedJob.name.replace(/(\.manifest)?\.fseal$/, '')}.receipt.txt`} unsaved={false} downloaded receiptSaved
            notHeld={`HashWing didn't keep a copy of ${resumedJob.name}. Use the copy you downloaded when you sealed it.`}
            onDownloadReceipt={() => download(`${resumedJob.name.replace(/(\.manifest)?\.fseal$/, '')}.receipt.txt`, resumedJob.receipt)} onReceiptSaved={() => {}}
            handoverId="resumed-handover-text" handover={resumedJob.receipt} onCopy={copyResumed} copyStatus={copyStatus}
            onSealMore={() => { setResumedJob(null); setCopyStatus(''); sealStartFocusRef.current = true; }} />}
          {protectMode === 'embedded' && !protectSealed && !resumedJob && <>
            <label className="field-label" htmlFor="protect-file">File <span>(up to {RAW_MAX_BYTES / 1024 / 1024} MiB)</span></label>
            <input id="protect-file" type="file" aria-invalid={protectError ? 'true' : undefined} aria-describedby={protectError ? 'protect-file-error' : undefined} onChange={(e) => { const chosen = e.target.files?.[0] || null; invalidateCheck(); setProtectFile(chosen); setProtectLanding(''); setProtectSealed(null); setProtectResult(null); setRestored(null); setCopyStatus(''); setError(''); setProtectError(chosen && chosen.size > RAW_MAX_BYTES ? TOO_LARGE_FOR_SMALL : ''); }} />
            {protectError && <p id="protect-file-error" className="field-hint receipt-error" role={protectError === TOO_LARGE_FOR_SMALL ? 'alert' : undefined}>{protectError}</p>}
            {protectError === TOO_LARGE_FOR_SMALL && protectFile && <div className="actions-row"><button type="button" className="button secondary" onClick={() => { setCarryToLarge({ file: protectFile }); setProtectFile(null); setProtectError(''); setProtectMode('manifest'); }}>Use Large files</button></div>}
            {protectFile && <><ul className="manifest-file-list seal-file-list" aria-label="Selected files"><li><div className="manifest-file-row"><span className="manifest-file-name">{protectFile.name}</span><span className="mono-values">{exactBytes(protectFile.size)}</span></div></li></ul><FileTotals rows={[protectFile]} /></>}
            {sealCommon}
            <details className="report-details protect-options"><summary>More options <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body">
              <label className="field-label" htmlFor="protect-landing">Reported landing time <span>(optional, this computer's time zone)</span></label>
              <input id="protect-landing" type="datetime-local" step="1" value={protectLanding} disabled={!!busy} aria-describedby="protect-landing-hint" onChange={(e) => setProtectLanding(e.target.value)} />
              <p id="protect-landing-hint" className="field-hint">Added to the receipt message as an unsigned line. HashWing doesn't check it.</p>
            </div></details>
            {modeChoice}
            <button id="protect-seal" className="button primary" type="button" disabled={!protectFile || !!busy || protectError === TOO_LARGE_FOR_SMALL} onClick={runProtectSeal}>Seal this file</button>
            {protectStep > 0 && <div className="seal-progress"><label htmlFor="protect-progress">Step {protectStep} of 4 · {PROTECT_STEPS[protectStep - 1]}</label><progress id="protect-progress" max="4" value={protectStep} aria-valuetext={`Step ${protectStep} of 4: ${PROTECT_STEPS[protectStep - 1]}`} /><button className="button secondary" type="button" onClick={cancelProtectSeal}>Cancel</button></div>}
          </>}
          {protectMode === 'embedded' && protectSealed && !resumedJob && <Handoff headingRef={handoffRef} headingId="handoff-title" ask={!!pendingResume && protectMode === 'embedded'} onKeep={() => setPendingResume(null)}
            summary={`Sealed · 1 file${protectSealed.jobRef ? ` · ${protectSealed.jobRef}` : ''}`}
            kind="file" fileName={protectSealed.log.name} receiptName={`${protectSealed.name}.receipt.txt`} unsaved={protectUnsaved} downloaded={!!protectSealed.saved?.file} receiptSaved={!!protectSealed.saved?.receipt} requested={protectSealed.requested}
            onDownload={() => { download(protectSealed.log.name, protectSealed.log, 'application/octet-stream'); markProtectSaved(protectSealed.log, 'file', 'requested'); }} onSaved={() => markProtectSaved(protectSealed.log, 'file')}
            onDownloadReceipt={() => { download(`${protectSealed.name}.receipt.txt`, protectSealed.handover); markProtectSaved(protectSealed.log, 'receipt', 'requested'); }} onReceiptSaved={() => markProtectSaved(protectSealed.log, 'receipt')}
            handoverId="handover-text" handover={protectSealed.handover} onCopy={copyHandover} copyStatus={copyStatus}
            actions={<><a className="button secondary" href={`mailto:?subject=${encodeURIComponent(`HashWing receipt for ${protectSealed.name}`)}&body=${encodeURIComponent(protectSealed.handover)}`}><Mail aria-hidden="true" size={16} />Email it</a></>}
            details={<>{protectSealed.savedKey && <SenderFingerprint fingerprint={protectSealed.fingerprint} />}<details className="report-details handoff-about"><summary>What is this? <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body prose"><p>{protectSealed.savedKey ? 'Signed with the key loaded under Trust. Anyone holding that private key can sign other files, so keep its backup private.' : 'The signing key was made for this file only and was discarded, never stored or exported, so no further receipt can be made with it.'} Anyone can seal a different file with another key; that is why the receipt you send now is what counts later. Sealing shows the file has not changed since now; it cannot show what happened before you sealed it.</p></div></details></>}
            shareNote={__REGISTRY_URL__ ? <RegistryShareNote /> : null}
            onSealMore={sealMoreProtect} />}
          <ManifestSeal beforeSeal={!protectDone && protectMode === 'manifest' && modeChoice} hidden={protectMode !== 'manifest' || !!resumedJob} output={manifestOutput} jobScope={localScope} newJobId={newJobId} onJob={(row, scope) => { setResumedJob(null); setPendingResume(null); addJob(row, scope); }} ask={!!pendingResume && protectMode === 'manifest'} onKeep={() => setPendingResume(null)} onRunning={setManifestRunning} setOutput={setManifestOutput} carry={carryToLarge} common={sealCommon} jobRef={jobRef} signingKey={signingKey} pilotLine={pilotLine} onActiveChange={setManifestSealActive} onUnsaved={setManifestUnsaved} onSealed={__REGISTRY_URL__ ? registrySealed : undefined} onDone={setManifestSealed} onSealMore={() => { setJobRef(''); afterSealMore(); }} shareNote={__REGISTRY_URL__ ? <RegistryShareNote /> : null} />
          {!protectDone && <>
            {/* Receipts sent before this layout say "open #/app/protect and paste": point them at Verify. */}
            <p className="seal-verify-link"><a href={workspaceHref('verify')} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate('verify'); }}>Checking a receipt someone sent you? Go to Verify</a></p>
          </>}
        </div></section>
      </section>
      {screen === 'mavlink' && <div className="screen"><CaptureInspection onPackage={(files) => { setCarryToLarge({ files }); setProtectMode('manifest'); navigate('protect'); }} packageBlocked={sealRunning || !!manifestOutput || !!protectSealed || !!protectFile || !!resumedJob} /></div>}
      {__REGISTRY_URL__ && <section className="screen" aria-label="Registry status" hidden={screen !== 'protect'}><RegistryBoundary><SealedOnDevice onSignIn={() => navigate('trust')} /></RegistryBoundary></section>}
      {/* AC-60, revised: the jobs list sits at the bottom of Seal and appears once something has been sealed on this device. */}
      {screen === 'protect' && document.querySelector('meta[name="server-persistence"][content="enabled"]') && <div className="screen"><ReviewQueue key={localScope} /></div>}
      {screen === 'protect' && (jobs.rows.length > 0 || jobs.error || jobsNotice || jobs.storage === 'memory') && <div className="screen"><JobsPage rows={jobs.rows} loaded={jobsState.scope === localScope && (jobsRegistry?.ready ?? true)} resumeBlocked={sealRunning} storage={jobs.storage} error={jobs.error || jobsNotice} q={route.params.get('q') || ''} page={Number(route.params.get('page')) || 1}
        {...(jobsRegistry && { title: 'Job list', statusOf: jobsRegistry.statusOf, filters: jobsRegistry.filters, detailLabel: jobsRegistry.detailLabel, detailActions: jobsRegistry.detailActions, status: route.params.get('status') || '' })}
        onUrl={setJobsUrl} onResume={resumeJob} onRemove={removeJob} onDownload={(name, text) => download(name, text, 'application/json')} /></div>}

      {screen === 'sandbox' && <section className="screen" aria-label="Samples and sealing">
        <section className="sandbox-tools" aria-label="Samples">
          <div className="sample-toolbar"><div className="sample-choice"><button className="button primary" type="button" onClick={() => loadDemo(false)}>Load 800-record demo</button><small>800 records · 107 KiB</small></div><div className="sample-choice"><button className="button secondary" type="button" onClick={() => loadDemo(true)}>Load PX4 sample</button><small>2,422 records · 748 KiB</small></div><div className="sample-choice"><button className="button secondary" type="button" onClick={() => loadDemo('full')}>Load full PX4 sample</button><small>64,542 records · 28.9 MiB</small></div><div className="sample-choice"><button className="button secondary" type="button" onClick={loadTelemetrySample}>Load telemetry sample</button><small>256 decoded points</small></div><span className="sample-current"><strong>{demoLabel || 'No sample loaded'}</strong>{result && <span>{fmtBig(result.native.records)} records · {fmtBytes(result.file.size)}</span>}</span></div>
        </section>
        <section className="panel verify-demo" aria-labelledby="verify-demo-title"><div className="panel-head"><FlaskConical aria-hidden="true" size={18} /><h2 id="verify-demo-title">Try a sample integrity check</h2></div><div className="panel-body">
          <p>Check whether a sealed flight log has changed and review its signed receipts.</p>
          <p className="field-hint">Included synthetic sample: 800 records, 8 receipts. The bundled demo signer identifies this fixture only.</p>
          <label className="field-label" htmlFor="verify-scenario">Sample scenario</label>
          <select id="verify-scenario" value={demoScenario} disabled={!!busy} onChange={(event) => setDemoScenario(event.target.value)}><option value="intact">Original sample · valid</option><option value="byte-flip">Payload byte flip · detected failure</option></select>
          <div className="actions-row"><button className="button secondary" type="button" disabled={!!busy} onClick={() => loadDemo(demoScenario)}>Run Interactive Demo</button><button className="button secondary" type="button" disabled={!!busy || currentSample !== 'intact' || result?.native.status !== 'intact' || result?.file.name !== 'intact.fseal' || Number(result?.native.records) < 1} onClick={() => loadDemo('byte-flip')}>Simulate Tampering</button><button className="button secondary" type="button" disabled={!!busy || !['intact', 'byte-flip'].includes(currentSample)} onClick={() => loadDemo(false)}>Restore Original</button></div>
          {quickStartDismissed ? <button className="text-action" type="button" onClick={() => setQuickStartDismissed(false)}>Show demo guidance</button> : <div className="demo-guidance"><p>Pick a sample, inspect or change the copy, then verify the outcome.</p><button className="text-action" type="button" onClick={() => setQuickStartDismissed(true)}>Dismiss guidance</button></div>}
          {currentSample === 'byte-flip' && result?.native.status === 'bad-link' && <p className="sample-note">The copy changed at record 0 (the first record). Its stored hash no longer matches the payload. The original sample, receipts and public key were retained unchanged. Restore Original runs a new verification.</p>}
          <details className="report-details"><summary>Technical Diagnostics <ChevronDown size={17} aria-hidden="true" /></summary><div className="prose"><p>The copy flips the first payload byte of zero-based record 0 and recomputes CRC-32, while retaining the stored hash link and original Ed25519 receipts. The C++/OpenSSL WebAssembly verifier detects the hash mismatch. No receipt is re-signed.</p><p>A passing result establishes file integrity against the supplied fixture key, not sensor truth, operator identity or independent custody.</p></div></details>
        </div></section>
        {demoLabel.includes('PX4') && <p className="sample-note">PX4 samples contain selected decoded records, not every byte of the original ULog. The bundled key authenticates this fixture only.{demoLabel.includes('full') && <> <a href="/flightseal/samples/px4-full-provenance.json">Source and sealing provenance</a>.</>}</p>}
        {result?.source && demoLabel.includes('Synthetic telemetry') && <p className="sample-note">Synthetic telemetry sample; not flight evidence.</p>}
        <QuickStart completed={[!!result, !!result, false]} dismissed={quickStartDismissed} exportReady={!!result} onDismiss={() => { setQuickStartDismissed(true); try { localStorage.setItem(quickStartStorageKey, 'dismissed'); } catch { setOperationStatus('Quick start hidden for this tab only; browser storage is unavailable.'); } }} onRestart={() => { setQuickStartDismissed(false); try { localStorage.removeItem(quickStartStorageKey); } catch {} }} onOpenSample={() => loadDemo(false)} onInspect={() => navigate('records')} onExport={downloadEvidenceBundle} />
        {result && <ResultPanel result={result} resultTitle={resultTitle} reportText={reportText} onDownloadText={() => download('hashwing-verification-report.txt', reportText)} onDownloadMarkdown={() => download('hashwing-evidence-report.md', reportMarkdown, 'text/markdown;charset=utf-8')} onDownloadJson={() => download('hashwing-verification-report.json', reportJson, 'application/json')} onNavigate={navigate} onShare={() => setShareDialogOpen(true)} trust={shownTrust} />}
        {result?.source && <FlightTelemetry source={result.source} points={telemetry} verificationProblem={result.indexed.problem} selectedPointIndex={selectedTelemetryIndex} onMovePoint={(pointIndex) => { const point = telemetry[pointIndex]; if (!point) return; telemetrySelectionRef.current++; setSelectedTelemetryIndex(pointIndex); setSelectedRecord(Number(point.record)); setPage(Math.floor(Number(point.record) / PAGE_SIZE)); }} onSelectPoint={(pointIndex) => { const point = telemetry[pointIndex]; if (!point) return; telemetrySelectionRef.current++; setSelectedTelemetryIndex(pointIndex); setSelectedRecord(Number(point.record)); setPage(Math.floor(Number(point.record) / PAGE_SIZE)); navigate('records'); }} />}
        <div className="section-grid">
          <section className="panel"><div className="panel-head"><FlaskConical aria-hidden="true" size={18} /><h2>Mutations</h2></div><div className="panel-body"><div className="mutation-list"><button className="mutation" type="button" disabled={!result || !!busy} onClick={(event) => doMutation('flip', event.currentTarget)}><span>Flip one payload byte</span></button><button className="mutation" type="button" disabled={!result || !!busy} onClick={(event) => doMutation('delete', event.currentTarget)}><span>Remove one middle record</span></button><button className="mutation" type="button" disabled={!result || !!busy} onClick={(event) => doMutation('truncate', event.currentTarget)}><span>Trim seven tail bytes</span></button></div></div></section>
          <section className="panel"><div className="panel-head"><FileCheck2 aria-hidden="true" size={18} /><h2>Seal</h2></div><div className="panel-body"><p>Create a sealed file from a timestamped source.</p><p className="field-hint">TSV, CSV, JSON or MAVLink <code>.tlog</code>. Converted values are canonicalized; MAVLink frame CRC is not checked.</p><details className="report-details import-details"><summary>Import details <ChevronDown size={17} aria-hidden="true" /></summary><div className="prose"><p>TSV/TXT uses <code>timestamp_us&lt;TAB&gt;payload</code>. CSV opens a bounded preview and requires explicit column and unit mapping before conversion. JSON accepts an array of objects with an unsigned <code>timestamp_us</code>. MAVLink .tlog records use their 8-byte big-endian timestamps; frame checksum/CRC_EXTRA validation is not performed.</p><p>CSV timestamp units must be microseconds. Coordinates require both latitude and longitude in degrees; altitude is mapped in meters and speed in meters per second. All original CSV columns remain in each payload and the mapping is saved in provenance. Unsupported/conflicting unit labels are rejected. JSON fields use the documented names and units; unknown names are not guessed. Missing/null coordinates stay unavailable. TSV/TXT sources are limited to {fmtBytes(SEAL_MAX_BYTES)}; CSV, JSON and .tlog conversion to 16 MiB. To seal any other file byte for byte, use Seal &amp; send.</p></div></details><button className="button secondary" type="button" onClick={() => { sealPickerRef.current = true; workbenchFileRef.current?.click(); }}>Choose telemetry source</button>{csvDraft && <CsvMappingEditor draft={csvDraft} setDraft={setCsvDraft} onConvert={convertCsvDraft} onCancel={() => { setCsvDraft(null); if (workbenchFileRef.current) workbenchFileRef.current.value = ''; setOperationStatus('CSV mapping canceled. No source was converted or sealed.'); }} busy={!!busy} />}{sealSourceMetadata && <TelemetrySourcePreview source={sealSourceMetadata} original={sealSourceOriginal} />}{signingKeyControls}<label className="field-label" htmlFor="receipt-interval">Receipt interval (records)</label><input id="receipt-interval" type="number" min="1" max="1000000" value={sealInterval} onChange={(e) => { invalidateCheck(); setSealInterval(e.target.value); }} /><button className="button primary" type="button" disabled={!sealFileInput || !!busy} onClick={runSeal}>Seal and verify</button>{sealOutput && <div className="seal-outputs"><p>Generated from <strong>{sealOutput.filename}</strong>.</p><button className="button secondary" onClick={() => download('sealed.fseal', sealOutput.log, 'application/octet-stream')}>Download sealed file</button><button className="button secondary" onClick={() => download('sealed.receipts', sealOutput.receipts)}>Download receipts</button><button className="button secondary" onClick={() => download('sealed-public-key.txt', sealOutput.publicKey + '\n')}>Download public key</button><p>Keep receipts and public key with a separate witness. The private key is not included in these outputs.</p><label className="output-ack"><input type="checkbox" checked={sealOutputAcknowledged} onChange={(e) => setSealOutputAcknowledged(e.target.checked)} /> I saved these files or no longer need them</label></div>}</div></section>
        </div>
      </section>}

      {screen === 'verify' && linkChoice && <VerifyChooser mode={shownVerifyMode} onChange={chooseVerifyMode} />}
      {__REGISTRY_URL__ && screen === 'verify' && shownVerifyMode === 'link' && <LinkStep initial={route.params.get('share') ? location.href : ''} opened={!!shareToken} onOpen={setLinkToken} onCheckFiles={() => { chooseVerifyMode('files'); setOperationStatus('Link record kept for comparison'); requestAnimationFrame(() => document.getElementById('check-file')?.focus()); }}><RegistryBoundary><ShareRecordPanel view={shareView} /></RegistryBoundary></LinkStep>}
      {__REGISTRY_URL__ && screen === 'verify' && shownVerifyMode === 'files' && shareToken && <RegistryBoundary><ShareRecordPanel view={shareView} /></RegistryBoundary>}
      {!linkChoice && screen === 'verify' && route.params.has('share') && <p className="inline-notice">This copy of HashWing can't open HashWing share links. Check the files instead.</p>}
      {/* Always mounted (hidden elsewhere), so a running check of large files survives a visit to another page. */}
      <div className="screen verify-files" hidden={screen !== 'verify' || shownVerifyMode !== 'files'}>
        <section className="panel verify-check" aria-labelledby="check-title"><div className="panel-head"><ShieldCheck aria-hidden="true" size={18} /><h2 id="check-title">Check files</h2></div><div className="panel-body">
          {!caseSampleActive && checkInputs}
          {caseSampleError && <p className="inline-notice" role="alert">{caseSampleError} <button type="button" className="button secondary" onClick={() => setCaseSampleTry((n) => n + 1)}>Try again</button></p>}
          {checkIsList ? <ManifestCheck preset={caseSampleActive ? caseSample.originals : null} collapsed={caseSampleActive} head={caseSampleActive ? checkInputs : null} bundleReport={proofInput && proofInput.log === checkFile ? proofInput.report : null} sealed={checkFile} text={checkText} fromLink={!!shareToken} recordCheck={recordCheck} anchor={listKey.anchor} keyConflict={listKey.keyConflict} company={checkCompany} companyFingerprint={companyFingerprint()} options={checkOptions} fieldError={checkError} onFieldError={(field, message) => field ? failCheck(field, message) : setCheckError(null)} trustHref={workspaceHref('trust')} onTrust={toTrust} onActiveChange={setManifestCheckActive} /> : <>
            {checkOptions}
            <button className="button primary" type="button" disabled={!checkFile || !checkText.trim() || !!busy} aria-describedby={checkWhy ? 'check-why' : undefined} onClick={runProtectCheck}>Check files</button>
            {checkWhy && <p id="check-why" className="field-hint">{checkWhy}</p>}
            {__REGISTRY_URL__ && protectView && !smallVerdict && recordCheck?.pending && <p className="field-hint" role="status">Checking the share link…</p>}
            {smallVerdict && <VerdictBlock result={smallVerdict} focusKey={result} trustHref={workspaceHref('trust')} onTrust={toTrust} downloads={smallDownloads} lines={smallLines}>
              <TimeFields fields={resultTimes} />
              {smallRows.length > 0 && <CompareTable rows={smallRows} label="File compared with the receipt" />}
              <p className="field-hint">This result compares the file with the receipt message you pasted. It means something only if you received that message directly from the pilot or operator when the files were sealed.</p>
            </VerdictBlock>}
          {restored && restored !== 'none' && result === protectResult && <div className="restored">
            <h3>{restored.matches ? 'Original file recovered' : BYTES_DIFFER.title}</h3>
            <dl className="detail-grid"><dt>Name</dt><dd className="wrap">{restored.name}</dd><dt>Size</dt><dd>{fmtBytes(restored.bytes)}</dd><dt>SHA-256</dt><dd><code>{restored.actualSha256}</code></dd></dl>
            {restored.matches ? offersOriginal(smallVerdict) && <button className="button secondary" type="button" onClick={() => download(restored.name, restored.data, 'application/octet-stream')}><Download aria-hidden="true" size={16} />Download original file</button> : smallVerdict && smallVerdict.key !== 'differ' && <p>{BYTES_DIFFER.text}</p>}
            <details className="report-details protect-options"><summary>More options <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body">
              <label className="field-label" htmlFor="compare-copy">Compare with a copy you have</label>
              <input id="compare-copy" type="file" onChange={(e) => compareCopy(e.target.files?.[0] || null)} />
              {copyCompare?.for === result && <div className="compare-result" role="status"><span className={`status-label ${copyCompare.matches ? 'ok' : 'warn'}`}>{copyCompare.matches ? 'Matches' : BYTES_DIFFER.title}</span> <span className="wrap">{copyCompare.name} · {fmtBytes(copyCompare.bytes)}</span><code className="wrap">{copyCompare.sha256}</code>{!copyCompare.matches && smallVerdict && smallVerdict.key !== 'differ' && <p>{BYTES_DIFFER.text}</p>}</div>}
            </div></details>
          </div>}
          {restored === 'none' && result === protectResult && <p className="field-hint">This log holds decoded flight records rather than a whole sealed file, so there is no original file to download.</p>}
          </>}
        </div></section>
      </div>
      {screen === 'verify' && shownVerifyMode === 'files' && <section className="screen verify-more" aria-label="Other checks">
        {!caseSampleWanted && !trialMode && <p className="verify-sample"><a className="standalone-link" href={routeHash('verify', { sample: 'support-case' })}>Try a sample</a></p>}
                <details ref={advancedRef} className="report-details verify-advanced" onKeyDown={closeDisclosure}><summary><span id="verify-title">More options: check a flight log with a receipts file</span> <ChevronDown size={17} aria-hidden="true" /></summary><div className="panel-body input-grid"><div><label className="field-label" htmlFor="log-input">HashWing / FlightSeal .fseal log <span>(up to {fmtBytes(MAX_UI_BYTES)})</span></label><input id="log-input" type="file" accept=".fseal,application/octet-stream" onChange={(e) => chooseLog(e.target.files?.[0] || null)} /></div><div><label className="field-label" htmlFor="receipt-input">Witness receipts <span>(optional)</span></label><input id="receipt-input" ref={receiptInputRef} type="file" accept=".receipts,text/plain" aria-invalid={receiptInputError ? 'true' : undefined} aria-describedby={receiptInputError ? 'receipt-input-error' : undefined} onChange={(e) => chooseReceipts(e.target.files?.[0] || null)} />{receiptLoading && <p className="field-hint" role="status">Reading receipts…</p>}{receiptInputError && <p id="receipt-input-error" className="field-hint receipt-error">{receiptInputError}</p>}{receiptSelected && <button className="button secondary remove-receipts" type="button" onClick={removeReceipts}>Remove receipts</button>}</div><div className="field-wide"><label className="field-label" htmlFor="trusted-key">Public key for receipt check <span>(64 lowercase hexadecimal digits)</span></label><input id="trusted-key" className="mono-input" value={keyText} onChange={(e) => { invalidateCheck(); setKeyText(e.target.value); }} autoComplete="off" spellCheck="false" /><TrustedKeyPinControls value={keyText} onUse={(value) => { invalidateCheck(); setKeyText(value); }} /></div><div className="field-wide actions-row"><button className="button secondary" type="button" disabled={!logFile || logFile.size > MAX_UI_BYTES || receiptLoading || !!receiptInputError || !!busy} onClick={verifyPicked}>Run check</button><button className="button secondary" type="button" disabled={!!busy} onClick={() => loadDemo(false)}>Load included 800-record demo</button></div></div></details>
        {result && !protectView && <nav className="workbench-tabs result-tabs" aria-label="Result views">{[['', 'Result'], ['records', 'Records'], ['receipts', 'Receipts']].map(([tab, label]) => <a key={label} href={workspaceHref('verify', { sample: currentSample, record: selectedRecord, tab })} aria-current={(resultTab || '') === tab ? 'page' : undefined} onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate('verify', { tab }); }}>{label}</a>)}</nav>}
        {result && !protectView && !resultTab && <ResultPanel result={result} resultTitle={resultTitle} reportText={reportText} onDownloadText={() => download('hashwing-verification-report.txt', reportText)} onDownloadMarkdown={() => download('hashwing-evidence-report.md', reportMarkdown, 'text/markdown;charset=utf-8')} onDownloadJson={() => download('hashwing-verification-report.json', reportJson, 'application/json')} onNavigate={navigate} onShare={() => setShareDialogOpen(true)} trust={shownTrust} />}
      </section>}

      {resultTab === 'records' && <section className="screen">{<div className="records-layout"><section className="panel records-panel"><div className="panel-head"><List aria-hidden="true" size={18} /><h2>Records <span className="subcount">{fmtBig(result.native.records)}</span></h2></div><ol className="record-list">{pageRows.map((row, localIndex) => { const index = Number(row.index ?? rowStart + localIndex); const broken = !!result.indexed.problem && index === Number(result.indexed.problem.record); return <li key={index} className={`${broken ? 'record-broken' : 'record-pass'} ${index === selectedRecord ? 'selected' : ''}`}><button type="button" aria-current={index === selectedRecord ? 'true' : undefined} onClick={() => setSelectedRecord(index)}><span className="record-index">{fmtBig(index)}</span><span className="record-status">{broken ? `${problemLabel(result.indexed.problem.token)} (${result.indexed.problem.token})` : 'Checked'}</span><span className="record-bytes">{row.len == null ? 'problem row' : fmtBytes(row.len)}</span></button></li>; })}</ol><div className="pagination"><button className="button secondary" disabled={page === 0} onClick={() => setPage(0)}>First</button><button className="button secondary" disabled={page === 0} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {page + 1} of {pageCount}</span><button className="button secondary" disabled={page >= pageCount - 1} onClick={() => setPage((v) => Math.min(pageCount - 1, v + 1))}>Next</button><button className="button secondary" disabled={page >= pageCount - 1} onClick={() => setPage(pageCount - 1)}>Last</button></div></section><section className="panel detail-panel" aria-labelledby="record-detail-title"><div className="panel-head"><FileCheck2 aria-hidden="true" size={18} /><h2 id="record-detail-title">Record {fmtBig(selectedRecord)}</h2></div><div className="panel-body">{recordError ? <div role="alert" className="alert error-alert"><p>{recordError}</p><button className="button secondary" onClick={() => loadRecord(selectedRecord)}>Retry</button></div> : !recordDetail ? <p className="muted" role="status">Loading record…</p> : <><div className="detail-actions"><button className="button secondary" type="button" onClick={() => navigate('video')}>Video</button></div><RecordDetail record={recordDetail} /></>}</div></section></div>}</section>}

      {resultTab === 'receipts' && <section className="screen">{<section className="panel"><div className="panel-head"><Stamp aria-hidden="true" size={18} /><h2 id="receipt-heading">Receipts</h2></div><p className="receipt-overview">{fmtBig(result.receiptCoverage?.covered ?? result.native.covered)} records covered by {keyTrust?.for === result && keyTrust.status === 'trusted' ? 'a trusted receipt' : 'a receipt signed by the key you entered'} · {fmtBig(result.receiptCoverage?.uncovered ?? result.native.uncovered)} uncovered</p>{result.needsTrustedKey && <p className="muted">Hash chain checked; receipt signatures remain unchecked until a trusted public key is entered.</p>}{activeReceiptChecks.length ? <div className="table-scroll" role="region" aria-labelledby="receipt-heading" tabIndex="0" onKeyDown={(event) => { if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && event.currentTarget.scrollWidth > event.currentTarget.clientWidth) { event.preventDefault(); event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? 48 : -48; } }}><table><thead><tr><th scope="col">Receipt</th><th scope="col">After records</th><th scope="col">Check</th><th scope="col">Head</th><th scope="col">Signing key</th></tr></thead><tbody>{activeReceiptChecks.map((receipt, i) => <tr key={`${receipt.count}-${i}`} id={`receipt-${i+1}`} tabIndex={route.params.get('receipt')===String(i+1)?-1:undefined} aria-current={route.params.get('receipt')===String(i+1)?'true':undefined}><td>{i + 1}</td><td className="numeric">{fmtBig(receipt.count)}</td><td><span className={`status-label ${receipt.check === 'ok' ? 'ok' : receipt.check === 'wrong-key' || receipt.check === 'bad-signature' ? 'bad' : 'warn'}`}>{receipt.description}</span></td><td><code>{receipt.head}</code></td><td><code>{receipt.key}</code></td></tr>)}</tbody></table></div> : <div className="panel-body"><p>{result.receipts ? 'No receipts authenticated.' : 'No receipts provided.'}</p></div>}</section>}</section>}

      {screen === 'video' && <section className="screen"><section className="panel"><div className="panel-head"><Video aria-hidden="true" size={18} /><h2>Local clip</h2></div><div className="panel-body video-grid"><label className="field-label" htmlFor="video-input">Video file</label><input id="video-input" type="file" accept="video/*" onChange={(e) => inspectVideo(e.target.files?.[0] || null)} /><video ref={videoRef} src={videoUrl || undefined} controls playsInline aria-label="Selected local video preview" onLoadedMetadata={(e) => { const media = e.currentTarget; const url = videoUrlRef.current; const metadata = { duration: media.duration, width: media.videoWidth, height: media.videoHeight }; if (!url || media.currentSrc !== url) return; setVideoInfo((v) => v && v.url === url ? { ...v, ...metadata, state: 'Browser metadata available. Codec identification is unknown.' } : v); }} onCanPlay={() => setVideoInfo((v) => v && ({ ...v, playable: true }))} onError={() => setVideoInfo((v) => v && ({ ...v, playable: false, state: 'The browser could not read metadata or play this stream. Codec identification is unknown.' }))} />{result && <div className="video-sync-controls"><p className="field-hint">Timestamps may be boot-relative. Alignment is a playback aid, not signed capture-time proof.</p><label className="field-label" htmlFor="video-record-range">Record</label><input id="video-record-range" type="range" min="0" max={Math.max(0, totalRows - 1)} value={Math.min(selectedRecord, Math.max(0, totalRows - 1))} disabled={totalRows < 2} onChange={(e) => { const next = Number(e.target.value); setSelectedRecord(next); setPage(Math.floor(next / PAGE_SIZE)); }} /><p><strong>Selected record {fmtBig(selectedRecord)}</strong>{selectedTelemetryPoint ? ` · telemetry from record ${fmtBig(selectedTelemetryPoint.record)} at ${fmtBig(selectedTelemetryPoint.timestampUs)} µs` : selectedTimestamp == null ? ' · timestamp unavailable' : ` · ${fmtBig(selectedTimestamp)} µs`}{selectedTelemetryPoint?.sourceOffset == null ? '' : ` · source byte ${selectedTelemetryPoint.sourceOffset}`}</p><p>Time base: {firstTimestamp == null ? 'unavailable' : `${fmtBig(firstTimestamp)} µs at first telemetry sample`}</p><label className="field-label" htmlFor="video-offset">Manual offset (seconds)</label><input id="video-offset" type="number" step="any" value={videoOffset} onChange={(e) => setVideoOffset(e.target.value)} /><button className="button primary" type="button" disabled={!videoInfo?.duration || selectedTimestamp == null || firstTimestamp == null} onClick={syncVideo}>Sync to record</button></div>}{videoInfo && <div className="video-meta" role="status"><strong>{videoInfo.name}</strong><span>{fmtBytes(videoInfo.size)}</span>{videoInfo.duration != null && <span>{Number.isFinite(videoInfo.duration) ? `${videoInfo.duration.toFixed(2)} seconds` : 'Duration unavailable'}</span>}{videoInfo.width && <span>{videoInfo.width} × {videoInfo.height} pixels</span>}<p>{videoInfo.state}</p>{videoInfo.syncMessage && <p>{videoInfo.syncMessage}</p>}<p>Video stays local. Codec is not inferred when unavailable.</p></div>}{!result && <p className="muted">Verify a log to align video.</p>}</div></section></section>}

      {screen === 'trust' && <section className="screen help-layout"><section className="panel trust-wide"><div className="panel-head"><Building2 aria-hidden="true" size={18} /><h2 id="trusted-companies-title">Trusted companies</h2></div><div className="panel-body"><TrustedCompanies /></div></section><section className="panel trust-wide"><div className="panel-head"><KeyRound aria-hidden="true" size={18} /><h2 id="your-signing-key-title">Your signing key</h2></div><div className="panel-body">{signingKeyControls}</div></section>{__REGISTRY_URL__ && <RegistryBoundary><RegistryPanel /></RegistryBoundary>}{__REGISTRY_URL__ && <RegistryBoundary><CompanyKeysPanel signingKey={signingKey} onMakeKey={generateSigningKey} onPilotAuthorization={(key, line) => setPilotAuth({ key, line })} /></RegistryBoundary>}{activeSession?.kind !== 'account' && <section className="panel trust-wide"><div className="panel-head"><UserRound aria-hidden="true" size={18} /><h2>Local profile</h2></div><div className="panel-body"><p>Keep a signing key and saved views in this browser, with an encrypted backup.</p><a className="button secondary" href="#/login">Open or create a local profile</a></div></section>}</section>}
      {screen === 'guide' && <section className="screen help-layout"><section className="panel trust-wide"><div className="panel-head"><h2 id="offline-title">Offline and installation</h2></div><div className="panel-body"><section className="offline-controls" aria-label="Offline and installation controls"><p className="offline-note" role="status">{offlineStatus || (offlineReady ? 'Offline verifier is ready on this device.' : 'Offline use needs a one-time online preparation.')}</p><div className="offline-control-actions"><button type="button" className="button secondary" onClick={prepareOffline}>Prepare offline</button>{waitingUpdate && <button type="button" className="button secondary" onClick={activateWaitingUpdate}>Apply safe update</button>}<button type="button" className="button secondary" onClick={installApp}>{installKind === 'ios' ? 'Add to Home Screen help' : installPrompt ? 'Install HashWing' : 'Install help'}</button></div></section></div></section><section className="panel"><div className="panel-head"><CircleHelp aria-hidden="true" size={18} /><h2>Trust and limits</h2></div><div className="panel-body prose"><h3>Formats</h3><p>HashWing verifies .fseal logs, FlightSeal receipt v1 files, and supported PX4 ULog captures. Sealed output remains compatible with FlightSeal tools.</p><h3>Integrity and authenticity</h3><p>Sealing happens after download; it does not prove acquisition time or sensor truth. An intact chain confirms internal links only. A supplied public key is not automatically a trusted identity. Receipt v1 has no signed issue time. PX4 samples contain selected decoded records, not every byte of the original ULog. A chain head is not a whole-file SHA-256 digest.</p><h3>Independent witness</h3><p>Coverage reports how many records supplied receipts cover. Detecting a shortened or rebuilt log requires an independent holder to retain those receipts. Confirm the public key with that holder through another channel.</p><h3>Failures</h3><p>Verification stops at the first inconsistent record. A chain break identifies the first bad link, not every changed record. A torn tail may indicate an interrupted write. HashWing does not repair supplied files.</p><h3>Local handling</h3><p>Files are analyzed on this device. {serverPersistence && 'Save current run uploads the selected source, checked log, receipts and report to your private server workspace. Private signing keys and video are excluded. '}Exported verification reports contain verdicts, counts and hashes, not record payloads. The C++/OpenSSL WebAssembly engine checks the chain; a separate JavaScript index loads record details. Engine version appears in each report. The app shell and included samples are cached after online setup; the full PX4 sample is fetched separately and may not be available offline. This AI-assisted project requires human review of generated code and documentation.</p><h3>Reports</h3><p>PDF exports carry ordered heading and paragraph tags plus document language, but are not certified PDF/UA. The screen-reader workflow has not been validated; use the text report as the accessible reading alternative or JSON for structured data.</p><p><a className="standalone-link" href="https://github.com/anirudh763/flightseal" target="_blank" rel="noreferrer">Source and issue tracker</a></p></div></section><section className="panel limits-panel"><div className="panel-head"><h2>Limits</h2></div><div className="panel-body"><dl><dt>Verify file size</dt><dd>{fmtBytes(MAX_UI_BYTES)}</dd><dt>Native import limit</dt><dd>{fmtBytes(IMPORT_MAX_BYTES)}</dd><dt>Seal TSV/TXT source</dt><dd>{fmtBytes(SEAL_MAX_BYTES)}</dd><dt>Seal &amp; send file</dt><dd>{fmtBytes(RAW_MAX_BYTES)}</dd><dt>Manifest items</dt><dd>{MANIFEST_LIMITS.maxItems}</dd><dt>Manifest payload</dt><dd>64 KiB</dd><dt>CSV/JSON/.tlog conversion</dt><dd>16 MiB</dd><dt>Receipt text</dt><dd>4 MiB</dd><dt>Records per page</dt><dd>50</dd><dt>Telemetry plot</dt><dd>1,000 sampled points</dd><dt>Payload display</dt><dd>4 KiB per record</dd></dl></div></section></section>}
      {canonicalPage === 'settings' && (offlineStatus || waitingUpdate || installKind !== 'none') && <details className="install-tools" onKeyDown={closeDisclosure}><summary>Offline and installation</summary><section className="offline-controls" aria-label="Offline and installation controls"><p className="offline-note" role="status">{offlineStatus || (offlineReady ? 'Offline verifier is ready on this device.' : 'Offline use needs a one-time online preparation.')}</p><div className="offline-control-actions"><button type="button" className="button secondary" onClick={prepareOffline}>Prepare offline</button>{waitingUpdate && <button type="button" className="button secondary" onClick={activateWaitingUpdate}>Apply safe update</button>}<button type="button" className="button secondary" onClick={installApp}>{installKind === 'ios' ? 'Add to Home Screen help' : installPrompt ? 'Install HashWing' : 'Install help'}</button><button type="button" className="text-action" onClick={() => setFeedbackDialogOpen(true)}>Report a bug</button></div></section></details>}
    </main>
    <FooterLinks onFeedback={() => setFeedbackDialogOpen(true)} onInstall={installApp} />
    <InstallGuide open={installDialogOpen} onClose={() => setInstallDialogOpen(false)} ios={installKind === 'ios'} />
    <FeedbackDialog key={`feedback-${privateResetVersion}`} open={feedbackDialogOpen} onClose={() => setFeedbackDialogOpen(false)} route={route.route} />
    <ShareDialog key={`share-${privateResetVersion}`} isOwnerCurrent={() => authEpochRef.current === renderedAuthEpoch} open={shareDialogOpen} onClose={() => setShareDialogOpen(false)} summary={shareSummary} shareUrl={shareUrl} onShare={async (data) => { if (!(await invokeNativeShare(data))) throw new Error('Native sharing is unavailable.'); }} />
    </div>
  </div>;
}

function AuthPage({ mode, returnTo, guestCanImport, currentSampleName, outputNeedsAck, unsavedControl, onReturnToWorkspace, expectedEpoch, isCurrent, onAuthAttempt, onLogin, onSignup, onComplete, onDemo, installKind, onInstall, onFeedback, installOpen, onInstallClose, feedbackOpen, onFeedbackClose, route }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [importGuest, setImportGuest] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const creating = mode === 'signup';
  const submit = async (event) => {
    event.preventDefault(); setError('');
    if (creating && password !== confirm) { setError('Passwords do not match.'); return; }
    if (expectedEpoch == null) { setError('This local session has changed. Reload and try again.'); return; }
    onAuthAttempt(email, mode);
    setPending(true);
    try {
      const profile = creating ? await onSignup(email, password, { isCurrent }) : await onLogin(email, password, { isCurrent });
      const result = await onComplete(profile, returnTo, creating && importGuest, expectedEpoch);
      if (result?.error) setError(result.error);
    } catch (cause) { setError(cause?.message || `Could not ${creating ? 'create' : 'open'} the local profile.`); }
    finally { setPending(false); }
  };
  return <div className="auth-page">
    <SkipLink targetId="auth-main" />
    <header className="auth-header"><a className="landing-brand" href="#/"><span className="brand-mark" aria-hidden="true">H</span><span>HashWing</span></a><nav className="auth-persistent-actions" aria-label="Workspace"><a href="#/app/sandbox">Launch Workspace</a></nav><a href="#/">Home</a></header>
    <main id="auth-main" className={`auth-layout${creating ? ' auth-signup' : ''}`} tabIndex="-1">
      <section className="auth-context"><h1>Local profile</h1><p>Profiles are stored only in this browser. They help restore an included-sample view; they do not upload files or create a cloud account.</p><ul><li><Check size={16} aria-hidden="true" />Flight logs, receipts and keys are not saved in a profile.</li><li><Check size={16} aria-hidden="true" />Passwords use a salted PBKDF2 verifier on this device.</li></ul><a href="#/app/guide">Read local handling and trust limits <ArrowRight size={14} aria-hidden="true" /></a></section>
      <section className="auth-form-wrap" aria-labelledby={`page-${mode}`}><div className="auth-form-card"><p className="landing-kicker">{creating ? 'New on this device' : 'Saved on this device'}</p><h2 id={`page-${mode}`} tabIndex="-1">{creating ? 'Create a local profile' : 'Open a local profile'}</h2><form onSubmit={submit} noValidate>
        {outputNeedsAck && <div className="auth-output-warning" role="alert"><p>This tab has work that is not saved yet. Download it before you open a profile.</p>{unsavedControl}<button type="button" className="auth-return-workspace" onClick={onReturnToWorkspace}>Return to workspace</button></div>}
        <div className="auth-field"><label htmlFor="auth-email">Email</label><input id="auth-email" type="email" name="email" autoComplete="email" inputMode="email" maxLength="254" required value={email} onChange={(event) => setEmail(event.target.value)} /></div>
        <div className="auth-field"><label htmlFor="auth-password">Password</label><div className="auth-password-wrap"><input id="auth-password" type={showPassword ? 'text' : 'password'} name="password" autoComplete={creating ? 'new-password' : 'current-password'} minLength="12" maxLength="128" required value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="password-help" /><button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>{showPassword ? 'Hide' : 'Show'}</button></div><small id="password-help">Use 12–128 characters. Paste and password managers are supported.</small></div>
        {creating && <div className="auth-field"><label htmlFor="auth-confirm">Confirm password</label><input id="auth-confirm" type={showPassword ? 'text' : 'password'} name="confirm-password" autoComplete="new-password" minLength="12" maxLength="128" required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></div>}
        {creating && guestCanImport && <label className="guest-import"><input type="checkbox" checked={importGuest} onChange={(event) => setImportGuest(event.target.checked)} /><span>Import this guest session's included-sample view ({currentSampleName || 'current sample'}). No file, key or payload is copied.</span></label>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        {pending && <p className="auth-pending" role="status">{creating ? 'Creating local profile…' : 'Checking local profile…'}</p>}
        <button className="auth-submit" type="submit" disabled={pending || outputNeedsAck}>{creating ? 'Create profile' : 'Open profile'} <ArrowRight size={16} aria-hidden="true" /></button>
      </form>
      <div className="auth-switch">{creating ? <>Already have a local profile? <a href={`#/login${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`}>Open it</a></> : <>New on this device? <a href={`#/signup${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`}>Create a local profile</a></>}</div>{guestCanImport && <button type="button" className="auth-return-workspace" onClick={onReturnToWorkspace}>Cancel and return to guest workspace</button>}
      <button className="auth-demo" type="button" disabled={outputNeedsAck} onClick={() => { if (onDemo() === false) setError('Download your unsaved work first.'); }}><FlaskConical size={16} aria-hidden="true" />Continue with Demo</button>
      <p className="auth-recovery-note">No email, password-reset or cloud service is connected. If this browser's profile data is cleared, the profile cannot be recovered.</p>
      {!creating && <details className="report-details auth-restore" onKeyDown={closeDisclosure}><summary>Restore an encrypted backup <ChevronDown size={17} aria-hidden="true" /></summary><EncryptedBackupControls isOwnerCurrent={isCurrent} profileId={null} /></details>}
      </div></section>
    </main>
    <FooterLinks onFeedback={onFeedback} onInstall={onInstall} />
    <InstallGuide open={installOpen} onClose={onInstallClose} ios={installKind === 'ios'} />
    <FeedbackDialog open={feedbackOpen} onClose={onFeedbackClose} route={route} />
  </div>;
}

// Bumps when a trusted-company pin changes here or in another tab, so trust lines never go stale.
function usePinsVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((value) => value + 1);
    window.addEventListener(PINS_CHANGED, bump); window.addEventListener('storage', bump);
    return () => { window.removeEventListener(PINS_CHANGED, bump); window.removeEventListener('storage', bump); };
  }, []);
  return version;
}
// Option B: the stored pilot authorization line goes right after the receipt lines (before the first blank line).
function withPilotLine(lines, line) {
  if (line) lines.splice(lines.indexOf(''), 0, line);
  return lines;
}
const PICKABLE_SOURCES = Object.entries(SOURCES).filter(([key]) => key !== 'not-recorded');
// A key marked compromised under any name is never offered for use, even if another name still pins it.
const compromisedFingerprints = (history) => new Set(history.filter((entry) => entry.status === 'compromised').map((entry) => entry.fingerprint));
// Trusted companies for Verify's select: every active company not marked compromised (Trust stores fingerprints).
const readCompanies = () => { try { const burned = compromisedFingerprints(listTrustedHistory()); return listTrustedKeys().filter((pin) => pin.fingerprint && !burned.has(pin.fingerprint)); } catch { return []; } };
const readActivePins = () => { try { const burned = compromisedFingerprints(listTrustedHistory()); return listTrustedKeys().filter((pin) => pin.publicKey && !burned.has(pin.fingerprint)); } catch { return []; } };
// AC-37's "Registry record" verdict line, styled like the key trust line (ok, warn, or plain for information).
// The information line has no status shape, so it never looks like the round "ok" shape of a match.
const recordRow = (line) => [line.label, <p className={`trust-line ${line.kind}`}>{line.kind !== 'info' && <span className="status-shape" aria-hidden="true" />}{line.value}</p>];
function TrustLine({ trust }) {
  return <p className={`trust-line ${TRUST_KIND[trust.status] || 'warn'}`}><span className="status-shape" aria-hidden="true" />{trustLine(trust, SOURCES)}</p>;
}
function TimeFields({ fields }) {
  return <dl className="time-fields" aria-label="Times">{fields.map((field) => <div key={field.label}><dt>{field.label}</dt><dd><span className="mono-values">{field.value}</span><small>{field.basis}</small></dd></div>)}</dl>;
}
function SenderFingerprint({ fingerprint }) {
  if (!fingerprint) return null;
  return <dl className="detail-grid"><dt>Your key fingerprint</dt><dd><code className="fingerprint">{formatFingerprint(fingerprint)}</code><small className="field-hint">Give it to recipients through a channel they already know, so they can add you as a trusted company.</small></dd></dl>;
}
function ConfirmBox({ text, confirmLabel, cancelLabel, onConfirm, onCancel }) {
  return <div className="confirm-box" role="alert"><p>{text}</p><div className="actions-row"><button className="button primary" type="button" onClick={onConfirm}>{confirmLabel}</button><button className="button secondary" type="button" onClick={onCancel}>{cancelLabel}</button></div></div>;
}

function TrustedKeyPinControls({ value, onUse, idPrefix = 'trusted-key' }) {
  const [name, setName] = useState('');
  const [source, setSource] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => setConfirmed(false), [value]); // a tick is for the key it was given for
  const [pins, setPins] = useState(readActivePins);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState('');
  const save = async (confirmRotation = false) => {
    setConfirm('');
    try {
      const pinned = await pinTrustedKey(name, value, { source, confirmed, confirmRotation });
      setConfirmed(false);
      setPins(readActivePins()); setMessage(`Saved local pin ${pinned.name} · SHA-256 ${formatFingerprint(pinned.fingerprint)}. This device decision does not verify pilot identity.`);
    } catch (cause) {
      if (cause?.code === 'replace-needs-confirm') { setMessage(''); setConfirm(`${cause.message} Only continue after checking the new fingerprint with the key holder through another channel.`); }
      else setMessage(cause?.message || 'Could not save this public-key pin.');
    }
  };
  return <div className="trusted-key-controls">
    <label className="field-label" htmlFor={`${idPrefix}-profile`}>Named local public-key pin</label>
    <select id={`${idPrefix}-profile`} defaultValue="" onFocus={() => setPins(readActivePins())} onChange={(event) => { const pin = pins.find((item) => item.name === event.target.value); if (pin) onUse(pin.publicKey); }}><option value="">Choose a saved key profile</option>{pins.map((pin) => <option key={pin.name} value={pin.name}>{pin.name} · {formatFingerprint(pin.fingerprint).slice(0, 19)}</option>)}</select>
    <label className="field-label" htmlFor={`${idPrefix}-name`}>Save or rotate key profile</label>
    <input id={`${idPrefix}-name`} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="For example, Flight recorder 1" />
    <label className="field-label" htmlFor={`${idPrefix}-source`}>Where did you get this key?</label>
    <select id={`${idPrefix}-source`} required value={source} onChange={(event) => { setSource(event.target.value); setConfirmed(false); }}><option value="">Choose a source</option>{PICKABLE_SOURCES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
    <label className="check-row" htmlFor={`${idPrefix}-confirmed`}><input id={`${idPrefix}-confirmed`} type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />I confirmed this fingerprint through a channel I already knew</label>
    <button className="button secondary" type="button" disabled={!value || !name.trim() || !source || !confirmed} aria-describedby={!value || !name.trim() || !source || !confirmed ? `${idPrefix}-pin-hint` : undefined} onClick={() => save()}>Pin public key on this device</button>
    {(!value || !name.trim() || !source || !confirmed) && <p id={`${idPrefix}-pin-hint`} className="field-hint">To pin, add a key, a name and a source, then tick the box.</p>}
    {confirm && <ConfirmBox text={confirm} confirmLabel="Replace key" cancelLabel="Keep current key" onConfirm={() => save(true)} onCancel={() => setConfirm('')} />}
    <p>Pinning is your local trust decision. Confirm every key rotation independently; a fingerprint is not a verified pilot identity.</p>
    {message && <p role="status">{message}</p>}
  </div>;
}

const historyStatus = (entry) => entry.status === 'replaced' ? `Replaced on ${String(entry.replacedAt).slice(0, 10)}` : entry.status === 'compromised' ? `Marked compromised on ${String(entry.compromisedAt).slice(0, 10)}` : 'Active';
function TrustedCompanies() {
  const read = () => { try { return listTrustedHistory(); } catch { return []; } };
  const [entries, setEntries] = useState(read);
  const pinsVersion = usePinsVersion();
  useEffect(() => { if (pinsVersion) setEntries(read()); }, [pinsVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const [name, setName] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [source, setSource] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const sourceChoice = useRef(null);
  const [pending, setPending] = useState(null); // { kind: replace | compromise | remove, text, entry? }
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const add = async (confirmReplace = false) => {
    setPending(null); setMessage(''); setError('');
    try {
      const entry = await addTrustedCompany(name, fingerprint, { source, confirmed, confirmReplace });
      setEntries(read()); setName(''); setFingerprint(''); setSource(''); setConfirmed(false);
      setMessage(`Added ${entry.name}.`);
    } catch (cause) {
      if (cause?.code === 'replace-needs-confirm') setPending({ kind: 'replace', text: cause.message });
      else {
        setError(cause?.message || 'Could not add this company.');
        if (cause?.message === CONFIRM_MESSAGE) document.getElementById('tc-confirmed')?.focus();
      }
    }
  };
  const act = () => {
    const { kind, entry } = pending;
    setPending(null); setMessage(''); setError('');
    try {
      if (kind === 'compromise') { markCompromised(entry.name, entry.fingerprint); setMessage(`${entry.name}'s key is marked as compromised.`); }
      else if (removeTrustedKey(entry.name)) setMessage(`Removed ${entry.name}.`); // false: only compromised records remain
      setEntries(read());
    } catch (cause) { setError(cause?.message || 'Could not change this company.'); }
  };
  const active = entries.filter((entry) => entry.status === 'active');
  const burned = compromisedFingerprints(entries);
  return <section className="trusted-companies" aria-label="Trusted companies">
    <form className="trusted-company-form" noValidate onSubmit={(event) => { event.preventDefault(); add(); }}>
      <label className="field-label" htmlFor="tc-name">Company name</label>
      <input id="tc-name" type="text" value={name} maxLength={80} autoComplete="organization" onChange={(event) => setName(event.target.value)} />
      <label className="field-label" htmlFor="tc-fingerprint">Key fingerprint <span>(SHA-256, 64 hexadecimal digits)</span></label>
      <input id="tc-fingerprint" type="text" className="mono-input" value={fingerprint} autoComplete="off" spellCheck="false" onChange={(event) => { setFingerprint(event.target.value); setConfirmed(false); }} />
      <fieldset className="source-choice" ref={sourceChoice}><legend>Where did you get this fingerprint?</legend>
        {PICKABLE_SOURCES.map(([key, label]) => <label key={key} className="check-row"><input type="radio" name="tc-source" value={key} required checked={source === key} onChange={() => { setSource(key); setConfirmed(false); }} />{label}</label>)}
      </fieldset>
      <label className="check-row" htmlFor="tc-confirmed"><input id="tc-confirmed" type="checkbox" checked={confirmed} aria-invalid={error === CONFIRM_MESSAGE || undefined} aria-describedby={error === CONFIRM_MESSAGE ? 'tc-error' : undefined} onChange={(event) => { setConfirmed(event.target.checked); if (event.target.checked && error === CONFIRM_MESSAGE) setError(''); }} />I confirmed this fingerprint through a channel I already knew</label>
      <button className="button primary" type="submit">Add company</button>
    </form>
    {pending?.kind === 'replace' && <ConfirmBox text={pending.text} confirmLabel="Replace key" cancelLabel="Keep current key" onConfirm={() => add(true)} onCancel={() => setPending(null)} />}
    {pending && pending.kind !== 'replace' && <ConfirmBox text={pending.text} confirmLabel={pending.kind === 'compromise' ? 'Mark as compromised' : 'Remove company'} cancelLabel="Cancel" onConfirm={act} onCancel={() => setPending(null)} />}
    {error && <p id="tc-error" className="field-hint receipt-error" role="alert">{error}</p>}
    {message && <p className="field-hint" role="status">{message}</p>}
    {active.length ? <ul className="company-list" aria-label="Active trusted companies">{active.map((entry) => <li key={`${entry.name}-${entry.fingerprint}`}>
      <strong className="wrap">{entry.name}</strong>
      <code className="fingerprint">{formatFingerprint(entry.fingerprint)}</code>
      <span className="field-hint">Added from {SOURCES[entry.source] || entry.source}{entry.addedAt ? ` on ${entry.addedAt.slice(0, 10)}` : ''}{entry.confirmedAt ? ` · confirmed by you on ${entry.confirmedAt.slice(0, 10)}` : ''}</span>
      {!entry.confirmedAt && !burned.has(entry.fingerprint) && <span className="trust-line warn"><span className="status-shape" aria-hidden="true" />Not confirmed yet. Add it again above and tick the box.</span>}
      {burned.has(entry.fingerprint) && <span className="field-hint receipt-error">This key was marked as compromised under another name. Proofs signed with it show a warning.</span>}
      <div className="actions-row">
        {!burned.has(entry.fingerprint) && <button className="button secondary" type="button" aria-label={`Mark as compromised: ${entry.name}`} onClick={() => setPending({ kind: 'compromise', entry, text: `Mark ${entry.name}'s key as compromised? Proofs signed with it will show a warning.` })}>Mark as compromised</button>}
        {!entry.confirmedAt && !burned.has(entry.fingerprint) && <button className="text-action" type="button" aria-label={`Confirm: ${entry.name}`} onClick={() => { setName(entry.name); setFingerprint(formatFingerprint(entry.fingerprint)); setSource(''); setConfirmed(false); sourceChoice.current?.querySelector('input')?.focus(); }}>Confirm</button>}
        <button className="text-action" type="button" aria-label={`Remove: ${entry.name}`} onClick={() => setPending({ kind: 'remove', entry, text: `Remove ${entry.name} from this browser? A key you marked as compromised stays recorded as compromised.` })}>Remove</button>
      </div>
      {PILOT_AUTHORIZATION_ACCEPTED && entry.confirmedAt && !burned.has(entry.fingerprint) && <PilotKeysSetting entry={entry} onDone={(text) => { setError(''); setMessage(text); setEntries(read()); }} onError={(text) => { setMessage(''); setError(text); }} />}
    </li>)}</ul> : <p className="field-hint">No trusted companies yet.</p>}
    {entries.length > 0 && <details className="report-details"><summary>Key history <ChevronDown size={17} aria-hidden="true" /></summary><ul className="company-history">{entries.map((entry, index) => <li key={index}><strong className="wrap">{entry.name}</strong> <code className="fingerprint">{formatFingerprint(entry.fingerprint)}</code> <span>{entry.status === 'active' && burned.has(entry.fingerprint) ? 'Marked compromised under another name' : historyStatus(entry)} · from {SOURCES[entry.source] || entry.source} · {entry.confirmedAt ? 'confirmed by you' : 'not confirmed'}</span>{!active.some((item) => item.name.toLowerCase() === entry.name.toLowerCase()) && entries.some((item) => item.status !== 'compromised' && item.name.toLowerCase() === entry.name.toLowerCase()) && entries.findIndex((item) => item.name.toLowerCase() === entry.name.toLowerCase()) === index && <button className="text-action" type="button" aria-label={`Remove: ${entry.name}`} onClick={() => setPending({ kind: 'remove', entry, text: `Remove ${entry.name} from this browser? A key you marked as compromised stays recorded as compromised.` })}>Remove</button>}</li>)}</ul></details>}
    {PILOT_AUTHORIZATION_ACCEPTED && <CompromisedFingerprints />}
    <details className="report-details"><summary>What is this? <ChevronDown size={17} aria-hidden="true" /></summary><div className="prose"><p>A trusted company is a name and key fingerprint you got from that company through a channel you already know: its website, a contract or invoice, or a phone call with someone you know there.</p><p>A proof says "Signed by a key you trust" only when its key matches an active entry here. A key that arrives inside a receipt message is never trusted just because it is there. This list stays in this browser.</p></div></details>
  </section>;
}

// Option B, recipient side (only in builds with PILOT_AUTHORIZATION_ACCEPTED): the user's own tick is the only way on.
function PilotKeysSetting({ entry, onDone, onError }) {
  const [ticked, setTicked] = useState(false);
  const id = `tc-pilot-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`; // one key can be active under two names
  const set = (on) => {
    try { setPilotKeys(entry.name, entry.fingerprint, on, { confirmed: ticked }); setTicked(false); onDone(on ? `${entry.name} now signs through pilots on this device.` : `Pilot keys turned off for ${entry.name}.`); }
    catch (cause) { onError(cause?.message || 'Could not change this setting.'); }
  };
  if (entry.pilotKeys) return <div className="actions-row"><span className="field-hint">Uses pilot keys</span><button className="button secondary" type="button" aria-label={`Turn off pilot keys: ${entry.name}`} onClick={() => set(false)}>Turn off pilot keys</button></div>;
  return <div className="actions-row">
    <label className="check-row" htmlFor={id}><input id={id} type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />I confirmed this company signs through pilots</label>
    <button className="button secondary" type="button" aria-label={`Turn on pilot keys: ${entry.name}`} onClick={() => set(true)}>Turn on pilot keys</button>
  </div>;
}
function CompromisedFingerprints() {
  const read = () => { try { return { list: listCompromisedFingerprints(), broken: false }; } catch { return { list: [], broken: true }; } };
  const [state, setState] = useState(read);
  const pinsVersion = usePinsVersion();
  useEffect(() => { if (pinsVersion) setState(read()); }, [pinsVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- marks from another tab
  const [fingerprint, setFingerprint] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const add = () => {
    setError(''); setMessage('');
    try { const entry = markFingerprintCompromised(fingerprint, { note }); setFingerprint(''); setNote(''); setState(read()); setMessage(`Marked compromised on ${entry.compromisedAt.slice(0, 10)}.`); }
    catch (cause) { setError(cause?.message || 'Could not mark this fingerprint.'); }
  };
  return <section className="pilot-step" aria-labelledby="tc-burned-title"><h3 id="tc-burned-title">Compromised fingerprints</h3>
    <label className="field-label" htmlFor="tc-burned-fp">Key fingerprint <span>(SHA-256, for a pilot key the company told you about)</span></label>
    <input id="tc-burned-fp" type="text" className="mono-input" value={fingerprint} autoComplete="off" spellCheck="false" aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'tc-burned-error' : undefined} onChange={(e) => setFingerprint(e.target.value)} />
    <label className="field-label" htmlFor="tc-burned-note">Note <span>(optional)</span></label>
    <input id="tc-burned-note" type="text" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
    <div className="actions-row"><button className="button secondary" type="button" onClick={add}>Mark fingerprint compromised</button></div>
    {error && <p id="tc-burned-error" className="field-hint receipt-error" role="alert">{error}</p>}
    {message && <p className="field-hint" role="status">{message}</p>}
    {state.broken && <p className="field-hint receipt-error">This list can't be read, so no proof reads Verified through a pilot key until it is fixed.</p>}
    {state.list.length > 0 && <ul className="company-history" aria-label="Compromised fingerprints">{state.list.map((entry) => <li key={entry.fingerprint}><code className="fingerprint">{formatFingerprint(entry.fingerprint)}</code> <span>Marked compromised on {entry.compromisedAt.slice(0, 10)}{entry.note ? ` · ${entry.note}` : ''}</span></li>)}</ul>}
  </section>;
}

function EncryptedBackupControls({ profileId, isOwnerCurrent }) {
  const [passphrase, setPassphrase] = useState('');
  const [file, setFile] = useState(null);
  const [payload, setPayload] = useState(null);
  const [preview, setPreview] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  useEffect(() => () => { revision.current++; }, []);
  const changeInput = () => { revision.current++; setBusy(false); setPayload(null); setPreview(null); setStatus(''); };
  const exportBackup = async () => {
    const operation = ++revision.current, isCurrent = () => operation === revision.current && isOwnerCurrent();
    setBusy(true); setStatus('');
    try {
      const backup = await createEncryptedProfileBackup(profileId, { passphrase, isCurrent });
      if (!isCurrent()) return;
      download('flightseal-encrypted-profile-backup.json', backup, 'application/vnd.flightseal.profile-backup+json');
      setStatus('Encrypted profile backup downloaded. Keep its passphrase separately. Sessions, private keys and flight files are excluded.');
    } catch (cause) { if (isCurrent()) setStatus(cause?.message || 'Could not create encrypted backup.'); }
    finally { if (isCurrent()) setBusy(false); }
  };
  const inspectBackup = async () => {
    const operation = ++revision.current, isCurrent = () => operation === revision.current && isOwnerCurrent();
    setBusy(true); setStatus(''); setPayload(null); setPreview(null);
    try {
      const decrypted = await inspectEncryptedProfileBackup(file, passphrase, { isCurrent });
      if (!isCurrent()) return;
      const nextPreview = previewBackupRestore(decrypted);
      setPayload(decrypted); setPreview(nextPreview);
      setStatus(`Restore preview: local profile ${nextPreview.email}; ${nextPreview.hasSavedView ? 'one saved included-sample view' : 'no saved view'}. No changes made.`);
    } catch (cause) { if (isCurrent()) setStatus(cause?.message || 'Could not open encrypted backup.'); }
    finally { if (isCurrent()) setBusy(false); }
  };
  const commit = async () => {
    if (!payload || !preview) return;
    const operation = ++revision.current, isCurrent = () => operation === revision.current && isOwnerCurrent();
    setBusy(true); setStatus('');
    try {
      await commitBackupRestore(payload, globalThis.localStorage, { isCurrent });
      if (!isCurrent()) return;
      setStatus(`Restored local profile ${preview.email}. Open it under Local profile to see its saved view.`);
      setPayload(null); setPreview(null); setFile(null);
    } catch (cause) { if (isCurrent()) setStatus(cause?.message || 'Restore failed. Existing data was not intentionally overwritten.'); }
    finally { if (isCurrent()) setBusy(false); }
  };
  return <section className="profile-backup" aria-label="Encrypted profile backup">
    <h2>Encrypted backup</h2>
    <label className="field-label" htmlFor="backup-passphrase">Backup passphrase</label>
    <input id="backup-passphrase" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={passphrase} onChange={(event) => { changeInput(); setPassphrase(event.target.value); }} placeholder="12–128 characters" />
    {profileId && <button type="button" disabled={busy || passphrase.length < 12} onClick={exportBackup}>Download encrypted backup</button>}
    <label className="field-label" htmlFor="backup-file">Restore encrypted backup</label>
    <input id="backup-file" type="file" accept="application/vnd.flightseal.profile-backup+json,.json" onChange={(event) => { changeInput(); setFile(event.target.files?.[0] || null); }} />
    <button type="button" disabled={busy || !file || passphrase.length < 12} onClick={inspectBackup}>Check backup and preview</button>
    {preview && <button type="button" disabled={busy} onClick={commit}>Restore this profile</button>}
    {status && <p role="status">{status}</p>}
    <p>Encrypted with PBKDF2-SHA-256 and AES-256-GCM. No session, flight file, receipt, API secret or signing private key is included.</p>
  </section>;
}

function ProfileMenu({ isCurrent, session, profile, currentSample, savedContext, savedContextError, hasUnacknowledgedOutput, unsavedControl, message, onSave, onRestore, onDeleteSaved, onRemoveProfile, onLogout, onNavigateAuth, syncStatus }) {
  const menuRef = useRef(null);
  const account = session?.kind === 'account';
  const email = profile?.email || 'Local profile';
  // AC-61, revised: the header menu appears only while a local profile or demo session is open; otherwise "Local profile" sits under More tools.
  return <details className="profile-menu" ref={menuRef} onKeyDown={closeDisclosure}>
    <summary aria-label={account ? `Local profile: ${email}` : 'Local profile'}><UserRound size={15} aria-hidden="true" /><span>{account ? email : 'Local profile'}</span><ChevronDown size={14} aria-hidden="true" /></summary>
    <div className="profile-menu-panel">
      <p className="profile-menu-identity"><strong>{account ? email : session?.kind === 'guest' ? 'Demo session' : 'Guest'}</strong><span>{account ? 'Local profile' : session?.kind === 'guest' ? 'Separate from every local profile' : 'No local profile open'}</span></p>
      <p className="profile-menu-note">Profiles live in this browser. They are not company accounts.</p>
      {account && <EncryptedBackupControls isOwnerCurrent={isCurrent} profileId={profile?.id} />}
      <p className="profile-menu-note">Cloud sync: {syncStatus === 'configured' ? 'connector configured; local profiles are not cloud credentials' : 'not configured'}. No local logs or keys are uploaded.</p>
      {account ? <>
        <button type="button" onClick={onSave} disabled={!currentSample || !!savedContextError}>Save included-sample view</button>
        <button type="button" onClick={onRestore} disabled={!savedContext}>Restore saved view{savedContext ? ` · ${savedContext.screen}` : ''}</button>
        {(savedContext || savedContextError) && <button type="button" onClick={onDeleteSaved}>{savedContextError ? 'Remove damaged saved view' : 'Remove saved view'}</button>}
        <p className="profile-menu-note">Files, receipts, keys and payloads are not saved.</p>
        {hasUnacknowledgedOutput && <><p className="profile-menu-message" role="alert">This tab has work that is not saved yet. Download it before you close the profile.</p>{unsavedControl}</>}
        {savedContextError && <p className="profile-menu-message" role="alert">{savedContextError}</p>}
        {message && <p className="profile-menu-message" role="status">{message}</p>}
        <button type="button" className="profile-logout" disabled={hasUnacknowledgedOutput} onClick={onLogout}>Close profile</button><button type="button" className="profile-remove" disabled={hasUnacknowledgedOutput} onClick={onRemoveProfile}>Remove local profile, saved view and jobs</button>
      </> : <>
        <button type="button" onClick={() => onNavigateAuth('login')}>Use a local profile</button>
        <button type="button" onClick={() => onNavigateAuth('signup')}>Create a local profile</button>
        {session?.kind === 'guest' && hasUnacknowledgedOutput && <><p className="profile-menu-message" role="alert">This tab has work that is not saved yet. Download it before you end the session.</p>{unsavedControl}</>}
        {session?.kind === 'guest' && <button type="button" className="profile-logout" disabled={hasUnacknowledgedOutput} onClick={onLogout}>End demo session</button>}
        <EncryptedBackupControls isOwnerCurrent={isCurrent} profileId={null} />
      </>}
    </div>
  </details>;
}

function FlightTelemetry({ source, points, verificationProblem, selectedPointIndex, onMovePoint, onSelectPoint }) {
  const maxDisplayPoints = 1000;
  const stride = Math.max(1, Math.ceil(points.length / maxDisplayPoints));
  const displayPoints = [];
  for (let index = 0; index < points.length; index++) {
    if (index % stride === 0 || index === selectedPointIndex) displayPoints.push({ point: points[index], index });
  }
  const gps = displayPoints.filter(({ point }) => Number.isFinite(point.latitudeDeg) && Number.isFinite(point.longitudeDeg));
  const extent = (rows, field) => rows.reduce((bounds, entry) => ({
    min: Math.min(bounds.min, entry.point[field]), max: Math.max(bounds.max, entry.point[field]),
  }), { min: Infinity, max: -Infinity });
  const gpsLat = gps.length ? extent(gps, 'latitudeDeg') : null;
  const gpsLon = gps.length ? extent(gps, 'longitudeDeg') : null;
  const gx = (value) => gpsLon && gpsLon.max !== gpsLon.min ? 18 + (value - gpsLon.min) / (gpsLon.max - gpsLon.min) * 444 : 240;
  const gy = (value) => gpsLat && gpsLat.max !== gpsLat.min ? 86 - (value - gpsLat.min) / (gpsLat.max - gpsLat.min) * 68 : 52;
  const gpsPath = gps.map(({ point }, index) => `${index ? 'L' : 'M'} ${gx(point.longitudeDeg).toFixed(1)} ${gy(point.latitudeDeg).toFixed(1)}`).join(' ');
  const selectedGps = gps.find(({ index }) => index === selectedPointIndex);
  const series = [
    ['Altitude', 'altitudeM', 'm'], ['Speed', 'speedMps', 'm/s'], ['Battery', 'batteryV', 'V'],
  ].map(([label, field, unit]) => ({ label, field, unit, rows: displayPoints.filter(({ point }) => Number.isFinite(point[field])) }));
  const sampleX = (index, count) => count > 1 ? 20 + index / (count - 1) * 440 : 240;
  const positionsFor = ({ rows, field }) => {
    const bounds = extent(rows, field);
    return rows.map(({ point, index }, rowIndex) => ({
      point, index, x: sampleX(rowIndex, rows.length),
      y: 82 - (bounds.max !== bounds.min ? (point[field] - bounds.min) / (bounds.max - bounds.min) * 64 : 32),
    }));
  };
  if (!points.length) return <section className="telemetry-panel" aria-labelledby="telemetry-title"><div className="panel-head"><MapPin aria-hidden="true" size={17} /><h2 id="telemetry-title">Flight telemetry</h2></div><SourceMetadata source={source} />{verificationProblem && <p className="telemetry-note">First reported chain inconsistency is at log record {verificationProblem.record}; this does not identify every changed record.</p>}<p className="telemetry-empty">No valid coordinates are available for this source. Records remain available in the sealed log.</p></section>;
  const selectedPoint = selectedPointIndex == null ? null : points[selectedPointIndex];
  const pointControl = (index, label, rows) => {
    const active = rows.some((row) => row.index === selectedPointIndex) ? selectedPointIndex : rows[0]?.index;
    return {
    role: 'button', tabIndex: index === active ? 0 : -1, 'aria-pressed': index === selectedPointIndex, 'aria-label': `${label}${verificationProblem && Number(verificationProblem.record) === index ? '; first reported chain inconsistency at this log record' : ''}`, 'data-telemetry-index': index,
    onClick: () => onSelectPoint(index),
    onKeyDown: (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectPoint(index); }
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        const ordered = rows.map((row) => row.index);
        const current = ordered.indexOf(index);
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const next = ordered[(current + step + ordered.length) % ordered.length];
        const svg = event.currentTarget.ownerSVGElement;
        onMovePoint(next);
        requestAnimationFrame(() => svg.querySelector(`[data-telemetry-index="${next}"]`)?.focus());
      }
    },
  }; };
  return <section className="telemetry-panel" aria-labelledby="telemetry-title">
    <div className="panel-head"><MapPin aria-hidden="true" size={17} /><h2 id="telemetry-title">Flight telemetry</h2><span className="subcount">{points.length.toLocaleString()} decoded points</span></div>
    {verificationProblem && <p className="first-failure-note">First reported chain inconsistency: log record {fmtBig(verificationProblem.record)}. This is the first detected failure, not a list of every modified record.</p>}<p className="telemetry-note">{source.format === 'MAVLink Tlog' ? 'Frame boundaries and recorded timestamps were parsed; MAVLink checksum/CRC_EXTRA was not verified, and this view does not decode message coordinates.' : source.format === 'CSV' || source.format === 'JSON' ? `${source.coordinateRecords || 0} records have valid recorded coordinates; ${source.coordinateLessRecords || 0} have none. Locations are untrusted recorded values, not physical truth.` : 'Supported PX4 fields and units only. Missing and custom fields are not inferred; recorded coordinates are not physical-truth evidence.'} Plots sample at most 1,000 points; multiple points may share a source record.</p>
    <SourceMetadata source={source} />
    <div className="telemetry-grid">
      <section className="telemetry-plot" aria-labelledby="gps-heading"><h3 id="gps-heading">Recorded coordinates <small>local plot · not independently verified</small></h3>{gps.length ? <svg className="gps-plot" viewBox="0 0 480 104" role="group" aria-label={`${gps.length} sampled recorded coordinates plotted locally; physical truth is not verified`}><path d={gpsPath} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />{gps.map(({ point, index }) => <circle {...pointControl(index, `Recorded coordinate for record ${point.record}, latitude ${point.latitudeDeg} degrees, longitude ${point.longitudeDeg} degrees, ${point.timestampUs} microseconds; not independently verified`, gps)} key={index} cx={gx(point.longitudeDeg)} cy={gy(point.latitudeDeg)} r={index === selectedPointIndex ? 5 : 2.5} className={index === selectedPointIndex ? 'selected-dot' : ''}><title>Record {point.record}: {point.latitudeDeg}, {point.longitudeDeg} at {point.timestampUs} µs</title></circle>)}{selectedGps && <text x={gx(selectedGps.point.longitudeDeg) + 8} y={gy(selectedGps.point.latitudeDeg) - 8}>Selected {selectedGps.point.timestampUs} µs</text>}</svg> : <p className="plot-empty">No valid coordinates are available for this source. Coordinate-less records remain in the sealed log.</p>}</section>
      <div className="series-plots">{series.map((item) => {
        const positions = positionsFor(item);
        const path = positions.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
        return <section className="telemetry-plot series-plot" key={item.field} aria-label={`${item.label} telemetry`}><h3>{item.label} <small>{item.unit}</small></h3>{item.rows.length ? <svg viewBox="0 0 480 100" role="group" aria-label={`${item.rows.length} ${item.label.toLowerCase()} samples by sample order`}><path d={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />{positions.map(({ point, index, x, y }) => <circle {...pointControl(index, `${item.label} record ${point.record}, ${point[item.field]} ${item.unit}, ${point.timestampUs} microseconds`, positions)} key={index} cx={x} cy={y} r={index === selectedPointIndex ? 4.5 : 2.2} className={index === selectedPointIndex ? 'selected-dot' : ''}><title>Record {point.record}: {point[item.field]} {item.unit} at {point.timestampUs} µs</title></circle>)}</svg> : <p className="plot-empty">No decoded {item.label.toLowerCase()} values.</p>}</section>;
      })}</div>
    </div>
    <div className="telemetry-selection"><label htmlFor="telemetry-point">Selected telemetry point</label><select id="telemetry-point" value={selectedPointIndex ?? ''} onChange={(event) => onSelectPoint(Number(event.target.value))}><option value="" disabled>Select a telemetry point</option>{displayPoints.map(({ point, index }) => <option key={index} value={index}>Record {point.record} · {point.timestampUs} µs{point.sourceOffset == null ? '' : ` · source byte ${point.sourceOffset}`} · {Number.isFinite(point.latitudeDeg) && Number.isFinite(point.longitudeDeg) ? 'GPS coordinates available' : 'location unavailable'}</option>)}</select>{selectedPoint && <span>Record {selectedPoint.record} · {selectedPoint.timestampUs} µs{selectedPoint.sourceOffset == null ? '' : ` · source byte ${selectedPoint.sourceOffset}`} · {Number.isFinite(selectedPoint.latitudeDeg) && Number.isFinite(selectedPoint.longitudeDeg) ? 'GPS coordinates available' : 'location unavailable'}</span>}<button type="button" className="button secondary" disabled={!selectedPoint} onClick={() => selectedPoint && onSelectPoint(selectedPointIndex)}>Inspect selected point</button></div>
  </section>;
}
function SourceMetadata({ source }) { return <dl className="source-metadata"><dt>Source</dt><dd>{source.format} · {fmtBytes(source.bytes)} · SHA-256 <code>{source.sha256}</code></dd></dl>; }
function CsvMappingEditor({ draft, setDraft, onConvert, onCancel, busy }) {
  const update = (field, value) => setDraft((current) => ({ ...current, mapping: { ...current.mapping, [field]: value } }));
  const fields = [
    ['timestampColumn', 'Timestamp column', 'timestampUnit', [['microseconds', 'Microseconds (µs)'], ['milliseconds', 'Milliseconds'], ['seconds', 'Seconds']], true],
    ['latitudeColumn', 'Latitude column', 'latitudeUnit', [['degrees', 'Degrees'], ['radians', 'Radians']], false],
    ['longitudeColumn', 'Longitude column', 'longitudeUnit', [['degrees', 'Degrees'], ['radians', 'Radians']], false],
    ['altitudeColumn', 'Altitude column', 'altitudeUnit', [['meters', 'Meters'], ['feet', 'Feet'], ['centimeters', 'Centimeters']], false],
    ['speedColumn', 'Speed column', 'speedUnit', [['meters per second', 'Meters per second'], ['knots', 'Knots'], ['kilometers per hour', 'Kilometers per hour']], false],
  ];
  const coordinatePairValid = !!draft.mapping.latitudeColumn === !!draft.mapping.longitudeColumn;
  const fieldsMapped = fields.every(([column, , unit, , required]) => required ? !!draft.mapping[column] && !!draft.mapping[unit] : !draft.mapping[column] || !!draft.mapping[unit]);
  return <section className="csv-mapping" aria-labelledby="csv-mapping-title">
    <h3 id="csv-mapping-title">Map CSV fields</h3>
    <p className="field-hint">{draft.file.name} · {draft.rows.toLocaleString()} data rows · choose columns and confirm their declared units. No headers or units are guessed.</p>
    <div className="csv-mapping-grid">{fields.map(([field, label, unitField, units, required]) => <div key={field}><label className="field-label" htmlFor={`csv-${field}`}>{label}{required ? ' (required)' : ' (optional)'}</label><select id={`csv-${field}`} value={draft.mapping[field]} onChange={(event) => { update(field, event.target.value); if (!event.target.value) update(unitField, ''); }}><option value="">{required ? 'Select a column' : 'Not mapped'}</option>{draft.headers.map((header) => <option key={header} value={header}>{header}</option>)}</select><label className="field-label" htmlFor={`csv-${unitField}`}>{label.replace(' column', '')} unit</label><select id={`csv-${unitField}`} value={draft.mapping[unitField]} disabled={!draft.mapping[field]} onChange={(event) => update(unitField, event.target.value)}><option value="">{draft.mapping[field] ? 'Declare the unit' : 'No field mapped'}</option>{units.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></div>)}</div>
    {!coordinatePairValid && <p className="mapping-error" role="alert">Map both latitude and longitude, or leave both unmapped.</p>}
    <div className="csv-preview-scroll" role="region" aria-label="CSV preview, first five rows" tabIndex="0"><table><caption>Preview · first {draft.preview.length} of {draft.rows.toLocaleString()} rows · original values</caption><thead><tr>{draft.headers.map((header) => <th scope="col" key={header}>{header}</th>)}</tr></thead><tbody>{draft.preview.map((row, index) => <tr key={index}>{draft.headers.map((header) => <td key={header}>{row[header]}</td>)}</tr>)}</tbody></table></div>
    <div className="actions-row"><button className="button primary" type="button" disabled={!!busy || !fieldsMapped || !coordinatePairValid} onClick={onConvert}>Convert mapped CSV</button><button className="button secondary" type="button" disabled={!!busy} onClick={onCancel}>Cancel mapping</button></div>
  </section>;
}
function RecordDetail({ record }) {
  const payload = record.payload || new Uint8Array();
  const flightRaw = new TextDecoder().decode(payload.subarray(0, 8)) === 'FSRAW001';
  const preview = flightRaw ? Array.from(payload.subarray(0, 64), (byte) => byte.toString(16).padStart(2, '0')).join(' ') : new TextDecoder().decode(payload.subarray(0, 4096)) || '(empty)';
  return <><dl className="detail-grid"><dt>File offset</dt><dd className="numeric">{fmtBig(record.offset)}</dd><dt>Payload length</dt><dd>{fmtBytes(record.length)}</dd><dt>Raw sequence</dt><dd className="numeric">{record.seq == null ? 'Missing' : fmtBig(record.seq)}</dd><dt>Timestamp</dt><dd className="numeric">{record.ts == null ? 'Missing' : `${fmtBig(record.ts)} µs`}</dd><dt>Stored link</dt><dd><code>{record.link || 'Unavailable'}</code></dd><dt>Stored CRC-32</dt><dd><code>{record.crc || 'Unavailable'}</code></dd></dl><h3>{flightRaw ? 'Source payload bytes · FSRAW001' : 'Payload excerpt'}</h3>{flightRaw && <p className="field-hint">Raw source bytes; telemetry shown separately.</p>}<pre className="payload mono">{preview}</pre></>;
}
function TelemetrySourcePreview({ source, original }) {
  const mappings = source.recordMappings || [];
  const csvMap = csvMappingSummary(source.fieldMapping);
  return <details className="source-preview" open>
    <summary>Review source mapping · {source.format} · {mappings.length.toLocaleString()} records</summary>
    <p>Original {source.filename || original?.name || 'file'} · {fmtBytes(source.bytes)} · SHA-256 <code>{source.sha256}</code></p>
    <p>{source.format === 'CSV' ? `Mapped CSV columns: ${csvMap}. The mapped time is encoded as canonical timestamp_us in microseconds.` : 'timestamp_us is an unsigned integer in microseconds and retains the original row order.'} Missing coordinates remain unavailable; no units are inferred. CSV headers and JSON keys are retained as payload fields. {source.format === 'MAVLink Tlog' ? 'Each MAVLink frame follows its 8-byte big-endian timestamp. CRC_EXTRA/checksum validation is not performed.' : ''}</p>
    <label className="field-label" htmlFor="source-mapping">First source record identifiers</label>
    <select id="source-mapping" size={Math.min(5, Math.max(2, Math.min(mappings.length, 5)))} aria-label="Source record mapping preview">
      {mappings.slice(0, 5).map((item) => <option key={item.record} value={item.record}>Normalized record {item.record} ← {item.sourceIdentifier}{item.sourceOffset == null ? '' : ` (byte ${item.sourceOffset})`}</option>)}
    </select>
    <p>All {mappings.length.toLocaleString()} mappings and source digest are included in the verification report. Original bytes are retained separately in the evidence ZIP.</p>
  </details>;
}
function ResultPanel({ result, resultTitle, reportText, onDownloadText, onDownloadMarkdown, onDownloadJson, onNavigate, onShare, trust, live = true }) {
  const { native, indexed } = result;
  const [label, kind] = resultTitle;
  const problem = indexed.problem;
  const overallVerdict = result.overallVerdict || native.verdict;
  const nativeChainVerdict = native.status === 'intact' ? 'intact' : native.status === 'torn-tail' ? 'incomplete' : 'tampered';
  const chainDiffers = nativeChainVerdict !== overallVerdict;
  const nativeChainCondition = humanStatus(native.status === 'intact' ? 'intact' : native.status)[0];
  const applicationEvidence = result.needsTrustedKey ? 'Receipt signatures unchecked: trusted key missing.' : result.receiptChecks.length === 0 ? 'No receipts supplied; only the native hash chain was checked.' : result.receiptChecks.some((receipt) => receipt.check !== 'ok') ? 'Receipt evidence needs review.' : 'Receipt signatures match the supplied key.';
  const summary = chainDiffers
    ? `Native chain: ${nativeChainCondition}. Application evidence: ${applicationEvidence}`
    : native.status === 'intact'
      ? `${fmtBig(native.records)} records checked; ${fmtBig(result.receiptCoverage?.covered ?? native.covered)} receipt-covered; ${fmtBig(result.receiptCoverage?.uncovered ?? native.uncovered)} uncovered; ${fmtBig(native.timeReversals)} timestamp reversals. ${applicationEvidence}`
      : native.description || indexed.description || 'The first failure is shown below.';
  return <section className="result-panel panel" aria-labelledby="result-heading"><div className="result-top"><div><h2 id="result-heading"><span className="result-heading-live" {...(live ? { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' } : {})}><span className={`status-shape ${kind}`} aria-hidden="true" />{label}</span></h2><p>{summary}</p>{trust && <TrustLine trust={trust} />}</div><div className="result-stat"><strong>{fmtBig(native.records)}</strong><span>records checked</span></div></div><div className="stats-grid"><div><span>File</span><strong className="wrap">{result.label}</strong></div><div><span>Size</span><strong>{fmtBytes(result.file.size)}</strong></div><div><span>Good bytes</span><strong>{fmtBytes(native.goodBytes)}</strong></div><div><span>Chain head</span><code title={native.head}>{native.head.slice(0, 10)}…{native.head.slice(-8)}</code></div><div><span>Whole-file SHA-256</span><code title={native.fileSha256}>{native.fileSha256 || 'Unavailable'}</code></div><div><span>Receipt coverage</span><strong>{fmtBig(result.receiptCoverage?.covered ?? native.covered)} covered · {fmtBig(result.receiptCoverage?.uncovered ?? native.uncovered)} uncovered</strong></div><div><span>Time reversals</span><strong>{fmtBig(native.timeReversals)}</strong></div></div>{problem && <div className={`first-failure ${kind}`}><span className="eyebrow">FIRST FAILURE</span><strong>Record {fmtBig(problem.record)} · {problemLabel(problem.token)} <code>({problem.token})</code></strong><span>{problem.detail || problem.description || 'Verification stopped at the first inconsistent record.'}</span>{problem.expected != null && <div className="hash-comparison"><span>Expected</span><code>{String(problem.expected)}</code>{problem.actual != null && <><span>Actual</span><code>{String(problem.actual)}</code></>}</div>}<span>Offset {fmtBig(problem.offset)} bytes</span></div>}<div className="result-actions"><button className="button secondary" onClick={() => onNavigate('records')}>Records</button><button className="button secondary" onClick={() => onNavigate('receipts')}>Receipts</button><button className="button secondary" onClick={onDownloadText}>Download text report</button><button className="button secondary" onClick={onDownloadMarkdown}>Download Markdown report</button><button className="button secondary" onClick={onDownloadJson}>Download JSON</button><button className="button secondary" onClick={onShare}>Share summary</button></div><details className="report-details" aria-label="Text verification report"><summary><span>Text verification report</span><ChevronDown size={17} aria-hidden="true" /></summary><pre className="report-text">{reportText}</pre></details></section>;
}

// Large files (fingerprint only): originals stay on the operator's storage. State here never enters
// runVerify/result, so "Save current run" cannot upload it, and no file bytes, names or digests leave this device.
const couldNotRead = (file) => `Could not read ${file.name}. It may have been moved, changed or deleted after you chose it. Choose the files again and retry.`;
// kept (optional): a WeakMap of File -> digest, filled as each file finishes, so Seal after a Cancel does not hash those again.
async function hashAll(files, signal, onProgress, kept) {
  const out = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const started = performance.now();
    const prior = kept?.get(file);
    if (prior) { // shown as done (the next file starting) before any await, so the label never names it as being sealed
      const last = index === files.length - 1;
      onProgress({ index: last ? index : index + 1, done: last ? file.size : 0, started });
      try { await file.slice(0, 1).arrayBuffer(); } catch { kept.delete(file); throw new Error(couldNotRead(file)); }
      out.push(prior);
      continue;
    }
    onProgress({ index, done: 0, started });
    let r;
    try { r = await hashFile(file, { signal, onProgress: (done) => onProgress({ index, done, started }) }); }
    catch (cause) {
      if (cause?.name === 'AbortError') throw cause;
      if (/could not be read|NotReadable|the file changed or became unreadable/i.test(cause?.message || '')) throw new Error(couldNotRead(file));
      throw new Error(`${cause?.message || 'Hashing failed'}. Reload the page and try again.`);
    }
    const entry = { name: file.name, bytes: r.bytes, sha256: r.sha256 };
    kept?.set(file, entry);
    out.push(entry);
  }
  return out;
}
const TOO_LARGE_FOR_SMALL = `This file is larger than ${RAW_MAX_BYTES / 1024 / 1024} MiB. Choose Large files instead.`;
const PROTECT_STEPS = ['Reading the file', 'Sealing', 'Checking the seal', 'Rebuilding the original to double-check'];
const percent = (done, size) => (size ? Math.floor((done / size) * 100) : 100);
function FileProgressList({ files, progress, idPrefix, label, onCancel }) {
  return <ol className="manifest-file-list" aria-label={label}>{files.map((file, index) => {
    const done = !progress ? null : index < progress.index ? file.size : index === progress.index ? progress.done : 0;
    const active = progress?.index === index;
    const seconds = active ? (performance.now() - progress.started) / 1000 : 0;
    return <li key={`${index}-${file.name}`}>
      <div className="manifest-file-row"><span className="manifest-file-name">{file.name}</span><span className="mono-values">{exactBytes(file.size)}</span></div>
      {done !== null && <div className="manifest-progress">
        <progress id={`${idPrefix}-progress-${index}`} aria-label={`${file.name} progress`} max={Math.max(1, file.size)} value={done} />
        <span className="mono-values">{percent(done, file.size)}%{active && seconds > 0.2 ? ` · ${(done / 1e6 / seconds).toFixed(1)} MB/s` : ''}</span>
        {active && onCancel && <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>}
      </div>}
    </li>;
  })}</ol>;
}
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const friendlyLimit = (cause) => cause instanceof RangeError && /exceeds 65536 bytes/.test(cause.message)
  ? 'The list is too long to seal. Turn off "Include file names", shorten the notes, or seal fewer files at a time.'
  : / name /.test(cause.message) ? `${cause.message} Rename the file or turn off Include file names under More options, then press Seal again.`
  : `${cause.message} Shorten it under More options, then press Seal again.`;

// Every part not yet saved had its download started (a click, not proof): the unsaved-work gate can then offer "I saved it".
const startedAll = (r) => ['file', 'receipt'].every((k) => r.saved?.[k] || r.requested?.[k]);

function ManifestSeal({ beforeSeal = null, hidden, output, setOutput, carry, common, jobRef, signingKey, pilotLine = '', onActiveChange, onUnsaved, onSealed, onDone, onSealMore, shareNote, jobScope, newJobId, onJob, ask, onKeep, onRunning }) {
  const [files, setFiles] = useState([]);
  const [caseId, setCaseId] = useState('');
  const [supportCase, setSupportCase] = useState(false);
  const [softwareBuild, setSoftwareBuild] = useState('');
  const [observed, setObserved] = useState('');
  const blankRoles = () => CASE_ROLES.map(() => ({ file: '', absent: 'missing', reason: '' }));
  const [roles, setRoles] = useState(blankRoles); // role choices point at positions in this selection, so a new selection clears them
  const setRole = (r, patch) => { reset(); setRoles((current) => current.map((role, i) => (i === r ? { ...role, ...patch } : role))); };
  const [includeNames, setIncludeNames] = useState(false);
  const [notes, setNotes] = useState({});
  const [landingLocal, setLandingLocal] = useState('');
  const [edited, setEdited] = useState({});
  const [derived, setDerived] = useState({});
  const [progress, setProgress] = useState(null);
  const [phase, setPhase] = useState('');
  const [message, setMessage] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [error, setError] = useState('');
  const controllerRef = useRef(null);
  const keptRef = useRef(new WeakMap()); // digests finished before a Cancel; a new selection is new File objects
  const headingRef = useRef(null);
  const carriedRef = useRef(false);
  useEffect(() => () => controllerRef.current?.abort(), []);
  const unsavedList = !!output && !(output.saved.file && output.saved.receipt); // the list and its receipt message, as #37 keeps them
  useEffect(() => { onActiveChange(!!phase || unsavedList); }, [phase, unsavedList, onActiveChange]);
  useEffect(() => { onRunning?.(!!phase); }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onDone(!!output); if (output) headingRef.current?.focus(); }, [output?.log]); // eslint-disable-line react-hooks/exhaustive-deps -- seal finished: the handoff heading
  const fail = (text) => { setError(text); requestAnimationFrame(() => document.getElementById('manifest-files')?.focus()); }; // the message is read with the field
  useEffect(() => () => onActiveChange(false), [onActiveChange]);
  useEffect(() => { // the sealed list and its receipt, until the list is downloaded; kept after this panel unmounts
    if (!output) return;
    onUnsaved(!unsavedList ? null : { name: output.bundle ? `${output.caseId}.hashwing.zip` : output.log.name, requested: startedAll(output), files: output.bundle ? [{ name: `${output.caseId}.hashwing.zip`, blob: output.bundle }] : [{ name: output.log.name, blob: output.log }, { name: `${output.base}.receipt.txt`, bytes: new TextEncoder().encode(output.handover) }], markSaved: () => { // only this exact result, never a newer one
      setOutput((current) => (current?.log === output.log ? { ...current, saved: { file: true, receipt: true } } : current)); onUnsaved((current) => (current?.files?.[0]?.blob === (output.bundle || output.log) ? null : current)); } });
  }, [output, unsavedList, onUnsaved]); // eslint-disable-line react-hooks/exhaustive-deps
  const reset = () => { controllerRef.current?.abort(); setOutput(null); setMessage(''); setCopyStatus(''); setError(''); };
  useEffect(() => { // a file too large for Small file arrives already chosen, ready for "Seal the list"
    if (!carry || output || phase) return;
    choose(carry.files || [carry.file]); carriedRef.current = true;
  }, [carry]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // enabled now; the native field names the carried file too, instead of "No file chosen"
    if (!carriedRef.current || !files.length) return;
    carriedRef.current = false;
    try { const list = new DataTransfer(); files.forEach((file) => list.items.add(file)); document.getElementById('manifest-files').files = list.files; } catch { /* the list below still names it */ }
    document.getElementById('manifest-seal')?.focus();
  }, [files]);
  const choose = (list) => {
    reset(); setNotes({}); setEdited({}); setDerived({}); setLandingLocal(''); setRoles(blankRoles()); // a landing time belongs to one batch
    const picked = [...(list || [])];
    if (picked.length > MANIFEST_LIMITS.maxItems) { setFiles([]); fail(`You picked ${picked.length} files. Choose up to ${MANIFEST_LIMITS.maxItems} at a time, and seal the rest as a second list.`); return; }
    setFiles(picked);
  };
  const itemsFor = (digests) => files.map((file, index) => ({ bytes: digests ? digests[index].bytes : file.size, sha256: digests ? digests[index].sha256 : '0'.repeat(64), name: includeNames ? file.name : '', note: composeNote({ landing: toIsoFromLocal(landingLocal), edited: !!edited[index], derivedFrom: edited[index] ? derived[index] : '', note: notes[index] }) }));
  const seal = async () => {
    reset();
    // Same length as the real payload, so a long note or name fails now rather than after hours of hashing.
    try { encodeManifest({ salt: '0'.repeat(64), items: itemsFor(null) }); } catch (cause) { fail(cause?.code === 'note-tag' ? cause.message : friendlyLimit(cause)); return; }
    const proofCase = caseId.trim();
    if (proofCase && (!validCaseId(proofCase) || files.length > 99)) {
      fail('Use a case ID with 1–64 letters, digits, periods, underscores or hyphens, and select up to 99 files.');
      return;
    }
    if (supportCase && !proofCase) { fail('Enter a case ID for the support case.'); return; }
    const inspectionFile = proofCase && carry?.files?.[1];
    const inspectionIndex = inspectionFile ? files.indexOf(inspectionFile) : -1;
    const captureIndex = inspectionIndex < 0 ? -1 : files.indexOf(carry.files[0]);
    const originalIndex = (index) => index - (inspectionIndex >= 0 && index > inspectionIndex ? 1 : 0); // position among the originals
    const caseRoles = roles.map((role) => (role.file !== '' ? { state: 'included', index: originalIndex(Number(role.file)) }
      : role.absent === 'unavailable' ? { state: 'unavailable', reason: role.reason.trim() } : { state: 'missing' }));
    const supportReport = (items, sealedAt, inspection = null) => makeSupportCaseReport({ caseId: proofCase, flightEnded: toIsoFromLocal(landingLocal) || null, sealedAt,
      softwareBuild: softwareBuild.trim(), observedBehavior: observed.trim(), roles: caseRoles, items, inspection });
    if (supportCase) { // the same checks the seal makes, so a bad field fails before any hashing
      try { supportReport(files.filter((_, index) => index !== inspectionIndex).map(() => ({ sha256: '0'.repeat(64) })), new Date().toISOString()); }
      catch (cause) { fail(cause.message); return; }
    }
    const controller = new AbortController(); controllerRef.current = controller;
    const sealStart = __REGISTRY_URL__ && onSealed ? registrySealStart() : null; // hashing can take hours: bind to the owner signed in now
    const scope = jobScope; // the job belongs to whoever was signed in when sealing began
    setPhase('hashing');
    try {
      const hashed = await hashAll(files, controller.signal, setProgress, keptRef.current);
      keptRef.current = new WeakMap(); // kept only across a Cancel or a failure: a later Seal reads the files again
      const sealedAt = new Date().toISOString();
      // The handoff report preserves inspection findings. The original capture stays separate.
      const inspection = inspectionIndex < 0 ? undefined : JSON.parse(await inspectionFile.text());
      const items = itemsFor(hashed).filter((_, index) => index !== inspectionIndex);
      // v2 binds findings to the capture's sealed digest; without the capture selected they are left out.
      const report = proofCase && supportCase ? supportReport(items, sealedAt, inspection && captureIndex >= 0 ? { result: inspection, index: originalIndex(captureIndex) } : null) : proofCase ? makeProofReport({ caseId: proofCase, flightEnded: toIsoFromLocal(landingLocal) || null, sealedAt,
        inspection: inspection && { schema: inspection.schema, parserRevision: inspection.parserRevision, frames: inspection.frames, checksumFailures: inspection.checksumFailures, unsupported: inspection.unsupported, sequenceGaps: inspection.sequenceGaps, findings: inspection.findings, omitted: inspection.omitted } }) : null;
      if (report) {
        if (!items.length) throw new Error('Choose at least one original for the proof bundle.');
        items.push(await proofReportItem(report));
      }
      const payload = encodeManifest({ salt: newSalt(), items });
      setPhase('sealing'); setProgress(null);
      let sealed, check;
      try {
        sealed = await sealFile(manifestRecordsBlob(payload), { every: 1, signal: controller.signal, privateKeyPem: signingKey?.privateKeyPem || '' });
        check = await verifySealedManifest(sealed.log, sealed.receipts, sealed.publicKey);
      } catch (cause) {
        if (cause?.name === 'AbortError') throw cause;
        throw new Error(`Sealing failed (${cause?.message || 'unknown error'}). Press Seal again; if it keeps failing, reload the page.`);
      }
      if (check.reason === WEAK_KEY_MESSAGE) throw new Error(WEAK_KEY_MESSAGE); // pressing Seal again would not help
      if (!check.verified || check.manifest.items.length !== items.length) throw new Error(`The sealed result did not pass its own check, so it was discarded (${check.reason || 'item count differs'}). Press Seal again.`);
      const base = `hashwing-${stamp()}`;
      const fingerprint = await fingerprintHex(sealed.publicKey);
      const jobId = newJobId();
      let handover = manifestHandoverText({ items: items.length - Number(Boolean(report)), receipts: sealed.receipts, publicKey: sealed.publicKey, sealedAt });
      if (__REGISTRY_URL__ && pilotLine) handover = withPilotLine(handover.split('\n'), pilotLine).join('\n');
      const originals = files.filter((_, index) => index !== inspectionIndex);
      const total = originals.reduce((sum, file) => sum + file.size, 0);
      const bundle = report ? await createProofBundle(sealed.log, handover, report) : null;
      if (controller.signal.aborted) return;
      setOutput({
        bundle, caseId: proofCase, support: supportCase ? caseRoles.filter((role) => role.state === 'included').length : null,
        jobId, base, publicKey: sealed.publicKey, fingerprint, items: originals.length, total, savedKey: !!signingKey?.privateKeyPem, saved: { file: false, receipt: false }, names: originals.map((file) => file.name), jobRef: jobRef.trim(),
        log: new File([sealed.log], `${base}.manifest.fseal`, { type: 'application/octet-stream' }),
        handover,
      });
      onJob({ id: jobId, jobRef: jobRef.trim(), name: bundle ? `${proofCase}.hashwing.zip` : `${base}.manifest.fseal`, mode: 'large', items: originals.length, bytes: total, receipt: handover, sealedAt: Date.now() }, scope);
      setMessage(`Sealed ${originals.length} file${originals.length === 1 ? '' : 's'}.`);
      onSealed?.(sealed.receipts, `${originals.length} file${originals.length === 1 ? '' : 's'}`, sealStart);
    } catch (cause) {
      if (cause?.name === 'AbortError') { setMessage(`Sealing cancelled. Your files are still chosen.${files.some((file) => keptRef.current.has(file)) ? ' Files already read are reused; choose them again to re-read everything.' : ''}`); requestAnimationFrame(() => document.getElementById('manifest-seal')?.focus()); }
      else fail(cause?.message || 'Something went wrong. Press Seal the list again.');
    } finally { if (controllerRef.current === controller) { controllerRef.current = null; setPhase(''); setProgress(null); } }
  };
  const markList = (log, part, field = 'saved') => setOutput((current) => (current?.log === log ? { ...current, [field]: { ...current[field], [part]: true } } : current)); // only this exact result; field as in markProtectSaved
  const copy = async () => {
    const log = output.log;
    try { await navigator.clipboard.writeText(output.handover); markList(log, 'receipt'); setCopyStatus('Receipt message copied. Paste it into an email or chat to the person who will keep it.'); }
    catch { setCopyStatus('Your browser blocked copying. Select the text in the box and copy it, or press Download receipt.'); }
  };
  // "Seal more files" after the list was downloaded, or "Discard it": this result and its selection go, and so does its
  // place in the unsaved work (only this exact result), so a discarded list never blocks a logout.
  const sealMore = () => {
    const log = output?.bundle || output?.log;
    reset(); setCaseId(''); setSupportCase(false); setSoftwareBuild(''); setObserved(''); setRoles(blankRoles()); setFiles([]); setNotes({}); setEdited({}); setDerived({}); setLandingLocal('');
    if (log) onUnsaved((current) => (current?.files?.[0]?.blob === log ? null : current));
    onSealMore();
  };
  const busy = !!phase;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const doneBytes = progress ? files.slice(0, progress.index).reduce((sum, file) => sum + file.size, 0) + progress.done : 0;
  const quarter = total && progress ? Math.floor((doneBytes / total) * 4) : 0; // announced at 25%, 50% and 75%; "Sealing…" follows
  const sizes = `${fmtBytes(doneBytes)} of ${fmtBytes(total)}`;
  if (hidden) return null;
  const live = <p className="visually-hidden" role="status">{phase === 'hashing' ? (quarter > 0 ? `${quarter * 25}% read · ${sizes}` : '') : phase === 'sealing' ? 'Sealing…' : output ? message : ''}</p>;
  if (output?.bundle) return <>{live}<div className="handover handoff">
    <h2 id="manifest-handoff-title" ref={headingRef} tabIndex={-1}>Proof bundle ready</h2>
    <p>Case <strong>{output.caseId}</strong> · {output.names.length} original files{output.support != null && ` · Inspection support case, ${output.support} of ${CASE_ROLES.length} expected artifacts included`}</p>
    <button id="seal-more-ask-action" className="button primary" type="button" onClick={() => {
      download(`${output.caseId}.hashwing.zip`, output.bundle);
      setOutput((current) => current?.bundle === output.bundle ? { ...current, requested: { file: true, receipt: true } } : current);
    }}><Download size={16} aria-hidden="true" />Download proof bundle</button>
    {output.requested?.file && !output.saved.file && <button className="button secondary" type="button" onClick={() => {
      setOutput((current) => current?.bundle === output.bundle ? { ...current, saved: { file: true, receipt: true } } : current);
    }}>Confirm download saved</button>}
    <p>Send the ZIP with the originals through your existing delivery channel.</p>
    {output.savedKey && <SenderFingerprint fingerprint={output.fingerprint} />}
    {__REGISTRY_URL__ && shareNote && <p className="field-hint">The registry can record this receipt. Send the ZIP and originals to the recipient.</p>}
    {ask ? <div className="actions-row">
      <button className="button secondary" type="button" onClick={onKeep}>Keep this bundle open</button>
      <button className="button secondary" type="button" onClick={sealMore}>{unsavedList ? 'Discard and open other job' : 'Open other job'}</button>
    </div> : <button className="button secondary" type="button" disabled={unsavedList} onClick={sealMore}>Seal more files</button>}
  </div></>;
  if (output) return <>{live}<Handoff headingRef={headingRef} headingId="manifest-handoff-title"
    summary={`Sealed · ${output.items} file${output.items === 1 ? '' : 's'} · ${exactBytes(output.total)}${output.jobRef ? ` · ${output.jobRef}` : ''}`}
    kind="list" fileName={output.log.name} receiptName={`${output.base}.receipt.txt`} unsaved={unsavedList} downloaded={output.saved.file} receiptSaved={output.saved.receipt} requested={output.requested} originals={output.names}
    onDownload={() => { download(output.log.name, output.log, 'application/octet-stream'); markList(output.log, 'file', 'requested'); }} onSaved={() => markList(output.log, 'file')}
    onDownloadReceipt={() => { download(`${output.base}.receipt.txt`, output.handover); markList(output.log, 'receipt', 'requested'); }} onReceiptSaved={() => markList(output.log, 'receipt')}
    handoverId="manifest-handover-text" handover={output.handover} onCopy={copy} copyStatus={copyStatus}
    actions={<><button className="button secondary" type="button" onClick={() => download(`${output.base}.public-key.txt`, `${output.publicKey}\n`)}><Download aria-hidden="true" size={16} />Download public key</button></>}
    details={<>{output.savedKey && <SenderFingerprint fingerprint={output.fingerprint} />}</>} /* the grouped fingerprint, as for a small file; the raw key is in the message */
    shareNote={shareNote} onSealMore={sealMore} ask={ask} onKeep={onKeep} />
    </>;
  return <>{live}<div className="manifest-body">
    <p className="manifest-notice"><strong>This keeps a fingerprint, not a copy.</strong> Keep your original files.</p>
    <details className="report-details manifest-help"><summary>What is this? <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body prose">
      <p>HashWing reads each file on this device and records its size and SHA-256 fingerprint. That list (a manifest) is signed and saved as a small .manifest.fseal file. The files themselves are not stored or uploaded. A manifest is not a backup.</p>
      <p>Later, anyone with the receipt message and your public key can check copies of the files against the list. A random salt makes each list unique; it does not hide the fingerprints.</p>
    </div></details>
    <label className="field-label" htmlFor="manifest-files">Files <span>(up to {MANIFEST_LIMITS.maxItems})</span></label>
    <input id="manifest-files" type="file" multiple disabled={busy} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'manifest-error' : undefined} onChange={(e) => choose(e.target.files)} />
    {error && <p id="manifest-error" className="field-hint receipt-error">{error}</p>}
    {files.length > 0 && <><FileProgressList files={files} progress={progress} idPrefix="manifest-seal" label="Selected files" /><FileTotals rows={files} /></>}
    {files.filter((file) => file.size === 0).map((file, index) => <p key={`empty-${index}`} className="field-hint">{file.name} is empty (0 bytes).</p>)}
    {common}
    <label className="field-label" htmlFor="proof-case-id">Case ID <span>(for a proof bundle)</span></label>
    <input id="proof-case-id" type="text" aria-describedby={caseId.trim() ? "proof-case-hint" : undefined} value={caseId} maxLength={64} disabled={busy} onChange={(e) => { setError(''); setCaseId(e.target.value); }} />
    {caseId.trim() && <p id="proof-case-hint" className="field-hint">Use an opaque case reference. Include file names under More options to identify changed copies by name.</p>}
    <label className="check-row"><input id="support-case" type="checkbox" checked={supportCase} disabled={busy} onChange={(e) => { reset(); setSupportCase(e.target.checked); }} />Inspection support case</label>
    {supportCase && <fieldset className="support-case">
      <legend>Support case <span>(operator reported, signed, not checked by HashWing)</span></legend>
      <label className="field-label" htmlFor="support-build">Software build</label>
      <input id="support-build" type="text" value={softwareBuild} maxLength={CASE_LIMITS.softwareBuild} disabled={busy} onChange={(e) => { reset(); setSoftwareBuild(e.target.value); }} />
      <label className="field-label" htmlFor="support-observed">Observed behavior <span>(one line)</span></label>
      <input id="support-observed" type="text" value={observed} maxLength={CASE_LIMITS.observedBehavior} disabled={busy} onChange={(e) => { reset(); setObserved(e.target.value); }} />
      {CASE_ROLES.map((role, r) => <div key={role.key} className="support-role">
        <label className="field-label" htmlFor={`support-role-${role.key}`}>{role.label}</label>
        <select id={`support-role-${role.key}`} value={roles[r].file} disabled={busy} onChange={(e) => setRole(r, { file: e.target.value })}>
          <option value="">Not included</option>
          {files.map((file, index) => (file === carry?.files?.[1] ? null : <option key={index} value={String(index)}>{`${index + 1 - (carry?.files?.[1] && files.indexOf(carry.files[1]) >= 0 && index > files.indexOf(carry.files[1]) ? 1 : 0)}. ${file.name}`}</option>))}
        </select>
        {roles[r].file === '' && <fieldset className="support-absent">
          <legend className="visually-hidden">{role.label}: why it isn't included</legend>
          <label className="check-row"><input type="radio" name={`support-absent-${role.key}`} checked={roles[r].absent === 'missing'} disabled={busy} onChange={() => setRole(r, { absent: 'missing' })} />Missing</label>
          <label className="check-row"><input type="radio" name={`support-absent-${role.key}`} checked={roles[r].absent === 'unavailable'} disabled={busy} onChange={() => setRole(r, { absent: 'unavailable' })} />Unavailable</label>
          {roles[r].absent === 'unavailable' && <><label className="field-label" htmlFor={`support-reason-${role.key}`}>Why it is unavailable</label>
            <input id={`support-reason-${role.key}`} type="text" value={roles[r].reason} maxLength={CASE_LIMITS.reason} disabled={busy} onChange={(e) => setRole(r, { reason: e.target.value })} /></>}
        </fieldset>}
      </div>)}
      {carry?.files?.[1] && files.length > 0 && !files.includes(carry.files[0]) && <p className="field-hint" role="status">Inspection findings aren't included: their capture isn't in this selection. Use Prepare evidence package again to include them.</p>}
    </fieldset>}
    <details className="report-details manifest-options"><summary>More options <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body">
      <label className="check-row"><input id="manifest-include-names" type="checkbox" checked={includeNames} disabled={busy} onChange={(e) => { reset(); setIncludeNames(e.target.checked); }} />Include file names</label>
      <label className="field-label" htmlFor="manifest-landing">Reported landing time <span>(optional, for all files, this computer's time zone)</span></label>
      <input id="manifest-landing" type="datetime-local" step="1" value={landingLocal} disabled={busy} aria-describedby="manifest-landing-hint" onChange={(e) => { reset(); setLandingLocal(e.target.value); }} />
      <p id="manifest-landing-hint" className="field-hint">Signed into each file's note. HashWing doesn't check it.</p>
      {files.map((file, index) => <div key={`${index}-${file.name}`} className="manifest-item-options"><label className="field-label" htmlFor={`manifest-note-${index}`}>Operator note for <span className="manifest-file-name">{file.name}</span> <span>(optional)</span></label><input id={`manifest-note-${index}`} type="text" value={notes[index] || ''} disabled={busy} onChange={(e) => { reset(); setNotes((current) => ({ ...current, [index]: e.target.value })); }} />
        <label className="check-row"><input id={`manifest-edited-${index}`} type="checkbox" checked={!!edited[index]} disabled={busy} onChange={(e) => { reset(); setEdited((current) => ({ ...current, [index]: e.target.checked })); }} />This is an edited copy</label>
        {edited[index] && <><label className="field-label" htmlFor={`manifest-derived-${index}`}>Derived from <span>(the original's item number or SHA-256 fingerprint)</span></label><input id={`manifest-derived-${index}`} type="text" value={derived[index] || ''} disabled={busy} onChange={(e) => { reset(); setDerived((current) => ({ ...current, [index]: e.target.value })); }} /></>}
      </div>)}
      <p className="field-hint">Receipt interval: 1 record. {signingKey?.privateKeyPem ? 'Signed with the key loaded under Trust.' : 'No signing key loaded: a one-time key signs this list and is then discarded.'}</p>
    </div></details>
    {beforeSeal}
    <button id="manifest-seal" className="button primary" type="button" disabled={!files.length || busy} onClick={seal}>Seal the list</button>
    {phase === 'hashing' && <div className="seal-progress"><label htmlFor="manifest-seal-progress">Sealing {(progress?.index ?? 0) + 1} of {files.length} · {sizes}</label><progress id="manifest-seal-progress" max={Math.max(1, total)} value={doneBytes} aria-valuetext={sizes} /><button className="button secondary" type="button" onClick={() => controllerRef.current?.abort()}>Cancel</button></div>}
    {phase === 'sealing' && <p aria-hidden="true">Sealing…</p>}
    {message && <p className="field-hint" role="status">{message}</p>}
  </div></>;
}

function ItemNote({ note, showLanding }) {
  const { landing, derivedFrom, note: text } = parseNote(note);
  return <>{showLanding && landing && <span className="manifest-note">Reported landing time: {landing} (operator-entered, signed)</span>}{derivedFrom && <span className="manifest-note">Edited copy of: {derivedFrom} (operator-entered, signed)</span>}{text && <span className="manifest-note">Operator note: {text}</span>}</>;
}
// The list (manifest) half of Verify's files form. The sealed file, message and key come from the form in App;
// this holds the originals, the hashing and the result, and stays mounted so a running check survives navigation.
// preset: originals to check automatically once the bundle and message are in place (the "Try a sample" case).
// collapsed: put the inputs (head plus this component's own) behind one closed disclosure so the result leads.
function ManifestCheck({ bundleReport, sealed, text, fromLink, recordCheck, anchor, keyConflict, company, companyFingerprint, options, fieldError, onFieldError, trustHref, onTrust, onActiveChange, preset = null, collapsed = false, head = null }) {
  const [locals, setLocals] = useState([]);
  const [progress, setProgress] = useState(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [message, setMessage] = useState('');
  const controllerRef = useRef(null);
  const revisionRef = useRef(0);
  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => { onActiveChange(running); }, [running, onActiveChange]);
  useEffect(() => () => onActiveChange(false), [onActiveChange]);
  const clear = () => { revisionRef.current++; controllerRef.current?.abort(); setOutcome(null); setMessage(''); };
  const firstRender = useRef(true);
  useEffect(() => { if (firstRender.current) { firstRender.current = false; return; } clear(); }, [sealed, text, anchor, company]); // stale results go when an input changes
  const pinsVersion = usePinsVersion();
  const pinsRef = useRef(pinsVersion); pinsRef.current = pinsVersion;
  const reportFor = (trust, o, registry = null) => manifestReport({ sealedName: o.sealedName, trust, sources: SOURCES, keyFingerprint: o.fingerprint, head: o.head, sealedAt: o.sealedAt, proofReport: o.proofReport, caseLines: o.caseView ? caseReportLines(o.proofReport, o.caseView) : [], items: o.comparison.items, extras: o.comparison.extras, locals: o.locals, registry, applyRecord: __REGISTRY_URL__ ? recordCheck?.apply : null });
  const registryLine = __REGISTRY_URL__ ? useRegistryTimeField(outcome?.verified ? parseHandover(text).receipts : '', { fromLink }) : null; // eslint-disable-line react-hooks/rules-of-hooks -- a build-time constant
  // The registry row follows this device's outbox live (queued, then Registered), so the report is rebuilt with it.
  // Rebuilt with the share record too, so a report never says Verified under a lowered headline (AC-37).
  const report = useMemo(() => (outcome?.verified && (registryLine || recordCheck) ? reportFor(outcome.trust, outcome, registryLine) : outcome?.report), [outcome, registryLine?.value, registryLine?.basis, recordCheck]); // eslint-disable-line react-hooks/exhaustive-deps
  // A pin may change (here, on Trust or in another tab) while files hash or after the result shows. Each result
  // records the pins version its trust was read at; re-read it whenever that is older than the current version.
  useEffect(() => {
    if (!outcome?.verified || outcome.pinsVersion === pinsVersion) return undefined;
    let live = true;
    const seen = pinsVersion;
    (PILOT_AUTHORIZATION_ACCEPTED ? trustForProof(outcome.publicKey, text) : trustForKey(outcome.publicKey)).catch(() => ({ status: 'untrusted' })).then((trust) => {
      if (live) setOutcome((current) => current === outcome ? { ...current, trust, pinsVersion: seen, report: reportFor(trust, current) } : current);
    });
    return () => { live = false; };
  }, [pinsVersion, outcome]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // a pilot-signed Verified drops when its authorization ends, even on a page left open
    const delay = outcome?.verified ? pilotRecheckDelay(outcome.trust) : null;
    if (delay == null) return undefined;
    const timer = setTimeout(() => {
      trustForProof(outcome.publicKey, text).catch(() => ({ status: 'untrusted' })).then((trust) => setOutcome((current) => current === outcome ? { ...current, trust, report: reportFor(trust, current) } : current));
    }, delay);
    return () => clearTimeout(timer);
  }, [outcome]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async () => {
    const revision = ++revisionRef.current;
    const controller = new AbortController(); controllerRef.current = controller;
    setOutcome(null); setMessage('');
    if (keyConflict) { onFieldError(bundleReport ? 'check-file' : 'check-text', 'This message names more than one public key. Paste only the receipt message you received when the files were sealed.'); return; }
    setRunning(true);
    try {
      let key = anchor;
      if (PILOT_AUTHORIZATION_ACCEPTED) { // step 6, typed company key: as runProtectCheck
        const stated = parseHandover(text).publicKey;
        if (stated && key !== stated && pilotAccepted(await trustForProof(stated, text).catch(() => null), { companyKey: key })) key = stated;
        if (revision !== revisionRef.current) return;
      }
      const verified = await verifySealedManifest(sealed, text, key); // a weak key returns { verified: false, reason: WEAK_KEY_MESSAGE }
      if (revision !== revisionRef.current) return;
      if (!verified.verified) { setOutcome({ verified: false, reason: verified.reason, run: revision, focus: {} }); return; }
      const fingerprint = await fingerprintHex(verified.publicKey);
      if (companyFingerprint && fingerprint !== companyFingerprint) { // never falls back to another key; a compromised signer still reads compromised
        const trust = await (PILOT_AUTHORIZATION_ACCEPTED ? trustForProof(verified.publicKey, text) : trustForKey(verified.publicKey)).catch(() => ({ status: 'untrusted' }));
        if (!pilotAccepted(trust, { companyFingerprint })) { // a pilot of the chosen company (step 6) goes on to the files
          if (revision === revisionRef.current) setOutcome({ verified: false, mismatch: company, trust, run: revision, focus: {} });
          return;
        }
      }
      let proofReport;
      if (bundleReport) {
        try { proofReport = await readSignedReport(bundleReport, verified.manifest); }
        catch (cause) {
          if (revision === revisionRef.current) onFieldError('check-file', cause.message);
          return;
        }
      }
      const originals = proofReport ? { ...verified.manifest, items: verified.manifest.items.slice(0, -1) } : verified.manifest;
      const hashed = await hashAll(locals, controller.signal, setProgress);
      if (revision !== revisionRef.current) return;
      let comparison;
      try { comparison = pairFiles(originals, hashed); } catch (cause) { onFieldError('check-originals', cause.message); return; }
      const seenPins = pinsRef.current; // trust is read after hashing, so a pin changed meanwhile is never missed
      const trust = await (PILOT_AUTHORIZATION_ACCEPTED ? trustForProof(verified.publicKey, text) : trustForKey(verified.publicKey)).catch(() => ({ status: 'untrusted' }));
      if (revision !== revisionRef.current) return;
      const caseView = proofReport?.format === SUPPORT_FORMAT ? caseStatus(proofReport, comparison) : null; // runs only after the schema and originals checks
      const facts = { sealedName: sealed.name, fingerprint, head: verified.head, sealedAt: proofReport ? null : parseSealedLine(text), proofReport, caseView, comparison, locals: hashed, publicKey: verified.publicKey };
      setOutcome({ verified: true, run: revision, focus: {}, ...facts, manifest: verified.manifest, trust, pinsVersion: seenPins, report: reportFor(trust, facts), base: sealed.name.replace(/\.manifest\.fseal$|\.fseal$/, '') || 'hashwing-manifest' });
    } catch (cause) {
      if (revision !== revisionRef.current && cause?.name === 'AbortError') return;
      if (cause?.name === 'AbortError') setMessage('Cancelled');
      else onFieldError('check-originals', cause?.message || 'Something went wrong. Press Check files again.');
    } finally { if (controllerRef.current === controller) { controllerRef.current = null; setRunning(false); setProgress(null); } }
  };
  // The sample's originals load once its bundle and message are set, then the ordinary check runs on them.
  const presetDone = useRef(null);
  useEffect(() => { if (preset && sealed && text.trim() && presetDone.current !== preset) { presetDone.current = preset; setLocals(preset); } }, [preset, sealed, text]);
  const presetRun = useRef(null);
  useEffect(() => { if (preset && locals === preset && presetRun.current !== preset && !running) { presetRun.current = preset; void run(); } }, [locals, preset]); // eslint-disable-line react-hooks/exhaustive-deps
  const comparison = outcome?.verified ? outcome.comparison : null;
  const checked = outcome && (outcome.verified ? verdict({ signed: true, trust: outcome.trust, items: comparison.items, extras: comparison.extras }) : (outcome.mismatch ? verdict({ signed: true, trust: outcome.trust, company: { name: outcome.mismatch, matches: false } }) : verdict({ signed: false, reason: outcome.reason })));
  // AC-37: shown only once a share link's record has settled; it can only lower the result.
  const recordPending = __REGISTRY_URL__ && recordCheck?.pending;
  const applied = __REGISTRY_URL__ && checked && recordCheck?.apply ? recordCheck.apply(checked) : null;
  const result = recordPending ? null : applied ? applied.result : checked;
  const recordLines = applied ? [recordRow(applied.line)] : [];
  const downloads = outcome?.verified ? [
    ['Download text report', () => download(`${outcome.base}.check-report.txt`, report.text)],
    ['Download Markdown report', () => download(`${outcome.base}.check-report.md`, report.markdown, 'text/markdown;charset=utf-8')],
    ['Download JSON', () => download(`${outcome.base}.check-report.json`, report.json, 'application/json')],
    ['Download PDF', async () => { try { const { createIntegrityPdf } = await import('./report-pdf.mjs'); download(`${outcome.base}.check-report.pdf`, await createIntegrityPdf({ title: 'HashWing manifest check report', lines: report.pdfLines }), 'application/pdf'); } catch (cause) { setMessage(cause?.message || 'Could not create the PDF. Download the text report instead.'); } }],
  ] : [];
  const showLanding = comparison && new Set(comparison.items.map((entry) => parseNote(entry.note).landing || '')).size > 1;
  const rows = comparison ? [
    ...comparison.items.map((item) => {
      const local = item.local == null ? null : outcome.locals[item.local];
      return { key: `item-${item.id}`, name: item.name || `Item ${item.id} (sealed without a name)`, status: item.status, bytes: item.status === 'missing' ? null : item.bytes, sha256: item.sha256,
        note: <><ItemNote note={item.note} showLanding={showLanding} />{local && local.name !== item.name && <span className="manifest-note">Your file: {local.name}</span>}</>,
        extra: outcome.proofReport && item.status === 'missing' ? <span className="manifest-note">Request the sealed original for this item.</span> : item.status === 'bytes-differ' && (outcome.proofReport || result?.key !== 'differ') && <span className="manifest-note">{outcome.proofReport ? 'Request the exact sealed copy. An export or re-encode can change its bytes.' : BYTES_DIFFER.text}</span> }; // the Files differ verdict already says it
    }),
    ...comparison.extras.map((extra) => ({ key: `extra-${extra.local}`, name: extra.name, status: 'not-in-manifest', bytes: extra.bytes, sha256: extra.sha256 })),
  ] : [];
  const error = fieldError?.field === 'check-originals' ? fieldError.message : '';
  const checkButton = <>
    <button className="button primary" type="button" disabled={!sealed || !text.trim() || running} aria-describedby={!text.trim() ? 'check-why' : undefined} onClick={run}>Check files</button>
    {!text.trim() && <p id="check-why" className="field-hint">Paste the receipt message</p>}
  </>;
  const controls = <>
    {head}
    <label className="field-label" htmlFor="check-originals">Originals <span>(the files the list names)</span></label>
    <input id="check-originals" type="file" multiple disabled={running} aria-invalid={error ? 'true' : undefined} aria-describedby={`${error ? 'check-originals-error' : ''}${preset && locals === preset ? ' check-originals-sample' : ''}`.trim() || undefined} onChange={(e) => { clear(); onFieldError(null); setLocals([...(e.target.files || [])]); }} />
    {preset && locals === preset && <p id="check-originals-sample" className="field-hint">Sample originals: {preset.map((file) => file.name).join(', ')}</p>}
    {error && <p id="check-originals-error" className="field-hint field-error">{error}</p>}
    {options}
  </>;
  return <>
    {collapsed && !fieldError ? <details className="report-details sample-inputs" onKeyDown={closeDisclosure}><summary>Files in this sample <ChevronDown size={17} aria-hidden="true" /></summary><div className="manifest-options-body">{controls}{checkButton}</div></details> : <>{controls}{checkButton}</>}
    {progress && <FileProgressList files={locals} progress={progress} idPrefix="manifest-check" label="Files being checked" onCancel={() => controllerRef.current?.abort()} />}
    {progress && <p className="visually-hidden" role="status">Reading file {progress.index + 1} of {locals.length}</p>}
    {running && !progress && <p role="status">Checking the sealed list…</p>}
    {message && <p className="field-hint" role="status">{message}</p>}
    {__REGISTRY_URL__ && outcome && recordPending && <p className="field-hint" role="status">Checking the share link…</p>}
    {result && <div className="manifest-outcome"><VerdictBlock result={result} focusKey={outcome.focus} trustHref={trustHref} onTrust={onTrust} downloads={outcome.verified ? downloads : []}
      lines={outcome.mismatch ? [['Signature', 'Valid'], ['Trusted company', `Not signed by ${outcome.mismatch}'s key`], ...(TRUST_KIND[outcome.trust.status] === 'bad' ? [['Key trust', <TrustLine trust={outcome.trust} />]] : []), ...recordLines] : outcome.verified && outcome.caseView ? [['Case completeness', outcome.caseView.summary], ['File integrity', <span className="mono-values">{countsLine(comparison.items, comparison.extras)}</span>], ['Signer trust', <TrustLine trust={outcome.trust} />], ['Time source', timeSource({ proofReport: outcome.proofReport })], ...recordLines] : outcome.verified ? [...(outcome.proofReport ? [['Completeness', completenessLine(comparison.items, comparison.extras)]] : []), ['Signature', 'Valid'], [outcome.proofReport ? 'Signer trust' : 'Key trust', <TrustLine trust={outcome.trust} />], [outcome.proofReport ? 'File integrity' : 'Files', <span className="mono-values">{countsLine(comparison.items, comparison.extras)}</span>], ['Receipt coverage', 'All items covered'], ...(outcome.proofReport ? [['Time source', timeSource({ proofReport: outcome.proofReport })]] : []), ...(registryLine ? [['Registry', registryLine.value]] : []), ...recordLines] : [['Signature', 'Not valid'], ...recordLines]}>
      {outcome.verified && outcome.caseView && <>
        {/* A support case leads with its four results and the next request per artifact; the rest waits behind Details. */}
        <section className="support-status" aria-labelledby="support-status-title">
          <h3 id="support-status-title">By artifact</h3>
          <ul>{outcome.caseView.roles.map((role) => <li key={role.role} className={`support-${role.status}`}><strong>{role.label}:</strong> {role.text}{role.instruction && <span className="manifest-note">{role.instruction}</span>}</li>)}</ul>
          {outcome.caseView.inspection && <><p>{outcome.caseView.inspection.text}</p>
            {outcome.caseView.inspection.shown && outcome.caseView.inspection.findings.length > 0 && <ul aria-label="Inspection findings">{outcome.caseView.inspection.findings.map((f, i) => <li key={i}>{f.kind} at byte {f.offset}</li>)}</ul>}</>}
        </section>
        <details className="report-details case-details" onKeyDown={closeDisclosure}><summary>Details <ChevronDown size={17} aria-hidden="true" /></summary>
          <dl className="verdict-lines">
            <div><dt>Signature</dt><dd>Valid</dd></div>
            <div><dt>Receipt coverage</dt><dd>All items covered</dd></div>
            {registryLine && <div><dt>Registry</dt><dd>{registryLine.value}</dd></div>}
            <div><dt>Case ID</dt><dd>{outcome.proofReport.caseId}</dd></div>
            <div><dt>Case type</dt><dd>Inspection support</dd></div>
            <div><dt>Software build · operator reported</dt><dd>{outcome.proofReport.softwareBuild}</dd></div>
            <div><dt>Observed behavior · operator reported</dt><dd>{outcome.proofReport.observedBehavior}</dd></div>
          </dl>
          <TimeFields fields={report.fields} />
          <CompareTable rows={rows} label="Files compared with the list" />
          {comparison.items.some((item) => item.status === 'missing' && !item.name) && <p className="field-hint">Files sealed without a name can only match or be missing.</p>}
        </details>
      </>}
      {outcome.verified && !outcome.caseView && <>
        {outcome.proofReport && <dl className="verdict-lines">
          <div><dt>Case ID</dt><dd>{outcome.proofReport.caseId}</dd></div>
        </dl>}
        <TimeFields fields={report.fields} />
        <CompareTable rows={rows} label="Files compared with the list" />
        {comparison.items.some((item) => item.status === 'missing' && !item.name) && <p className="field-hint">Files sealed without a name can only match or be missing.</p>}
      </>}
    </VerdictBlock></div>}
  </>;
}

// A tab restored (after a discard) with the sessionStorage of a profile that logged out meanwhile starts logged out.
if (dropRevokedLocalSession() && __REGISTRY_URL__) registryLogout();
createRoot(document.getElementById('root')).render(<App />);
