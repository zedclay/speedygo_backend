// Rehearsal-only journey for mandatory pickup/delivery codes. Runs on the host
// against speedygo_handoff_rehearsal through isolated backends
// (previous release :3911, candidate :3912). Never prints code values: only
// lengths, booleans, HTTP statuses and error codes.
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const DB = 'speedygo_handoff_rehearsal';
const OLD = 'http://127.0.0.1:3911/api/v1';
const NEW = 'http://127.0.0.1:3912/api/v1';
const NEW_REDIS_DB = '8';
const A = {
  customer: '01a27964-fb22-7dd9-936e-ec7130ee1add',
  merchantOwner: '01a2717a-bd4d-7708-9510-a95e2198480e',
  driver: '01a26697-2887-74b7-af74-59e168167ab8',
  admin: '01a0b9ad-4fc7-7cfe-acbc-010bb4d1bfb9',
};
const DRIVER_PROFILE = '01a26697-67b9-766c-b019-89af2b3101fe';
const MERCHANT = '01a2717b-cda1-773d-85c0-7996958c6cec';
const ADDRESS = '01a27b14-6370-77a8-a12f-932a9152067a';
const PRODUCT = '01a27ae2-66f3-7227-abda-9026e52511a9';
const HERE = { latitude: 35.2178, longitude: -0.6105, accuracyMeters: 10 };
const STATE_FILE = '/root/handoff/state.json';

const secret = readFileSync('/etc/speedygo/backend.env', 'utf8')
  .split('\n')
  .find((l) => l.startsWith('JWT_ACCESS_SECRET='))
  .slice('JWT_ACCESS_SECRET='.length)
  .replace(/^["']|["']$/g, '');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const info = (msg) => console.log(`info  ${msg}`);

function psql(sql) {
  return execFileSync('sudo', ['-u', 'postgres', 'psql', '-d', DB, '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  }).trim();
}
function redis(...args) {
  return execFileSync('redis-cli', ['-n', NEW_REDIS_DB, ...args], { encoding: 'utf8' }).trim();
}

const sessions = [];
function mint(accountId, audience) {
  const sid = randomUUID();
  psql(`INSERT INTO sessions (id, account_id, refresh_token_hash, expires_at, auth_audience, created_at)
        VALUES ('${sid}', '${accountId}', 'handoff-journey-${sid}', now() + interval '2 hours', '${audience}', now())`);
  sessions.push(sid);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ sid, typ: 'access', sub: accountId, iat: now, exp: now + 3600 });
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

async function api(base, method, path, token, body) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  const data = json && json.data !== undefined ? json.data : json;
  const code = json?.code ?? json?.error?.code ?? null;
  return { status: res.status, json, data, code, text };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brief = (r) => `HTTP ${r.status}${r.code ? ' ' + r.code : ''}`;
const loadState = () => {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
};
const saveState = (s) => writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

const tok = {};
function tokens() {
  tok.cust ??= mint(A.customer, 'CUSTOMER');
  tok.mer ??= mint(A.merchantOwner, 'MERCHANT');
  tok.drv ??= mint(A.driver, 'DRIVER');
  tok.adm ??= mint(A.admin, 'ADMIN');
  return tok;
}

async function createReadyCodOrder(base, label) {
  const { cust, mer } = tokens();
  await api(base, 'DELETE', '/customer/cart', cust);
  const add = await api(base, 'POST', '/customer/cart/items', cust, { productId: PRODUCT, quantity: 1 });
  if (add.status >= 300) throw new Error(`cart add ${brief(add)}`);
  const pv = await api(base, 'POST', '/customer/checkout/preview', cust, { addressId: ADDRESS });
  if (pv.status >= 300) throw new Error(`preview ${brief(pv)}`);
  const p = pv.data;
  const created = await api(base, 'POST', '/customer/orders', cust, {
    addressId: ADDRESS,
    paymentMethod: 'COD',
    expectedMerchandiseSubtotalMinor: Number(p.merchandiseSubtotalMinor ?? p.totals?.merchandiseSubtotalMinor),
    expectedDeliveryFeeMinor: Number(p.deliveryFeeMinor ?? p.totals?.deliveryFeeMinor),
    expectedCustomerTotalMinor: Number(p.customerTotalMinor ?? p.totals?.customerTotalMinor),
  });
  check(`${label}: COD order created`, created.status === 201, brief(created));
  const id = created.data?.id;
  for (const [step, b] of [['accept', { preparationMinutes: 10 }], ['start-preparation', {}], ['mark-ready', {}]]) {
    const r = await api(base, 'POST', `/merchant/${MERCHANT}/orders/${id}/${step}`, mer, b);
    if (r.status >= 300) check(`${label}: merchant ${step}`, false, brief(r));
  }
  const ref = psql(`select order_reference from orders where id='${id}'`);
  info(`${label}: order ${ref}`);
  return { id, ref };
}

async function assignAndAccept(base, id, label) {
  const { drv, adm } = tokens();
  await api(base, 'POST', '/driver/location', drv, HERE);
  await api(base, 'POST', '/driver/availability/go-online', drv, {});
  let deliveryId = '';
  for (let i = 0; i < 10 && !deliveryId; i++) {
    deliveryId = psql(`select id from deliveries where order_id='${id}'`);
    if (!deliveryId) await sleep(1000);
  }
  const as = await api(base, 'POST', `/admin/orders/${id}/assign-offer`, adm, { driverId: DRIVER_PROFILE, reason: 'handoff rehearsal' });
  if (as.status >= 300) check(`${label}: admin assign-offer`, false, brief(as));
  let offer = null;
  for (let i = 0; i < 20 && !offer; i++) {
    const o = await api(base, 'GET', '/driver/assignments/current-offer', drv);
    const v = o.data?.offer ?? o.data;
    if (v?.assignmentId && psql(`select delivery_id from driver_assignments where id='${v.assignmentId}'`) === deliveryId) offer = v;
    else await sleep(1500);
  }
  if (!offer) {
    check(`${label}: driver offer received`, false);
    return null;
  }
  const acc = await api(base, 'POST', `/driver/assignments/${offer.assignmentId}/accept`, drv, {});
  check(`${label}: driver accepted`, acc.status < 300, brief(acc));
  return { deliveryId, assignmentId: offer.assignmentId };
}

async function current(base) {
  const r = await api(base, 'GET', '/driver/deliveries/current', tokens().drv);
  return r.data?.delivery ?? r.data;
}
async function act(base, action) {
  if (action.startsWith('arrive')) await api(base, 'POST', '/driver/location', tokens().drv, HERE);
  return api(base, 'POST', `/driver/deliveries/current/${action}`, tokens().drv, {});
}
async function confirmPickup(base, code) {
  const cv = await current(base);
  const body = code === undefined ? {} : { pickupCode: code, assignmentId: cv.assignmentId, assignmentVersion: cv.assignmentVersion ?? 1 };
  return api(base, 'POST', '/driver/deliveries/current/confirm-pickup', tokens().drv, body);
}
async function completeDelivery(base, code) {
  const cv = await current(base);
  const body = code === undefined ? {} : { deliveryCode: code, assignmentId: cv.assignmentId, assignmentVersion: cv.assignmentVersion ?? 1 };
  return api(base, 'POST', '/driver/deliveries/current/complete-delivery', tokens().drv, body);
}
async function merchantCode(base, id) {
  const r = await api(base, 'GET', `/merchant/${MERCHANT}/orders/${id}/delivery/pickup-handoff`, tokens().mer);
  return { r, code: r.data?.pickupCode };
}
async function customerCode(base, id) {
  const r = await api(base, 'GET', `/customer/orders/${id}/delivery/proof`, tokens().cust);
  return { r, code: r.data?.deliveryCode };
}
const otherCode = (code) => String((Number(code) + 1) % 10000).padStart(4, '0');
const deliveryStatus = (deliveryId) => psql(`select status from deliveries where id='${deliveryId}'`);
const flag = (deliveryId) => psql(`select handoff_proof_required from deliveries where id='${deliveryId}'`);
const pickupRows = (deliveryId) => psql(`select count(*) from delivery_pickup_handoffs where delivery_id='${deliveryId}'`);
const seenCodes = new Set();
const remember = (c) => c && seenCodes.add(String(c));

async function collectCod(base) {
  const cv = await current(base);
  const r = await api(base, 'POST', '/driver/deliveries/current/collect-cod', tokens().drv, {
    collectedAmountMinor: Number(cv.expectedCodAmountMinor),
  });
  return { r, amount: cv.expectedCodAmountMinor };
}

function financialOutcome(id, deliveryId, label) {
  const row = psql(`select o.status, p.status, c.status, c.collected_amount_minor = c.expected_amount_minor,
      (select count(*) from driver_earnings e where e.delivery_id='${deliveryId}')
    from orders o join payments p on p.order_id=o.id left join cod_collections c on c.order_id=o.id where o.id='${id}'`);
  check(`${label}: order COMPLETED, COD payment SUCCEEDED, collection COLLECTED at expected amount, one earning`, row === 'COMPLETED\tSUCCEEDED\tCOLLECTED\tt\t1', row.replace(/\t/g, '/'));
}

// --- Phase 1 (previous release, before migration): orders in progress at rollout.
async function legacySetup() {
  const L1 = await createReadyCodOrder(OLD, 'legacy L1');
  const a = await assignAndAccept(OLD, L1.id, 'legacy L1');
  if (!a) return;
  const s1 = await act(OLD, 'start-to-pickup');
  const s2 = await act(OLD, 'arrive-pickup');
  check('legacy L1: previous release reaches AT_PICKUP', s1.status < 300 && s2.status < 300 && deliveryStatus(a.deliveryId) === 'AT_PICKUP', `${s1.status}/${s2.status}`);
  check('legacy L1: previous release issued no pickup code automatically', pickupRows(a.deliveryId) === '0');
  saveState({ L1: { ...L1, ...a } });
}

// --- Phase 2 (after migration, candidate): legacy policy for in-progress orders.
async function legacyFinish() {
  const { L1 } = loadState();
  check('legacy L1: flag is false after migration (legacy)', flag(L1.deliveryId) === 'f');
  const cv = await current(NEW);
  check('legacy L1: candidate reports handoffProofRequired=false', cv?.handoffProofRequired === false, String(cv?.handoffProofRequired));
  const conf = await confirmPickup(NEW, undefined);
  check('legacy L1: pickup without code still allowed (no code was issued)', conf.status < 300, brief(conf));
  check('legacy L1: candidate issued no pickup code', pickupRows(L1.deliveryId) === '0');
  const proofRow = psql(`select count(*) from delivery_proofs where delivery_id='${L1.deliveryId}' and delivery_pin_hash is not null`);
  check('legacy L1: candidate issued no delivery code automatically', proofRow === '0' && redis('exists', `dp:${L1.deliveryId}`) === '0');
  await act(NEW, 'start-delivery');
  const ac = await act(NEW, 'arrive-customer');
  check('legacy L1: arrive-customer', ac.status < 300, brief(ac));
  const cv2 = await current(NEW);
  check('legacy L1: deliveryProofRequired=false for driver', cv2?.deliveryProofRequired === false);
  const cod = await collectCod(NEW);
  check('legacy L1: COD collected', cod.r.status < 300, brief(cod.r));
  const done = await completeDelivery(NEW, undefined);
  check('legacy L1: completed without delivery code (legacy)', done.status < 300, brief(done));
  financialOutcome(L1.id, L1.deliveryId, 'legacy L1');
}

// --- Phase 3: required journey with the distributed Driver vc8 request shape.
async function requiredVc8() {
  const N1 = await createReadyCodOrder(NEW, 'N1');
  const a = await assignAndAccept(NEW, N1.id, 'N1');
  if (!a) return;
  check('N1: new delivery has handoff_proof_required=true', flag(a.deliveryId) === 't');
  const early = await merchantCode(NEW, N1.id);
  check('N1: merchant cannot read a pickup code before arrival', early.r.status >= 400, brief(early.r));
  check('N1: no pickup code before arrival', pickupRows(a.deliveryId) === '0');

  // vc8: one tap with a typed placeholder runs start → arrive → confirm.
  const s1 = await act(NEW, 'start-to-pickup');
  const s2 = await act(NEW, 'arrive-pickup');
  check('N1: start-to-pickup + arrive-pickup', s1.status < 300 && s2.status < 300, `${s1.status}/${s2.status}`);
  const issued = psql(`select count(*), bool_and(created_by_account_id is null), bool_and(status='PENDING') from delivery_pickup_handoffs where delivery_id='${a.deliveryId}' and assignment_id='${a.assignmentId}'`);
  check('N1: pickup code issued by the system at arrival, before any merchant read', issued === '1\tt\tt', issued.replace(/\t/g, '/'));
  const drvView = await current(NEW);
  check('N1: driver view exposes no code value', !/pickupCode|deliveryCode|codeHash|codeSealed/.test(JSON.stringify(drvView)) && drvView?.handoffProofRequired === true);
  const placeholder = await confirmPickup(NEW, '0000');
  const placeholderMatched = placeholder.status < 300;
  check('N1 vc8: placeholder code blocked, recoverable', placeholderMatched || (placeholder.code === 'PICKUP_HANDOFF_CODE_INVALID' && deliveryStatus(a.deliveryId) === 'AT_PICKUP'), brief(placeholder));
  if (placeholderMatched) {
    info('N1: placeholder happened to equal the issued code (1 in 10000); pickup path continues');
  } else {
    const noBody = await confirmPickup(NEW, undefined);
    check('N1: pickup without code blocked', noBody.code === 'PICKUP_HANDOFF_CODE_INVALID' && deliveryStatus(a.deliveryId) === 'AT_PICKUP', brief(noBody));
    const m = await merchantCode(NEW, N1.id);
    remember(m.code);
    check('N1: merchant (vc4 shape) reads the issued code at AT_PICKUP', m.r.status === 200 && /^\d{4}$/.test(m.code ?? '') && m.r.data?.attemptsRemaining === 4, `${brief(m.r)} len=${String(m.code ?? '').length} attemptsRemaining=${m.r.data?.attemptsRemaining}`);
    const again = psql(`select count(*) from delivery_pickup_handoffs where delivery_id='${a.deliveryId}'`);
    check('N1: merchant read did not issue another code', again === '1', again);
    const ok = await confirmPickup(NEW, m.code);
    check('N1: correct pickup code accepted', ok.status < 300 && deliveryStatus(a.deliveryId) === 'PICKED_UP', brief(ok));
  }
  const pin = psql(`select count(*) from delivery_proofs where delivery_id='${a.deliveryId}' and delivery_pin_hash is not null and verified_at is null`);
  check('N1: delivery code issued at pickup, before any customer read', pin === '1' && redis('exists', `dp:${a.deliveryId}`) === '1');
  const sd = await act(NEW, 'start-delivery');
  const ac = await act(NEW, 'arrive-customer');
  check('N1: start-delivery + arrive-customer', sd.status < 300 && ac.status < 300, `${sd.status}/${ac.status}`);
  const cv = await current(NEW);
  check('N1: driver told a delivery code is required', cv?.deliveryProofRequired === true);

  // Access: codes only for their owner.
  const drvOnMerchant = await api(NEW, 'GET', `/merchant/${MERCHANT}/orders/${N1.id}/delivery/pickup-handoff`, tokens().drv);
  const drvOnCustomer = await api(NEW, 'GET', `/customer/orders/${N1.id}/delivery/proof`, tokens().drv);
  const custOnMerchant = await api(NEW, 'GET', `/merchant/${MERCHANT}/orders/${N1.id}/delivery/pickup-handoff`, tokens().cust);
  const merOnCustomer = await api(NEW, 'GET', `/customer/orders/${N1.id}/delivery/proof`, tokens().mer);
  check('access: driver cannot read the pickup or delivery code; customer cannot read pickup; merchant cannot read delivery',
    [drvOnMerchant, drvOnCustomer, custOnMerchant, merOnCustomer].every((r) => r.status >= 400 && !/"(pickupCode|deliveryCode)"/.test(r.text)),
    [drvOnMerchant, drvOnCustomer, custOnMerchant, merOnCustomer].map((r) => r.status).join('/'));

  const missing = await completeDelivery(NEW, undefined);
  check('N1: completion without code blocked', missing.code === 'DELIVERY_PROOF_REQUIRED' && deliveryStatus(a.deliveryId) === 'ARRIVED_CUSTOMER', brief(missing));
  const c = await customerCode(NEW, N1.id);
  remember(c.code);
  check('N1: customer (vc5 shape) reads the already-issued code', c.r.status === 200 && /^\d{4}$/.test(c.code ?? ''), `${brief(c.r)} len=${String(c.code ?? '').length}`);
  const wrong = await completeDelivery(NEW, otherCode(c.code));
  check('N1: wrong delivery code blocked', wrong.code === 'DELIVERY_PROOF_CODE_INVALID' && deliveryStatus(a.deliveryId) === 'ARRIVED_CUSTOMER', brief(wrong));
  // COD rule unchanged: the code does not settle cash.
  const beforeCod = await completeDelivery(NEW, c.code);
  check('N1 COD: correct code before cash collection still blocked by the COD gate', beforeCod.code === 'DRIVER_DELIVERY_COD_COMPLETION_NOT_READY', brief(beforeCod));
  check('N1 COD: payment still PENDING after the code was accepted', psql(`select status from payments where order_id='${N1.id}'`) === 'PENDING');
  const cod = await collectCod(NEW);
  check('N1 COD: cash collected at expected amount', cod.r.status < 300, `${brief(cod.r)} amountMinor=${cod.amount}`);
  const done = await completeDelivery(NEW, c.code);
  check('N1: completion after COD (code already verified for this assignment)', done.status < 300 && deliveryStatus(a.deliveryId) === 'DELIVERED', brief(done));
  financialOutcome(N1.id, a.deliveryId, 'N1');
  saveState({ ...loadState(), N1: { ...N1, ...a } });
}

// --- Phase 4: expiry, regeneration and attempt limits (Driver vc10 request shape).
async function expiryRegenLock() {
  const N2 = await createReadyCodOrder(NEW, 'N2');
  const a = await assignAndAccept(NEW, N2.id, 'N2');
  if (!a) return;
  await act(NEW, 'start-to-pickup');
  const arr = await act(NEW, 'arrive-pickup');
  check('N2 vc10: arrival confirmed without a code', arr.status < 300 && deliveryStatus(a.deliveryId) === 'AT_PICKUP', brief(arr));
  let m = await merchantCode(NEW, N2.id);
  remember(m.code);
  psql(`update delivery_pickup_handoffs set expires_at = now() - interval '1 minute' where delivery_id='${a.deliveryId}' and status='PENDING'`);
  const exp = await confirmPickup(NEW, m.code);
  check('N2 pickup: correct but expired code blocked', exp.code === 'PICKUP_HANDOFF_EXPIRED' && deliveryStatus(a.deliveryId) === 'AT_PICKUP', brief(exp));
  const exp2 = await confirmPickup(NEW, m.code);
  check('N2 pickup: still expired, no silent re-issue', exp2.code === 'PICKUP_HANDOFF_EXPIRED' && pickupRows(a.deliveryId) === '1', brief(exp2));
  const old = m.code;
  const regen = await api(NEW, 'POST', `/merchant/${MERCHANT}/orders/${N2.id}/delivery/pickup-handoff/regenerate`, tokens().mer, {});
  m = { r: regen, code: regen.data?.pickupCode };
  remember(m.code);
  check('N2 pickup: merchant regenerates', regen.status < 300 && /^\d{4}$/.test(m.code ?? ''), brief(regen));
  if (old !== m.code) {
    const stale = await confirmPickup(NEW, old);
    check('N2 pickup: previous code rejected after regeneration', stale.code === 'PICKUP_HANDOFF_CODE_INVALID', brief(stale));
  } else info('N2: regenerated code equals the expired one by chance; stale-code check skipped');
  let last = null;
  for (let i = 0; i < 5; i++) last = await confirmPickup(NEW, otherCode(m.code));
  check('N2 pickup: attempt limit locks the code', last.code === 'PICKUP_HANDOFF_LOCKED', brief(last));
  const lockedCorrect = await confirmPickup(NEW, m.code);
  check('N2 pickup: correct code refused while locked', lockedCorrect.code === 'PICKUP_HANDOFF_LOCKED' && deliveryStatus(a.deliveryId) === 'AT_PICKUP', brief(lockedCorrect));
  const regen2 = await api(NEW, 'POST', `/merchant/${MERCHANT}/orders/${N2.id}/delivery/pickup-handoff/regenerate`, tokens().mer, {});
  remember(regen2.data?.pickupCode);
  const okPickup = await confirmPickup(NEW, regen2.data?.pickupCode);
  check('N2 pickup: new code after lock accepted', okPickup.status < 300 && deliveryStatus(a.deliveryId) === 'PICKED_UP', brief(okPickup));

  await act(NEW, 'start-delivery');
  await act(NEW, 'arrive-customer');
  let c = await customerCode(NEW, N2.id);
  remember(c.code);
  const meta = JSON.parse(redis('get', `dp:${a.deliveryId}`));
  meta.expiresAt = new Date(Date.now() - 60_000).toISOString();
  redis('set', `dp:${a.deliveryId}`, JSON.stringify(meta), 'PX', '600000');
  const dexp = await completeDelivery(NEW, c.code);
  check('N2 delivery: correct but expired code blocked', dexp.code === 'DELIVERY_PROOF_EXPIRED' && deliveryStatus(a.deliveryId) === 'ARRIVED_CUSTOMER', brief(dexp));
  const dexp2 = await completeDelivery(NEW, c.code);
  check('N2 delivery: still expired, no silent re-issue for the driver', dexp2.code === 'DELIVERY_PROOF_EXPIRED', brief(dexp2));
  let regen3 = await api(NEW, 'POST', `/customer/orders/${N2.id}/delivery/proof/regenerate`, tokens().cust, {});
  remember(regen3.data?.deliveryCode);
  check('N2 delivery: customer regenerates', regen3.status < 300 && /^\d{4}$/.test(regen3.data?.deliveryCode ?? ''), brief(regen3));
  redis('del', `dp:${a.deliveryId}`);
  const lapsed = await completeDelivery(NEW, regen3.data?.deliveryCode);
  check('N2 delivery: code whose state lapsed is reported expired', lapsed.code === 'DELIVERY_PROOF_EXPIRED', brief(lapsed));
  regen3 = await api(NEW, 'POST', `/customer/orders/${N2.id}/delivery/proof/regenerate`, tokens().cust, {});
  c = { r: regen3, code: regen3.data?.deliveryCode };
  remember(c.code);
  let dl = null;
  for (let i = 0; i < 5; i++) dl = await completeDelivery(NEW, otherCode(c.code));
  check('N2 delivery: attempt limit locks the code', dl.code === 'DELIVERY_PROOF_LOCKED', brief(dl));
  const dlc = await completeDelivery(NEW, c.code);
  check('N2 delivery: correct code refused while locked', dlc.code === 'DELIVERY_PROOF_LOCKED' && deliveryStatus(a.deliveryId) === 'ARRIVED_CUSTOMER', brief(dlc));
  const regen4 = await api(NEW, 'POST', `/customer/orders/${N2.id}/delivery/proof/regenerate`, tokens().cust, {});
  remember(regen4.data?.deliveryCode);
  const cod = await collectCod(NEW);
  check('N2 COD: cash collected', cod.r.status < 300, brief(cod.r));
  const done = await completeDelivery(NEW, regen4.data?.deliveryCode);
  check('N2 delivery: new code after lock completes the delivery', done.status < 300 && deliveryStatus(a.deliveryId) === 'DELIVERED', brief(done));
  financialOutcome(N2.id, a.deliveryId, 'N2');
}

// --- Phase 5 (previous release on the migrated schema): rollback compatibility.
async function rollback() {
  const R1 = await createReadyCodOrder(OLD, 'rollback R1');
  const a = await assignAndAccept(OLD, R1.id, 'rollback R1');
  if (!a) return;
  check('rollback R1: previous release writes legacy deliveries (DB default false)', flag(a.deliveryId) === 'f');
  await act(OLD, 'start-to-pickup');
  await act(OLD, 'arrive-pickup');
  const m = await merchantCode(OLD, R1.id);
  remember(m.code);
  const ok = await confirmPickup(OLD, m.code);
  check('rollback R1: previous release pickup with merchant code', ok.status < 300, brief(ok));
  await act(OLD, 'start-delivery');
  await act(OLD, 'arrive-customer');
  const c = await customerCode(OLD, R1.id);
  remember(c.code);
  const cod = await collectCod(OLD);
  check('rollback R1: COD collected', cod.r.status < 300, brief(cod.r));
  const done = await completeDelivery(OLD, c.code);
  check('rollback R1: previous release completes on migrated schema', done.status < 300, brief(done));
  financialOutcome(R1.id, a.deliveryId, 'rollback R1');
}

// --- In-flight rollback: required deliveries caught mid-journey when the backend is rolled back.
async function inflightPickupSetup() {
  const I1 = await createReadyCodOrder(NEW, 'in-flight I1');
  const a = await assignAndAccept(NEW, I1.id, 'in-flight I1');
  if (!a) return;
  await act(NEW, 'start-to-pickup');
  await act(NEW, 'arrive-pickup');
  check('in-flight I1: required delivery at AT_PICKUP with a system-issued pickup code', flag(a.deliveryId) === 't' && deliveryStatus(a.deliveryId) === 'AT_PICKUP' && pickupRows(a.deliveryId) === '1');
  saveState({ ...loadState(), I1: { ...I1, ...a } });
}

async function inflightPickupFinish() {
  const { I1 } = loadState();
  check('in-flight I1: flag still true after rollback', flag(I1.deliveryId) === 't');
  const none = await confirmPickup(OLD, undefined);
  check('in-flight I1: rolled-back release still blocks pickup without the issued code', none.status === 409, brief(none));
  const m = await merchantCode(OLD, I1.id);
  remember(m.code);
  check('in-flight I1: merchant reads the code issued before rollback (no new code)', m.r.status === 200 && pickupRows(I1.deliveryId) === '1', `${brief(m.r)} len=${String(m.code ?? '').length}`);
  const ok = await confirmPickup(OLD, m.code);
  check('in-flight I1: pickup with that code on the rolled-back release', ok.status < 300, brief(ok));
  await act(OLD, 'start-delivery');
  await act(OLD, 'arrive-customer');
  const cod = await collectCod(OLD);
  check('in-flight I1: COD collected', cod.r.status < 300, brief(cod.r));
  const done = await completeDelivery(OLD, undefined);
  check('in-flight I1: no delivery code was issued, so the rolled-back release completes without one (documented)', done.status < 300, brief(done));
  financialOutcome(I1.id, I1.deliveryId, 'in-flight I1');
}

async function inflightDeliverySetup() {
  const I2 = await createReadyCodOrder(NEW, 'in-flight I2');
  const a = await assignAndAccept(NEW, I2.id, 'in-flight I2');
  if (!a) return;
  await act(NEW, 'start-to-pickup');
  await act(NEW, 'arrive-pickup');
  const m = await merchantCode(NEW, I2.id);
  remember(m.code);
  const ok = await confirmPickup(NEW, m.code);
  const proof = psql(`select (delivery_pin_hash is not null)::text from delivery_proofs where delivery_id='${a.deliveryId}'`);
  check('in-flight I2: required delivery PICKED_UP with a system-issued delivery code', ok.status < 300 && deliveryStatus(a.deliveryId) === 'PICKED_UP' && proof === 'true', `${brief(ok)} proof=${proof}`);
  saveState({ ...loadState(), I2: { ...I2, ...a } });
}

async function inflightDeliveryFinish() {
  const { I2 } = loadState();
  await act(OLD, 'start-delivery');
  await act(OLD, 'arrive-customer');
  const cod = await collectCod(OLD);
  check('in-flight I2: COD collected on the rolled-back release', cod.r.status < 300, brief(cod.r));
  const none = await completeDelivery(OLD, undefined);
  check('in-flight I2: rolled-back release still blocks completion without the issued code', none.status === 409, brief(none));
  const c = await customerCode(OLD, I2.id);
  remember(c.code);
  check('in-flight I2: customer reads the code issued before rollback', c.r.status === 200, `${brief(c.r)} len=${String(c.code ?? '').length}`);
  const done = await completeDelivery(OLD, c.code);
  check('in-flight I2: completion with that code on the rolled-back release', done.status < 300, brief(done));
  financialOutcome(I2.id, I2.deliveryId, 'in-flight I2');
}

function codesAbsentFromJournal(unit) {
  const log = execFileSync('journalctl', ['-u', unit, '--no-pager', '-o', 'cat'], { encoding: 'utf8' });
  const keyed = /"?(pickupCode|deliveryCode)"?\s*[:=]\s*"?\d{4}/.test(log);
  const literal = [...seenCodes].filter((c) => new RegExp(`(code|Code|pin|PIN)[^\\n]{0,20}\\b${c}\\b`).test(log)).length;
  check(`${unit}: no code values in service log`, !keyed && literal === 0, `lines=${log.split('\n').length}`);
}

async function main() {
  const mode = process.argv[2];
  if (mode === 'legacy-setup') await legacySetup();
  if (mode === 'legacy-finish') await legacyFinish();
  if (mode === 'required') await requiredVc8();
  if (mode === 'expiry') await expiryRegenLock();
  if (mode === 'rollback') await rollback();
  if (mode === 'inflight-pickup-setup') await inflightPickupSetup();
  if (mode === 'inflight-pickup-finish') await inflightPickupFinish();
  if (mode === 'inflight-delivery-setup') await inflightDeliverySetup();
  if (mode === 'inflight-delivery-finish') await inflightDeliveryFinish();
  const onOld = ['legacy-setup', 'rollback', 'inflight-pickup-finish', 'inflight-delivery-finish'].includes(mode);
  codesAbsentFromJournal(onOld ? 'sg-handoff-old' : 'sg-handoff-new');
}

try {
  await main();
} catch (e) {
  check('script error', false, String(e?.message ?? e).replace(/\b\d{4}\b/g, '####'));
} finally {
  if (sessions.length) psql(`UPDATE sessions SET revoked_at = now() WHERE id IN (${sessions.map((s) => `'${s}'`).join(',')})`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`SUMMARY ${results.length - failed}/${results.length} passed`);
}
