// Real HTTP routes/controllers/config/JWT middleware; database and SMS stay isolated.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const express = require('express');

delete process.env.TEST_OTP_ENABLED;
process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'otp-http-access-test-only';
process.env.REFRESH_TOKEN_SECRET = 'otp-http-refresh-test-only';
process.env.EXPIRES_IN = '5m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '10m';

const users = new Map();
let providerCalls = 0;
const prisma = { user: {
  findUnique: async ({ where }) => users.get(where.phoneNumber) ?? null,
  findFirst: async ({ where }) => [...users.values()].find(user =>
    where.id ? user.id === where.id : user.phoneNumber === where.phoneNumber) ?? null,
  upsert: async ({ where, update, create }) => {
    const user = users.get(where.phoneNumber);
    if (user) return Object.assign(user, update);
    const created = { id: where.phoneNumber, status: 'ACTIVE', banned: false,
      role: null, profileCompleted: false, ...create };
    users.set(where.phoneNumber, created);
    return created;
  },
  updateMany: async ({ where, data }) => {
    const user = users.get(where.id);
    if (!user || user.status !== where.status || user.banned !== where.banned ||
        user.otp !== where.otp || !(user.otpExpiresAt > where.otpExpiresAt.gt)) return { count: 0 };
    Object.assign(user, data);
    return { count: 1 };
  },
  update: async ({ where, data }) => Object.assign(users.get(where.phoneNumber), data),
}, oTPSystem: { findFirst: async () => ({ WhatsApp: true, SMS: false }) } };

const originalLoad = Module._load;
Module._load = function (request, parent, main) {
  const defaultExport = value => ({ __esModule: true, default: value });
  if (request.endsWith('/shared/prisma')) return defaultExport(prisma);
  if (request === 'dotenv') return defaultExport({ config: () => ({ parsed: {} }) });
  if (request === 'bcrypt') return defaultExport({});
  if (request.endsWith('/emailSender/emailSender')) return defaultExport(async () => {});
  if (request === 'twilio') return defaultExport(() => {
    providerCalls++;
    throw new Error('No SMS provider configured in client testing');
  });
  return originalLoad.call(this, request, parent, main);
};
let config, routes, auth;
try {
  config = require('../src/config').default;
  routes = require('../src/app/modules/Auth/auth.routes').AuthRoutes;
  auth = require('../src/app/middlewares/auth').default;
} finally { Module._load = originalLoad; }

const app = express();
app.use(express.json());
app.use('/auth', routes);
app.get('/test/patient', auth('PATIENT'), (req, res) =>
  res.json({ id: req.user.id, role: req.user.role }));
app.use((error, req, res, next) =>
  res.status(error.statusCode || 500).json({ success: false, message: error.message }));

let server, baseUrl;
before(async () => {
  assert.equal(process.env.TEST_OTP_ENABLED, undefined);
  assert.equal(config.env, 'production');
  assert.equal(config.testOtp.enabled, true);
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
beforeEach(() => { users.clear(); config.testOtp.enabled = true; providerCalls = 0; });

async function post(path, body) {
  const response = await fetch(baseUrl + '/auth/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test('default config: APK requests OTP, logs in with 123456, accesses patient route and refreshes token', async () => {
  const phoneNumber = '+218900000001';
  users.set(phoneNumber, { id: phoneNumber, phoneNumber, role: 'PATIENT',
    status: 'ACTIVE', banned: false, profileCompleted: true });
  const sent = await post('send-otp', { phoneNumber, otpSender: 'whatsapp' });
  assert.equal(sent.status, 200); assert.equal(sent.body.success, true);
  assert.equal(sent.body.data.channel, 'test');
  const login = await post('verify-otp', { phoneNumber, otp: '123456', fcmToken: 'apk-device' });
  assert.equal(login.status, 200); assert.equal(login.body.success, true);
  const session = login.body.data;
  assert.equal(session.profileCompleted, true); assert.equal(session.role, 'PATIENT');
  const patient = await fetch(baseUrl + '/test/patient', {
    headers: { Authorization: session.accessToken },
  });
  assert.equal(patient.status, 200);
  assert.equal((await patient.json()).id, phoneNumber);
  const refreshed = await fetch(baseUrl + '/auth/refresh-token', {
    headers: { Authorization: session.refreshToken },
  });
  assert.equal(refreshed.status, 200);
  assert((await refreshed.json()).data.accessToken);
  assert.equal(users.get(phoneNumber).fcmToken, 'apk-device');
  assert.equal(providerCalls, 0);
});

test('new numbers and resend work with no SMS credentials and preserve profile setup response', async () => {
  for (const phoneNumber of ['+21690000001', '+201000000001', '+8801700000001']) {
    assert.equal((await post('send-otp', { phoneNumber, otpSender: 'sms' })).status, 200);
    assert.equal((await post('send-otp', { phoneNumber, otpSender: 'sms' })).status, 200);
    const result = await post('verify-otp', { phoneNumber, otp: '123456' });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.profileCompleted, false);
    assert.equal(result.body.data.role, null);
  }
  assert.equal(providerCalls, 0);
});

test('HTTP rejects wrong, expired and reused codes; banned users remain blocked', async () => {
  const phoneNumber = '+218900000001';
  await post('send-otp', { phoneNumber });
  assert.equal((await post('verify-otp', { phoneNumber, otp: '999999' })).status, 400);
  users.get(phoneNumber).otpExpiresAt = new Date(Date.now() - 1);
  assert.equal((await post('verify-otp', { phoneNumber, otp: '123456' })).status, 400);
  await post('send-otp', { phoneNumber });
  assert.equal((await post('verify-otp', { phoneNumber, otp: '123456' })).status, 200);
  assert.equal((await post('verify-otp', { phoneNumber, otp: '123456' })).status, 400);
  users.get(phoneNumber).banned = true;
  assert.equal((await post('send-otp', { phoneNumber })).status, 400);
  assert.equal((await post('verify-otp', { phoneNumber, otp: '123456' })).status, 403);
});

test('explicit disable does not accept 123456, even if a test challenge already exists', async () => {
  const phoneNumber = '+218900000001';
  await post('send-otp', { phoneNumber });
  config.testOtp.enabled = false;
  assert.equal((await post('verify-otp', { phoneNumber, otp: '123456' })).status, 400);
  assert.equal(providerCalls, 1);
});
