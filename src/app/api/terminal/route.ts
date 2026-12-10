import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const cmd = body.command?.trim().toLowerCase();

    if (cmd === 'status') {
      return NextResponse.json({
        output: `[CYBERSHIELD SENTINEL STATUS]
Host              : Sentinel-OS-Node (x86_64)
Kernel Intercept  : 16 eBPF Ring-0 Probes Active
Zero-Trust Policy : SENTINEL_MAXIMUM_ENFORCEMENT
Defense Index     : 99.4% [OPTIMAL]
Type 'help' to see all available CLI commands.`
      });
    }

    if (cmd === 'help') {
      return NextResponse.json({
        output: `Available commands:
  status   - View sentinel status
  top      - View system resource usage
  ports    - View open network ports
  ebpf     - View active kernel probes
  logs     - Stream security logs
  whoami   - Display current user context
  gemini   - Query the AI assistant
  clear    - Clear the terminal screen`
      });
    }

    if (cmd === 'top') {
      const load = body.context?.cpuLoad || '14%';
      const mem = body.context?.memory || '5.82/16.00 GB';
      return NextResponse.json({
        output: `[SYSTEM RESOURCE USAGE]
CPU Load : ${load}
Memory   : ${mem}
Status   : Nominal`
      });
    }

    if (cmd === 'ports') {
      return NextResponse.json({
        output: `[OPEN NETWORK PORTS]
TCP  0.0.0.0:443      LISTENING
TCP  0.0.0.0:80       LISTENING
UDP  0.0.0.0:53       LISTENING
All other ports closed by Sentinel firewall policy.`
      });
    }

    if (cmd === 'ebpf') {
      return NextResponse.json({
        output: `[eBPF PROBES]
Active probes: 16
Status: Intercepting system calls at Ring-0
No anomalies detected.`
      });
    }

    if (cmd === 'whoami') {
      return NextResponse.json({
        output: `[CURRENT USER CONTEXT]
User   : sentinel-admin
Role   : SYSTEM_ROOT
Access : MAXIMUM_ENFORCEMENT_LEVEL`
      });
    }
    
    if (cmd === 'logs') {
      return NextResponse.json({
        output: `[SYSTEM LOGS STREAMING]
Please refer to the live log stream panel on the right for real-time kernel & threat logs.`
      });
    }

    if (cmd.startsWith('gemini ')) {
      return NextResponse.json({
        output: `[GEMINI AI ASSISTANT]
Offline mode active. External queries are disabled to ensure maximum privacy and zero-trust policy enforcement.`
      });
    }

    return NextResponse.json({
      output: `Unknown command: ${cmd}. Type 'help' for available commands.`
    });
  } catch (err) {
    return NextResponse.json({ output: "Failed to process command." }, { status: 500 });
  }
}
