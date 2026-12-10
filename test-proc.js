const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

async function test() {
  try {
    const start = Date.now();
    const { stdout } = await execAsync('powershell -NoProfile -Command "Get-Process | Select-Object Id,ProcessName,Path,CPU,WorkingSet64 | ConvertTo-Json -Depth 1"', { timeout: 4000 });
    console.log("Success in", Date.now() - start, "ms, length:", stdout.length);
  } catch (err) {
    console.error("Error message:", err.message);
    console.error("Stderr:", err.stderr);
    console.error("Killed:", err.killed);
  }
}
test();
