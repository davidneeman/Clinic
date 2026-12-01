// A deposit for a first treatment (BOOKING_MODE "transfer"): the client transfers only the deposit
// (100 ₪ as the site comes) and pays the rest at the session; David approves it like the others.
// While he offers one, a number not in his client list books a first treatment, and a number in
// it books any other way (one session, the card, or a session from a card).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createWorker } from '../worker/index.js';
import { hashCode } from '../worker/passkeys.js';
import { fakeD1 } from './support/fake-d1.js';

const config = JSON.parse(fs.readFileSync(new URL('../config/site.json', import.meta.url), 'utf8'));
const silent = { info() {}, error() {}, warn() {} };

function setup() {
  const env = { DB: fakeD1(), BOOKING_MODE: 'transfer' };
  const worker = createWorker({ config, clock: () => new Date('2026-10-01T05:00:00Z'), log: silent });
  env.DB.raw.prepare("INSERT INTO admins (name, handle) VALUES ('דוד', 'h1')").run();
  const ready = hashCode('session-token').then((h) =>
    env.DB.raw.prepare('INSERT INTO sessions (id_hash, admin_id, expires_at) VALUES (?, 1, ?)').run(h, '2026-12-01T00:00:00.000Z'),
  );
  const call = async (path, { method = 'GET', body, admin = false } = {}) => {
    await ready;
    const res = await worker.fetch(
      new Request(`https://clinic.example${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(admin ? { Cookie: '__Host-admin=session-token' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      { waitUntil() {} },
    );
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const book = (o = {}) =>
    call('/api/bookings', {
      method: 'POST',
      body: { serviceId: 'stress', date: '2026-10-04', time: '12:30', name: 'נועה כהן', phone: '050-123-4567', consent: true, lang: 'he', plan: 'deposit', ...o },
    });
  const list = async () => (await call('/api/admin/bookings?scope=upcoming', { admin: true })).body.bookings;
  const byRef = async (ref) => (await list()).find((b) => b.ref === ref);
  const approve = async (ref) => call(`/api/admin/bookings/${(await byRef(ref)).id}/approve`, { method: 'POST', body: {}, admin: true });
  const savePrices = (prices) => call('/api/admin/content', { method: 'PUT', body: { prices }, admin: true });
  return { env, call, book, list, byRef, approve, savePrices };
}

test('the site comes with a 100 ₪ deposit, given to the booking page with the other prices', async () => {
  assert.equal(config.prices.deposit.price, 100);
  const { call } = setup();
  assert.deepEqual((await call('/api/config')).body.prices.deposit, { price: 100 });
  assert.equal((await call('/api/admin/content', { admin: true })).body.defaults.prices.deposit, 100);
});

test('a first treatment: only the deposit now, held until David approves, and nothing on any card', async () => {
  const { book, byRef, approve, call } = setup();
  const r = await book();
  assert.equal(r.status, 201);
  assert.equal(r.body.booking.plan, 'deposit');
  assert.equal(r.body.booking.price, 100, 'the amount to transfer now');
  assert.equal(r.body.transfer.phone, '058-434-4047');
  const row = await byRef(r.body.booking.ref);
  assert.equal(row.status, 'pending');
  assert.equal(row.plan, 'deposit');
  assert.equal(row.known_client, false, 'a new number');
  const approved = await approve(r.body.booking.ref);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.booking.status, 'confirmed');
  assert.equal(approved.body.cardLeft, null, 'nothing on a card');
  const clients = (await call('/api/admin/clients', { admin: true })).body.clients;
  assert.equal(clients.length, 1);
  assert.equal(clients[0].card_left, 0);
  // Cancelled later: nothing goes back on any card either.
  const cancelled = await call(`/api/admin/bookings/${approved.body.booking.id}/cancel`, { method: 'POST', body: {}, admin: true });
  assert.equal(cancelled.body.cardLeft, null);
});

test('a new number books a first treatment: any other way is refused, saying why', async () => {
  const { book } = setup();
  for (const plan of ['single', 'pack', 'card']) {
    const r = await book({ plan });
    assert.equal(r.status, 400, plan);
    assert.equal(r.body.error, 'first_treatment', `${plan}: the page then offers only the first treatment`);
    assert.deepEqual(r.body.fields, ['plan']);
  }
  const ok = await book({ plan: 'deposit' });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.booking.price, 100);
});

test('a number in his list books any other way: a first treatment is refused, saying why', async () => {
  const { book, approve, byRef } = setup();
  const first = await book({ time: '12:30' });
  await approve(first.body.booking.ref); // now in his list
  // The same number however it's typed.
  for (const phone of ['050-123-4567', '+972 50 123 4567', '0501234567']) {
    const r = await book({ time: '14:00', phone });
    assert.equal(r.status, 400, phone);
    assert.equal(r.body.error, 'returning_client');
    assert.deepEqual(r.body.fields, ['plan']);
  }
  const single = await book({ time: '14:00', plan: 'single' });
  assert.equal(single.status, 201);
  assert.equal(single.body.booking.price, 350);
  // "I have a card" without a card: refused, saying why (a new card instead, or one session).
  const card = await book({ time: '15:30', plan: 'card' });
  assert.equal(card.status, 400);
  assert.equal(card.body.error, 'no_card');
  assert.equal((await book({ time: '15:30', plan: 'pack' })).status, 201);
  assert.equal((await byRef(single.body.booking.ref)).known_client, undefined, '(a mark only for a first treatment)');
  // A number still waiting for its first approval is still new.
  const other = await book({ time: '17:00', phone: '052-765-4321', plan: 'single' });
  assert.equal(other.body.error, 'first_treatment');
});

test('the booking page asks as the number is typed: known or not, numbers only, limited like the forms', async () => {
  const { env, call, book, approve } = setup();
  const ask = (phone) => call('/api/bookings/first-treatment', { method: 'POST', body: { phone } });
  assert.deepEqual((await ask('050-123-4567')).body, { known: false, card: false });
  await approve((await book()).body.booking.ref);
  assert.deepEqual((await ask('+972-50-1234567')).body, { known: true, card: false });
  assert.equal((await ask('hello')).status, 400);
  assert.equal((await call('/api/bookings/first-treatment', { method: 'POST', body: {} })).status, 400);
  // As many tries as the booking form, then "later".
  let tries = 0;
  env.FORMS_LIMIT = { limit: async ({ key }) => ({ success: !key.endsWith('first-treatment') || ++tries <= 5 }) };
  for (let i = 0; i < 5; i++) assert.equal((await ask(`050-000-000${i}`)).status, 200);
  assert.equal((await ask('050-000-0009')).status, 429);
});

test('without a deposit (0 in the prices), any number books any way, as before', async () => {
  const { book, savePrices } = setup();
  assert.equal((await savePrices({ session: 350, packSessions: 4, pack: 1200, deposit: 0 })).status, 200);
  assert.equal((await book({ plan: 'single' })).status, 201);
  assert.equal((await book({ plan: 'pack', time: '14:00' })).status, 201);
});

test('his deposit: set with the prices; 0 turns the choice off; never more than a session', async () => {
  const { book, savePrices, call } = setup();
  const prices = { session: 350, packSessions: 4, pack: 1200 };
  assert.equal((await savePrices({ ...prices, deposit: 150 })).status, 200);
  assert.deepEqual((await call('/api/config')).body.prices.deposit, { price: 150 });
  assert.equal((await book()).body.booking.price, 150);
  // Off: the choice is refused.
  assert.equal((await savePrices({ ...prices, deposit: 0 })).status, 200);
  const off = await book({ time: '14:00' });
  assert.equal(off.status, 400);
  assert.deepEqual(off.body.fields, ['plan']);
  // A deposit can't be more than the session, nor a non-number.
  assert.deepEqual((await savePrices({ ...prices, deposit: 400 })).body.fields, ['prices.deposit']);
  assert.deepEqual((await savePrices({ ...prices, deposit: 'מאה' })).body.fields, ['prices.deposit']);
  assert.deepEqual((await savePrices({ ...prices, deposit: -5 })).body.fields, ['prices.deposit']);
  // As much as the session: no point in a deposit, so it isn't offered.
  assert.equal((await savePrices({ ...prices, deposit: 350 })).status, 200);
  assert.equal((await book({ time: '15:30' })).status, 400);
  // Prices saved without one (before there was a deposit): the site's own 100.
  assert.equal((await savePrices(prices)).status, 200);
  assert.deepEqual((await call('/api/config')).body.prices.deposit, { price: 100 });
  assert.equal((await book({ time: '17:00', phone: '052-765-4321' })).body.booking.price, 100, '(another new number: the first one has a booking waiting)');
  // And back to the original prices.
  assert.equal((await savePrices(null)).status, 200);
  assert.deepEqual((await call('/api/config')).body.prices.deposit, { price: 100 });
});

test('edge cases: a booking already waiting is the first treatment; cancelled, the number is new again', async () => {
  const { book, call, byRef } = setup();
  const first = await book({ time: '12:30' }); // a first treatment, waiting for David
  assert.equal(first.status, 201);
  // The same person books another session before David approved the first: not a first treatment.
  const second = await book({ time: '15:30', phone: '+972 50 123 4567' });
  assert.equal(second.body.error, 'returning_client');
  const single = await book({ time: '15:30', plan: 'single', phone: '00972-50-123-4567' });
  assert.equal(single.status, 201);
  // David cancels both: no booking left, not in his list, so the next one is a first treatment.
  for (const ref of [first.body.booking.ref, single.body.booking.ref]) {
    const id = (await byRef(ref)).id;
    assert.equal((await call(`/api/admin/bookings/${id}/cancel`, { method: 'POST', body: {}, admin: true })).status, 200);
  }
  assert.equal((await book({ time: '17:00', plan: 'single' })).body.error, 'first_treatment');
  assert.equal((await book({ time: '17:00' })).status, 201);
});

test('edge cases: the number however it is typed (+972, 00972, +972 0…); the check only where it decides anything', async () => {
  const { env, call, book, approve } = setup();
  await approve((await book()).body.booking.ref);
  for (const phone of ['00972501234567', '+972 050 123 4567', '(050) 123-4567', '050 1234567']) {
    assert.deepEqual((await call('/api/bookings/first-treatment', { method: 'POST', body: { phone } })).body, { known: true, card: false }, phone);
    assert.equal((await book({ time: '14:00', phone })).body.error, 'returning_client', phone);
  }
  // Booking another way (WhatsApp, Grow, or straight in): no such check at all.
  for (const mode of ['whatsapp', 'online']) {
    env.BOOKING_MODE = mode;
    assert.equal((await call('/api/bookings/first-treatment', { method: 'POST', body: { phone: '0501234567' } })).status, 404, mode);
  }
});

test('"I have a card": only with sessions left; the booking page is told yes or no, never how many', async () => {
  const { call, book, approve, byRef } = setup();
  const ask = async (phone = '050-123-4567') => (await call('/api/bookings/first-treatment', { method: 'POST', body: { phone } })).body;
  await approve((await book({ time: '12:30' })).body.booking.ref); // a client now, no card yet
  assert.deepEqual(await ask(), { known: true, card: false });
  assert.equal((await book({ time: '14:00', plan: 'card' })).body.error, 'no_card');
  // A new card waiting for David: its other 3 sessions can already be booked from it.
  const pack = await book({ time: '14:00', plan: 'pack' });
  assert.equal(pack.status, 201);
  assert.deepEqual(await ask(), { known: true, card: true });
  const refs = [];
  for (const [date, time] of [['2026-10-04', '15:30'], ['2026-10-04', '17:00'], ['2026-10-05', '08:00']]) {
    const r = await book({ date, time, plan: 'card' });
    assert.equal(r.status, 201, time);
    refs.push(r.body.booking.ref);
  }
  // All 3 taken by bookings still waiting: none left for a fourth, approved or not.
  assert.deepEqual(await ask(), { known: true, card: false });
  assert.equal((await book({ date: '2026-10-05', time: '10:00', plan: 'card' })).body.error, 'no_card');
  await approve(pack.body.booking.ref);
  assert.equal((await book({ date: '2026-10-05', time: '10:00', plan: 'card' })).body.error, 'no_card', 'the same once the card is approved');
  for (const ref of refs) await approve(ref);
  assert.equal((await call('/api/admin/clients', { admin: true })).body.clients[0].card_left, 0);
  // David cancels one from the card: the session goes back, and can be booked again.
  const id = (await byRef(refs[0])).id;
  assert.equal((await call(`/api/admin/bookings/${id}/cancel`, { method: 'POST', body: {}, admin: true })).body.cardLeft, 1);
  assert.deepEqual(await ask('+972 50 123 4567'), { known: true, card: true });
  assert.equal((await book({ time: '15:30', plan: 'card' })).status, 201, 'in the time that was freed');
  // Someone else's number: no card.
  assert.deepEqual(await ask('052-765-4321'), { known: false, card: false });
});
