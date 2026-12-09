import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { PrismaClient } from '@prisma/client';

// Load monorepo root .env if DATABASE_URL is not already in process.env
function loadRootEnvIfNeeded(): void {
  if (process.env.DATABASE_URL) return;
  const candidates = [
    path.resolve(__dirname, '../../.env'),
    path.resolve(__dirname, '../../../../.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
    if (process.env.DATABASE_URL) break;
  }
}

loadRootEnvIfNeeded();
const prisma = new PrismaClient();

function normalizeSearchKey(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCsvLines(filePath: string): string[][] {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .slice(1)
    .map((line) => line.split(',').map((cell) => cell.trim()));
}

async function seedCities() {
  const dataDir = path.join(__dirname, 'data');
  const provincesRows = parseCsvLines(path.join(dataDir, 'provinces.csv'));
  const provinceByAdmin1 = new Map<string, string>();
  for (const row of provincesRows) {
    const [admin1, , name, displayName] = row;
    provinceByAdmin1.set(admin1, displayName || name);
  }

  const cityRows = parseCsvLines(path.join(dataDir, 'cities.csv'));
  const cityRecords = [];
  for (const row of cityRows) {
    const [geonamesIdStr, admin1, name, qualifier, kind, , featuredRankStr, latStr, lngStr, isActiveStr] = row;
    const geonamesId = Number(geonamesIdStr);
    if (!Number.isFinite(geonamesId) || !name) continue;
    const province = provinceByAdmin1.get(admin1) ?? 'Pakistan';
    const featuredRank = featuredRankStr ? Number(featuredRankStr) : null;
    const latitude = latStr ? Number(latStr) : null;
    const longitude = lngStr ? Number(lngStr) : null;

    cityRecords.push({
      geonamesId,
      name,
      qualifier: qualifier || null,
      province,
      kind: kind || 'city',
      searchKey: normalizeSearchKey(qualifier ? `${name} ${qualifier}` : name),
      featuredRank,
      latitude,
      longitude,
      isActive: isActiveStr !== 'false',
    });
  }

  const inserted = await prisma.city.createMany({
    data: cityRecords,
    skipDuplicates: true,
  });
  const totalCities = await prisma.city.count();
  console.log(`Seeded Pakistan cities: ${inserted.count} newly inserted, ${totalCities} total.`);
}

async function seedDemoData() {
  const lahore = await prisma.city.findFirst({ where: { name: 'Lahore' } });
  const islamabad = await prisma.city.findFirst({ where: { name: 'Islamabad' } });
  if (!lahore || !islamabad) {
    throw new Error('Expected Lahore and Islamabad in seeded cities.');
  }

  // 1. Local Demo Ground Owner
  const owner = await prisma.groundOwner.upsert({
    where: { email: 'owner@criceco.local' },
    update: {},
    create: {
      cognitoSub: 'local-owner-001',
      fullName: 'Tariq Mehmood',
      email: 'owner@criceco.local',
      phone: '0300-4455667',
      status: 'active',
      paymentAccounts: [
        {
          id: 'pa_jazzcash_1',
          method: 'jazzcash',
          accountTitle: 'Tariq Mehmood',
          accountNumber: '0300-4455667',
          isDefault: true,
        },
        {
          id: 'pa_bank_1',
          method: 'bank_transfer',
          accountTitle: 'Model Town Cricket Arena',
          accountNumber: 'PK36MEZN0002140104556677',
          bankName: 'Meezan Bank',
          isDefault: false,
        },
      ],
    },
  });

  // 2. Demo Active Grounds + Weekly Slot Templates
  const existingGrounds = await prisma.ground.count({ where: { ownerId: owner.id } });
  if (existingGrounds === 0) {
    const modelTown = await prisma.ground.create({
      data: {
        ownerId: owner.id,
        name: 'Model Town Cricket Arena',
        cityId: lahore.id,
        area: 'Block M, Model Town',
        address: 'Block M Sports Complex, Model Town, Lahore',
        latitude: 31.481,
        longitude: 74.3256,
        pitchType: 'turf',
        boundaryLength: '66m',
        outfieldRadius: '46m',
        practiceNets: 4,
        amenities: ['Floodlights', 'Parking', 'Change Rooms', 'Scoreboard', 'Washrooms', 'Cafeteria'],
        defaultHourlyRatePkr: 5500,
        paymentPolicy: 'partial_advance',
        advancePercent: 30,
        status: 'active',
        ratingAvg: 4.7,
        reviewCount: 42,
      },
    });

    const pindiArena = await prisma.ground.create({
      data: {
        ownerId: owner.id,
        name: 'Margalla Turf Cricket Ground',
        cityId: islamabad.id,
        area: 'Sector G-9',
        address: 'Kashmir Highway Service Road, Sector G-9, Islamabad',
        latitude: 33.6844,
        longitude: 73.0479,
        pitchType: 'turf',
        boundaryLength: '70m',
        outfieldRadius: '48m',
        practiceNets: 5,
        amenities: ['Floodlights', 'Parking', 'Change Rooms', 'Tuck Shop', 'Washrooms'],
        defaultHourlyRatePkr: 6200,
        paymentPolicy: 'full_advance',
        advancePercent: 100,
        status: 'active',
        ratingAvg: 4.8,
        reviewCount: 68,
      },
    });

    const slots = [
      { startTime: '06:00', endTime: '09:00', label: 'Morning Session', dayPrice: 12000, weekendPrice: 15000 },
      { startTime: '09:30', endTime: '12:30', label: 'Midday Session', dayPrice: 11000, weekendPrice: 14000 },
      { startTime: '14:30', endTime: '17:30', label: 'Afternoon Session', dayPrice: 12500, weekendPrice: 15500 },
      { startTime: '18:30', endTime: '21:30', label: 'Floodlight Night', dayPrice: 16500, weekendPrice: 19500 },
    ];

    for (const ground of [modelTown, pindiArena]) {
      const data = [];
      for (let dow = 0; dow <= 6; dow++) {
        const isWeekend = dow === 0 || dow === 6;
        for (const s of slots) {
          data.push({
            groundId: ground.id,
            dayOfWeek: dow,
            startTime: s.startTime,
            endTime: s.endTime,
            pricePkr: isWeekend ? s.weekendPrice : s.dayPrice,
            label: s.label,
            isActive: true,
          });
        }
      }
      await prisma.slotTemplate.createMany({ data });
    }
    console.log('Seeded 2 demo cricket grounds with weekly slot templates.');
  }

  // 3. Demo CricEco Partner API Client (for local integration testing)
  const devApiKey = 'ce_dev_partner_key_criceco_mobile_2026';
  const apiKeyHash = crypto.createHash('sha256').update(devApiKey).digest('hex');
  await prisma.apiClient.upsert({
    where: { clientId: 'criceco-mobile-app' },
    update: {},
    create: {
      name: 'CricEco Mobile App (Local Dev)',
      clientId: 'criceco-mobile-app',
      apiKeyHash,
      status: 'active',
    },
  });
  console.log('Seeded local CricEco Partner API client (clientId: criceco-mobile-app).');
}

async function main() {
  await seedCities();
  if (process.env.NODE_ENV !== 'production') {
    await seedDemoData();
  }
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
