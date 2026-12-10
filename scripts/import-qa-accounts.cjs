const { randomBytes } = require('node:crypto');
require('dotenv').config();
const bcrypt = require('bcrypt');
const { Prisma, PrismaClient } = require('@prisma/client');

const accounts = [{"label":"patient","role":"PATIENT","tier":null,"email":"patient+d1a19b@salama.example.test","phoneNumber":"+2189287507070"},{"label":"doctor","role":"DOCTOR","tier":null,"email":"doctor+d1a19b@salama.example.test","phoneNumber":"+2189287527451"},{"label":"clinic","role":"CLINIC","tier":null,"email":"clinic+d1a19b@salama.example.test","phoneNumber":"+2189287535232"},{"label":"receptionist","role":"MANAGER","tier":null,"email":"receptionist+d1a19b@salama.example.test","phoneNumber":"+2189287540723"},{"label":"super-admin","role":"ADMIN","tier":"SUPER_ADMIN","email":"super-admin+d1a19b@salama.example.test","phoneNumber":"+2189287550304"},{"label":"operations","role":"ADMIN","tier":"OPERATIONS","email":"operations+d1a19b@salama.example.test","phoneNumber":"+2189287559265"},{"label":"finance","role":"ADMIN","tier":"FINANCE","email":"finance+d1a19b@salama.example.test","phoneNumber":"+2189287564456"},{"label":"support","role":"ADMIN","tier":"SUPPORT","email":"support+d1a19b@salama.example.test","phoneNumber":"+2189287569407"},{"label":"read-only","role":"ADMIN","tier":"READ_ONLY","email":"read-only+d1a19b@salama.example.test","phoneNumber":"+2189287573578"}];
const apply = process.argv[2] === '--apply';
const database = new URL(process.env.DATABASE_URL);
if (database.hostname !== '72.61.101.124' || database.port !== '5432' || database.pathname !== '/salama') {
  throw new Error('Unexpected database target. Check DATABASE_URL.');
}

const db = new PrismaClient();

async function checkConflicts(tx) {
  const conflicts = await tx.user.findMany({
    where: {
      OR: accounts.flatMap(account => [
        { email: { equals: account.email, mode: 'insensitive' } },
        { phoneNumber: account.phoneNumber },
      ]),
    },
    select: { email: true, phoneNumber: true, role: true },
  });
  if (conflicts.length) {
    console.table(conflicts);
    throw new Error('An email or phone is already in use. Import cancelled.');
  }
}

async function run() {
  console.log('Database target: ' + database.host + database.pathname);
  await checkConflicts(db);
  if (!apply) {
    console.table(accounts);
    console.log('Dry run successful. Use --apply to create the accounts.');
    return;
  }

  const credentials = await Promise.all(accounts.map(async account => {
    const password = account.role === 'PATIENT' ? null : 'Qa!' + randomBytes(21).toString('base64url');
    return { ...account, password, hash: password ? await bcrypt.hash(password, 12) : null };
  }));

  await db.$transaction(async tx => {
    await checkConflicts(tx);
    let clinicId;
    for (const account of credentials) {
      const user = await tx.user.create({
        data: {
          email: account.email,
          phoneNumber: account.phoneNumber,
          password: account.hash,
          fullName: 'QA ' + account.label,
          role: account.role,
          adminTier: account.tier ?? null,
          status: 'ACTIVE',
          country: 'LIBYA',
          profileCompleted: true,
          ...(account.role === 'PATIENT' ? { patient: { create: {} } } : {}),
          ...(account.role === 'DOCTOR' ? { doctor: { create: {} } } : {}),
          ...(account.role === 'CLINIC' ? { clinic: { create: { clinicName: 'QA Clinic', isVisible: false } } } : {}),
          ...(account.role === 'MANAGER' ? { manager: { create: { clinicId } } } : {}),
        },
        include: { clinic: { select: { id: true } } },
      });
      if (user.clinic) clinicId = user.clinic.id;
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  console.table(credentials.map(({ hash, ...account }) => account));
  console.log('Patient uses the production phone OTP flow.');
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
