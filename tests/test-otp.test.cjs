const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const jwt = require('jsonwebtoken');

const config = { env: 'test', testOtp: { enabled: true }, twilio: {}, jwt: {
  jwt_secret: 'otp-regression-access', expires_in: '5m',
  refresh_token_secret: 'otp-regression-refresh', refresh_token_expires_in: '10m',
} };
const users = new Map();
let providerSends = 0, providerChecks = 0, providerClients = 0, approved = false;
const prisma = { user: {
  findUnique: async ({ where }) => users.get(where.phoneNumber) ?? null,
  upsert: async ({ where, update, create }) => {
    let user = users.get(where.phoneNumber);
    if (user) Object.assign(user, update);
    else {
      user = { id: where.phoneNumber, status: 'ACTIVE', banned: false,
        role: null, profileCompleted: false, ...create };
      users.set(where.phoneNumber, user);
    }
    return { ...user };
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
  if (/(?:^|\/)config$/.test(request)) return defaultExport(config);
  if (request === 'bcrypt') return defaultExport({});
  if (request === '@prisma/client') return {};
  if (request.endsWith('/helpars/referralles')) return { generateReferralCode: () => 'TEST-REF' };
  if (request.endsWith('/emailSender/emailSender')) return defaultExport(async () => {});
  if (request === 'twilio') return defaultExport(() => {
    providerClients++;
    return { verify: { v2: { services: () => ({
      verifications: { create: async () => { providerSends++; return { status: 'pending' }; } },
      verificationChecks: { create: async () => {
        providerChecks++; return { status: approved ? 'approved' : 'pending' };
      } },
    }) } } };
  });
  return originalLoad.call(this, request, parent, main);
};
let service;
try { service = require('../src/app/modules/Auth/auth.service').AuthServices; }
finally { Module._load = originalLoad; }

beforeEach(() => {
  users.clear();
  config.env = 'test'; config.testOtp = { enabled: true };
  providerSends = 0; providerChecks = 0; approved = false;
});

test('all valid test phone numbers can request 123456 and receive normal login tokens without Twilio', async () => {
  for (const phone of ['+218900000001', '+21690000001', '+201000000001', '+8801700000001']) {
    const started = Date.now();
    assert.equal((await service.sendOTP(phone)).channel, 'test');
    const user = users.get(phone);
    assert.equal(user.otp, '123456');
    assert(user.otpExpiresAt.getTime() >= started + 299000);
    assert(user.otpExpiresAt.getTime() <= Date.now() + 300000);
    const result = await service.verifyUserByOTP(phone, '123456', 'device-token');
    assert.equal(jwt.verify(result.accessToken, config.jwt.jwt_secret).phoneNumber, phone);
    assert.equal(jwt.verify(result.refreshToken, config.jwt.refresh_token_secret).phoneNumber, phone);
    assert.equal(result.profileCompleted, false);
    assert.equal(user.fcmToken, 'device-token');
    assert.equal(user.otp, null);
  }
  assert.equal(providerSends, 0); assert.equal(providerChecks, 0);
  assert.equal(providerClients, 0);
});

test('existing patient role and completed profile are preserved for the APK routing', async () => {
  const phone = '+218900000001';
  users.set(phone, { id: phone, phoneNumber: phone, role: 'PATIENT', status: 'ACTIVE',
    banned: false, profileCompleted: true });
  await service.sendOTP(phone);
  const result = await service.verifyUserByOTP(phone, '123456');
  assert.equal(result.role, 'PATIENT'); assert.equal(result.profileCompleted, true);
});

test('test OTP rejects wrong, expired, missing and already-used challenges; resend creates a fresh challenge', async () => {
  const phone = '+218900000001';
  await assert.rejects(service.verifyUserByOTP(phone, '123456'), /User not found/);
  await service.sendOTP(phone);
  await assert.rejects(service.verifyUserByOTP(phone, '654321'), /Invalid or expired/);
  users.get(phone).otpExpiresAt = new Date(Date.now() - 1);
  await assert.rejects(service.verifyUserByOTP(phone, '123456'), /Invalid or expired/);
  await service.sendOTP(phone);
  await service.verifyUserByOTP(phone, '123456');
  await assert.rejects(service.verifyUserByOTP(phone, '123456'), /Invalid or expired/);
  await service.sendOTP(phone);
  await service.verifyUserByOTP(phone, '123456');
  assert.equal(providerChecks, 0);
});

test('concurrent verification consumes a test challenge only once', async () => {
  const phone = '+218900000001';
  await service.sendOTP(phone);
  const results = await Promise.allSettled([
    service.verifyUserByOTP(phone, '123456'), service.verifyUserByOTP(phone, '123456'),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
});

test('banned and suspended accounts cannot request or verify test OTP', async () => {
  for (const patch of [{ banned: true }, { status: 'SUSPENDED' }]) {
    const phone = '+218900000001';
    await service.sendOTP(phone);
    Object.assign(users.get(phone), patch);
    await assert.rejects(service.sendOTP(phone), /banned/);
    await assert.rejects(service.verifyUserByOTP(phone, '123456'), /inactive or banned/);
    users.clear();
  }
});

test('explicitly disabled or missing test configuration requires provider approval in every environment', async () => {
  for (const [env, testOtp] of [
    ['test', { enabled: false }], ['development', undefined], ['production', { enabled: false }],
    [undefined, { enabled: false }], ['staging', { enabled: false }],
  ]) {
    const phone = '+218900000001';
    config.env = env; config.testOtp = testOtp;
    assert.equal((await service.sendOTP(phone)).channel, 'whatsapp');
    // A stored legacy/test challenge never bypasses real verification.
    Object.assign(users.get(phone), { otp: '123456', otpExpiresAt: new Date(Date.now() + 60000) });
    approved = false;
    await assert.rejects(service.verifyUserByOTP(phone, '123456'), /Invalid or expired/);
    approved = true;
    assert((await service.verifyUserByOTP(phone, '654321')).accessToken);
  }
  assert.equal(providerSends, 5); assert.equal(providerChecks, 10);
});

test('enabled test OTP works regardless of NODE_ENV, including production and unset', async () => {
  for (const env of ['production', 'development', 'test', 'staging', undefined]) {
    config.env = env;
    const phone = '+218900000001';
    assert.equal((await service.sendOTP(phone)).channel, 'test');
    assert((await service.verifyUserByOTP(phone, '123456')).accessToken);
  }
  assert.equal(providerSends, 0); assert.equal(providerChecks, 0);
});

test('development test mode works and invalid phone numbers are still rejected', async () => {
  config.env = 'development';
  assert.equal((await service.sendOTP('+218900000001')).channel, 'test');
  await service.verifyUserByOTP('+218900000001', '123456');
  for (const phone of [undefined, '', '1234567890', '+invalid']) {
    await assert.rejects(service.sendOTP(phone), error => error.statusCode === 400);
  }
});
