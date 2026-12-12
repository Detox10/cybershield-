const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.resolve(process.argv[2] || path.join(__dirname, '..', 'out'));
const HASH_MANIFEST_PATH = path.join(OUT_DIR, 'csp-hashes.json');

function findHtmlFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findHtmlFiles(full));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
      results.push(full);
    }
  }
  return results;
}

function extractInlineScriptHashes(outDir = OUT_DIR) {
  const htmlFiles = findHtmlFiles(outDir);
  const hashSet = new Set();

  for (const filePath of htmlFiles) {
    const html = fs.readFileSync(filePath, 'utf8');
    const regex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = regex.exec(html)) !== null) {
      const attrs = match[1] || '';
      const body = match[2] || '';
      // Skip external scripts with src attribute and empty bodies
      if (/\bsrc\s*=/i.test(attrs) && body.trim() === '') continue;
      if (!body) continue;
      const digest = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
      hashSet.add(`'sha256-${digest}'`);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    algorithm: 'sha256',
    htmlFilesScanned: htmlFiles.length,
    count: hashSet.size,
    hashes: Array.from(hashSet).sort(),
  };
}

if (require.main === module) {
  if (!fs.existsSync(OUT_DIR)) {
    console.error(`[generate_csp_hashes] Output directory not found: ${OUT_DIR}`);
    process.exit(1);
  }
  const manifest = extractInlineScriptHashes(OUT_DIR);
  fs.writeFileSync(HASH_MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(
    `[generate_csp_hashes] Scanned ${manifest.htmlFilesScanned} HTML file(s); wrote ${manifest.count} SHA-256 script hash(es) to ${path.relative(process.cwd(), HASH_MANIFEST_PATH)}`
  );
}

module.exports = {
  extractInlineScriptHashes,
  findHtmlFiles,
};
