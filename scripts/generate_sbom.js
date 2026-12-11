const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_SBOM = path.join(ROOT_DIR, 'docs', 'sbom.cdx.json');

function generateCycloneDxSbom(rootDir = ROOT_DIR) {
  const pkgPath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const lock = fs.existsSync(lockPath) ? JSON.parse(fs.readFileSync(lockPath, 'utf8')) : { packages: {} };

  const runtimeDeps = new Set(Object.keys(pkg.dependencies || {}));
  const devDeps = new Set(Object.keys(pkg.devDependencies || {}));
  const components = [];
  const seen = new Set();

  const packagesMap = lock.packages || {};
  for (const [pkgKey, meta] of Object.entries(packagesMap)) {
    if (!pkgKey || !pkgKey.startsWith('node_modules/')) continue;
    const name = meta.name || pkgKey.replace(/^node_modules\//, '');
    const version = meta.version || 'unknown';
    const purl = `pkg:npm/${name.replace('@', '%40')}@${version}`;
    if (seen.has(purl)) continue;
    seen.add(purl);

    const topName = name.split('/')[0].startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0];
    const scope = runtimeDeps.has(topName) ? 'required' : devDeps.has(topName) ? 'optional' : 'required';

    const comp = {
      type: 'library',
      'bom-ref': purl,
      name,
      version,
      scope,
      purl,
    };
    if (meta.license) {
      comp.licenses = [{ license: { id: String(meta.license) } }];
    }
    components.push(comp);
  }

  components.sort((a, b) => a.name.localeCompare(b.name));

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      component: {
        type: 'application',
        'bom-ref': `pkg:npm/${pkg.name}@${pkg.version}`,
        name: pkg.name,
        version: pkg.version,
        description: 'CyberShield Desktop Security & Fleet Intelligence Suite',
      },
    },
    components,
  };
}

if (require.main === module) {
  const sbom = generateCycloneDxSbom(ROOT_DIR);
  fs.mkdirSync(path.dirname(OUT_SBOM), { recursive: true });
  fs.writeFileSync(OUT_SBOM, JSON.stringify(sbom, null, 2), 'utf8');
  console.log(`[generate_sbom] Generated CycloneDX ${sbom.specVersion} SBOM with ${sbom.components.length} components -> docs/sbom.cdx.json`);
}

module.exports = { generateCycloneDxSbom };
