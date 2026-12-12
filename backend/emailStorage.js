const crypto = require('crypto');
const { getPrisma } = require('./db');

class EmailStorage {
  /**
   * Save analyzed email results to database and generate incident if high risk or suspicious
   */
  static async saveAnalysis(analysis) {
    const prisma = getPrisma();
    if (!prisma) {
      console.warn("Prisma client not available for EmailStorage");
      return analysis;
    }

    try {
      let incidentId = null;

      // Create an Incident if the email is SUSPICIOUS or HIGH_RISK
      if (analysis.riskLevel === 'HIGH_RISK' || analysis.riskLevel === 'SUSPICIOUS') {
        const severity = analysis.riskLevel === 'HIGH_RISK' ? 'CRITICAL' : 'HIGH';
        const incident = await prisma.incident.create({
          data: {
            title: `Email Threat: ${analysis.subject || 'Untrusted Message'} (${analysis.findings.length} findings)`,
            severity,
            status: 'INVESTIGATING',
            targetHost: 'Mailbox',
            vector: 'EMAIL_VECTOR',
            cveTtp: analysis.findings.map(f => f.rule).slice(0, 3).join(', '),
            aiSummary: analysis.explanation,
            aiSeverity: severity,
            aiConfidence: 'DETERMINISTIC_RULES',
            aiEvidence: JSON.stringify(analysis.findings.slice(0, 10)),
            aiRecommendations: JSON.stringify(analysis.findings.map(f => f.recommendedAction).filter(Boolean))
          }
        });
        incidentId = incident.id;

        // Also create a CyberEvent linked to this incident for the timeline
        let localAgent = await prisma.agent.findFirst();
        if (!localAgent) {
          localAgent = await prisma.agent.create({
            data: {
              hostname: 'CyberShield-Host',
              credentialSecret: 'local-desktop-engine',
              hasAdminPrivileges: true
            }
          });
        }

        await prisma.cyberEvent.create({
          data: {
            deviceId: localAgent.id,
            incidentId: incident.id,
            type: 'EMAIL_THREAT_DETECTED',
            severity,
            source: 'Email Threat Detection Engine',
            processName: 'emailThreatEngine',
            evidence: JSON.stringify({
              subject: analysis.subject,
              sender: analysis.sender,
              riskScore: analysis.riskScore,
              findingsCount: analysis.findings.length
            }),
            status: 'OPEN'
          }
        });
      }

      // Persist the EmailAnalysis record
      const emailAnalysisRecord = await prisma.emailAnalysis.create({
        data: {
          id: analysis.messageId || `msg-${crypto.randomUUID()}`,
          incidentId,
          subject: analysis.subject,
          sender: analysis.sender,
          recipient: analysis.recipient,
          date: analysis.date ? new Date(analysis.date) : new Date(),
          observedSpf: analysis.observedSpf,
          observedDkim: analysis.observedDkim,
          observedDmarc: analysis.observedDmarc,
          sourceIp: analysis.urls?.find(u => u.isIpHost)?.domain || null,
          riskScore: analysis.riskScore,
          riskLevel: analysis.riskLevel,
          headers: {
            create: (analysis.headers || []).slice(0, 50).map(h => ({
              key: String(h.key || '').slice(0, 255),
              value: String(h.value || '').slice(0, 2048)
            }))
          },
          urls: {
            create: (analysis.urls || []).slice(0, 50).map(u => ({
              url: String(u.url || '').slice(0, 2048),
              domain: String(u.domain || '').slice(0, 255),
              riskLevel: u.riskLevel || 'UNKNOWN'
            }))
          },
          attachments: {
            create: (analysis.attachments || []).map(a => ({
              filename: String(a.filename || 'unknown'),
              mimeType: String(a.mimeType || 'application/octet-stream'),
              sha256: String(a.sha256 || 'unknown'),
              riskLevel: a.riskLevel || 'UNKNOWN'
            }))
          },
          threatIndicators: {
            create: (analysis.findings || []).slice(0, 20).map(f => ({
              type: f.source || 'INDICATOR',
              value: String(f.evidence || '').slice(0, 255),
              reputation: f.severity === 'CRITICAL' || f.severity === 'HIGH' ? 'MALICIOUS' : 'SUSPICIOUS',
              source: f.rule || 'Email Engine'
            }))
          }
        },
        include: {
          headers: true,
          urls: true,
          attachments: true,
          threatIndicators: true,
          incident: true
        }
      });

      return {
        ...analysis,
        incidentId,
        dbId: emailAnalysisRecord.id
      };
    } catch (err) {
      console.error("Failed to save email analysis to DB:", err);
      return analysis;
    }
  }

  /**
   * Fetch past email analyses with relations
   */
  static async getPastAnalyses(limit = 50) {
    const prisma = getPrisma();
    if (!prisma) return [];

    try {
      const records = await prisma.emailAnalysis.findMany({
        orderBy: { date: 'desc' },
        take: limit,
        include: {
          headers: true,
          urls: true,
          attachments: true,
          threatIndicators: true,
          incident: true
        }
      });
      return records;
    } catch (err) {
      console.error("Failed to retrieve past email analyses:", err);
      return [];
    }
  }
}

module.exports = { EmailStorage };
