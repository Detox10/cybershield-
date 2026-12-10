const { PrismaClient } = require('@prisma/client');

async function testUrl(url) {
  const prisma = new PrismaClient({
    datasources: { db: { url } }
  });
  try {
    await prisma.$connect();
    console.log(`SUCCESS: ${url}`);
    await prisma.$disconnect();
  } catch (err) {
    console.log(`FAILED: ${url} -> ${err.message}`);
  }
}

async function run() {
  await testUrl('file:///C:/Users/bawan/AppData/Roaming/Electron/cybershield.db');
  await testUrl('file:C:/Users/bawan/AppData/Roaming/Electron/cybershield.db');
  await testUrl('file://C:/Users/bawan/AppData/Roaming/Electron/cybershield.db');
  await testUrl('file:C:\\Users\\bawan\\AppData\\Roaming\\Electron\\cybershield.db');
}
run();
