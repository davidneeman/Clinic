// David's clients from before the site, many at once (POST /api/admin/clients/import), and the
// panel's reading of a pasted list or a contacts file (public/js/client-list.js). With them in the
// list, they book as returning clients: not a first treatment.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createWorker } from '../worker/index.js';
import { hashCode } from '../worker/passkeys.js';
import { fakeD1 } from './support/fake-d1.js';
import { asLines, parseClients, phoneDigits } from '../public/js/client-list.js';

const config = JSON.parse(fs.readFileSync(new URL('../config/site.json', import.meta.url), 'utf8'));
const silent = { info() {}, error() {}, warn() {} };

function setup() {
  const env = { DB: fakeD1(), BOOKING_MODE: 'transfer' };
  const worker = createWorker({ config, clock: () => new Date('2026-10-01T05:00:00Z'), log: silent });
  env.DB.raw.prepare("INSERT INTO admins (name, handle) VALUES ('דוד', 'h1')").run();
  const ready = hashCode('session-token').then((h) =>
    env.DB.raw.prepare('INSERT INTO sessions (id_hash, admin_id, expires_at) VALUES (?, 1, ?)').run(h, '2026-12-01T00:00:00.000Z'),
  );
  const call = async (path, { method = 'GET', body, admin = true } = {}) => {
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
  const importing = (clients, o = {}) => call('/api/admin/clients/import', { method: 'POST', body: { clients }, ...o });
  const clients = async () => (await call('/api/admin/clients')).body.clients;
  return { env, call, importing, clients };
}

test('many clients at once: the new ones are added, a number already in the list stays as it is', async () => {
  const { call, importing, clients } = setup();
  const added = await call('/api/admin/clients', { method: 'POST', body: { name: 'Avi Cohen', phone: '052-7654321', notes: 'מעדיף בוקר', cardLeft: 3 } });
  assert.equal(added.status, 201);

  const r = await importing([
    { name: 'דנה כהן', phone: '050-123-4567' },
    { name: 'יוסי לוי', phone: '+972 54 111 2222', email: 'yossi@example.com' },
    { name: 'Avi C.', phone: '0527654321' }, // already in the list
    { name: 'דנה שוב', phone: '0501234567' }, // twice in this list
    { name: 'X', phone: '0509990000' }, // no real name
    { name: 'No number', phone: '12' },
    { name: 'Bad email', phone: '0508887777', email: 'not-an-email' },
  ]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { added: 3, already: 2, invalid: 2 });

  const list = await clients();
  const byPhone = Object.fromEntries(list.map((c) => [c.phone, c]));
  assert.equal(list.length, 4);
  assert.equal(byPhone['0501234567'].name, 'דנה כהן', 'the first of a number twice in the list');
  assert.equal(byPhone['0541112222'].email, 'yossi@example.com');
  assert.equal(byPhone['0508887777'].email, null, 'a wrong email is left out, the client is still added');
  // The client who was there keeps everything he wrote about them.
  const avi = (await call(`/api/admin/clients/${byPhone['0527654321'].id}`)).body.client;
  assert.equal(avi.name, 'Avi Cohen');
  assert.equal(avi.notes, 'מעדיף בוקר');
  assert.equal(avi.card_left, 3);

  // Adding the same list again adds nobody.
  assert.deepEqual((await importing([{ name: 'דנה כהן', phone: '050-123-4567' }])).body, { added: 0, already: 1, invalid: 0 });
});

test('an imported client books like a returning one: not a first treatment', async () => {
  const { call, importing } = setup();
  await importing([{ name: 'נועה כהן', phone: '050-123-4567' }]);
  const book = (phone, time, plan) =>
    call('/api/bookings', {
      method: 'POST',
      admin: false,
      body: { serviceId: 'stress', date: '2026-10-04', time, name: 'נועה', phone, consent: true, lang: 'he', plan },
    });
  assert.equal((await book('+972-50-1234567', '12:30', 'deposit')).body.error, 'returning_client');
  assert.equal((await book('+972-50-1234567', '12:30', 'single')).status, 201);
  // Someone who isn't in it: the first treatment only.
  assert.equal((await book('052-0000000', '15:00', 'single')).body.error, 'first_treatment');
  assert.equal((await book('052-0000000', '15:00', 'deposit')).status, 201);
});

test('adding clients at once: only signed in, a list of 1 to 2000, as JSON from the site', async () => {
  const { importing, clients } = setup();
  assert.equal((await importing([{ name: 'דנה', phone: '0501234567' }], { admin: false })).status, 401);
  assert.equal((await importing([])).status, 400);
  assert.equal((await importing('דנה 0501234567')).status, 400);
  const many = Array.from({ length: 2000 }, (_, i) => ({ name: `לקוח ${i}`, phone: `05${String(10_000_000 + i).padStart(8, '0')}` }));
  assert.equal((await importing([...many, { name: 'one more', phone: '0599999999' }])).status, 400);
  const r = await importing(many);
  assert.equal(r.status, 200, 'a long list in one request (one query, whatever its length)');
  assert.equal(r.body.added, 2000);
  assert.equal((await clients()).length, 300, '(the list shows the latest 300; search finds the rest)');
});

// ---------------------------------------------------------------------------
// Reading the list in the panel
// ---------------------------------------------------------------------------

test('a pasted list: a name and a number on each line, in any order, with or without commas', () => {
  const r = parseClients(
    [
      'שם,טלפון',
      'דנה כהן 050-1234567',
      'יוסי לוי, 052-7654321, yossi@example.com',
      '+972 54 111 2222 מיכל',
      '"Cohen, Avi",03-1234567,2024-01-05',
      '\tשרה\t(050) 555-4444\t',
      'רק שם',
      '0501234567 דנה שוב',
      '1234567890',
      '',
    ].join('\r\n'),
  );
  assert.deepEqual(r.clients, [
    { name: 'דנה כהן', phone: '0501234567', email: '' },
    { name: 'יוסי לוי', phone: '0527654321', email: 'yossi@example.com' },
    { name: 'מיכל', phone: '0541112222', email: '' },
    { name: 'Cohen Avi', phone: '031234567', email: '' },
    { name: 'שרה', phone: '0505554444', email: '' },
  ]);
  assert.equal(r.repeated, 1, 'the same number twice: once');
  assert.deepEqual(
    r.skipped.map((s) => [s.line, s.why]),
    [
      ['שם,טלפון', 'noPhone'],
      ['רק שם', 'noPhone'],
      ['1234567890', 'noName'],
    ],
  );
});

test('a contacts file from a phone: the name, and the mobile number first; Hebrew from older Androids too', () => {
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:כהן;רותי;;;',
    'FN:רותי כהן',
    'TEL;type=HOME:03-5551234',
    'item1.TEL;type=CELL;type=VOICE:+972-50-999-8888',
    'EMAIL;type=INTERNET:ruti@example.com',
    'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD=',
    ' AAAA==',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:2.1',
    'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=D7=9C=D7=95=D7=99;=D7=A9=D7=99=',
    '=D7=A8=D7=94',
    'TEL;CELL:0528887777',
    'END:VCARD',
    'BEGIN:VCARD',
    'FN:Long',
    '  Name',
    'TEL:054-3332222',
    'END:VCARD',
    'BEGIN:VCARD',
    'FN:No Phone',
    'END:VCARD',
  ].join('\r\n');
  const r = parseClients(vcf);
  assert.deepEqual(r.clients, [
    { name: 'רותי כהן', phone: '0509998888', email: 'ruti@example.com' },
    { name: 'שירה לוי', phone: '0528887777', email: '' },
    { name: 'Long Name', phone: '0543332222', email: '' },
  ]);
  assert.deepEqual(r.skipped, [{ line: 'No Phone', why: 'noPhone' }]);
  // Shown as lines he can read and change, which read back the same.
  assert.deepEqual(parseClients(asLines(r.clients)).clients, r.clients);
});

test('phone numbers as the client list keeps them', () => {
  assert.equal(phoneDigits('+972-50-123-4567'), '0501234567');
  assert.equal(phoneDigits('00972501234567'), '0501234567');
  assert.equal(phoneDigits('+972 050 123 4567'), '0501234567');
  assert.equal(phoneDigits('(03) 123-4567'), '031234567');
  assert.equal(phoneDigits('+1 212 555 0100'), '12125550100');
});

test('a list copied from WhatsApp or Excel: the invisible direction marks, and numbers that lost their 0', () => {
  const r = parseClients(['‎+972 50-123-4567‎ ‫דנה כהן‬', 'יוסי לוי,527654321', 'משה 35551234', '﻿John 2125550100'].join('\n'));
  assert.deepEqual(r.clients, [
    { name: 'דנה כהן', phone: '0501234567', email: '' },
    { name: 'יוסי לוי', phone: '0527654321', email: '' },
    { name: 'משה', phone: '035551234', email: '' },
    { name: 'John', phone: '2125550100', email: '' },
  ]);
  // Odd things sent to the server are counted, not stored.
  assert.equal(phoneDigits('00972 50 123 4567'), '0501234567');
});

test('adding clients at once: odd entries are counted as wrong, never stored', async () => {
  const { importing, clients } = setup();
  const r = await importing([null, 'דנה 0501234567', { name: 5, phone: 501234567 }, { name: 'דנה', phone: { x: 1 } }, { name: '‎‏', phone: '0501234567' }, { name: 'שרה', phone: '0507654321' }]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { added: 1, already: 0, invalid: 5 });
  assert.deepEqual((await clients()).map((c) => c.name), ['שרה']);
});
