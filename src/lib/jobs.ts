import { db } from "./db";
import { verifyAuditChain, resolveGenesisFileHash } from "./crypto/hash-chain";
import { buildMerkleTreeFromLeaves } from "./crypto/merkle";
import { buildSigningMessage, verifyEd25519Signature } from "./crypto/signing";
import { computeDocumentStatus } from "./lifecycle";
import { notifyOrganization } from "./notifications";
import { emitOrgEvent } from "./events-bus";
import type { AuditLogEntryData } from "./types";

export async function expireDocumentsJob(now = new Date()): Promise<{ updated: number; expired: number }> {
  const docs = await db.document.findMany({
    where: { revokedAt: null, expiresAt: { not: null }, status: { not: "EXPIRED" } },
    select: {
      id: true,
      title: true,
      organizationId: true,
      status: true,
      expiresAt: true,
      revokedAt: true,
      organization: { select: { expiringWindowDays: true } },
    },
  });

  let updated = 0;
  let expired = 0;

  for (const d of docs) {
    const nextStatus = computeDocumentStatus(
      { expiresAt: d.expiresAt, revokedAt: d.revokedAt },
      d.organization.expiringWindowDays,
      now
    );
    if (nextStatus !== d.status) {
      await db.document.update({ where: { id: d.id }, data: { status: nextStatus } });
      updated += 1;
      if (nextStatus === "EXPIRED") {
        expired += 1;
        await notifyOrganization(d.organizationId, "expiry", {
          subject: `[Vault] Document expired: ${d.title}`,
          text: `"${d.title}" expired at ${d.expiresAt?.toISOString()}.`,
        });
      }
    }
  }
  return { updated, expired };
}

export async function sendExpiryRemindersJob(now = new Date()): Promise<{ sent: number }> {
  const docs = await db.document.findMany({
    where: {
      revokedAt: null,
      expiresAt: { gt: now },
      status: { in: ["ACTIVE", "EXPIRING"] },
    },
    select: {
      id: true,
      title: true,
      organizationId: true,
      expiresAt: true,
      reminderSentDays: true,
      organization: { select: { reminderOffsetsDays: true } },
    },
  });

  let sent = 0;

  for (const d of docs) {
    if (!d.expiresAt) continue;
    const offsets = Array.isArray(d.organization.reminderOffsetsDays)
      ? (d.organization.reminderOffsetsDays as unknown[]).filter(
          (n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0
        )
      : [7, 1];
    const alreadySent = new Set(
      Array.isArray(d.reminderSentDays)
        ? (d.reminderSentDays as unknown[]).filter((n): n is number => typeof n === "number")
        : []
    );

    const daysLeft = Math.ceil((d.expiresAt.getTime() - now.getTime()) / 86_400_000);
    const due = offsets.filter((o) => daysLeft <= o && !alreadySent.has(o)).sort((a, b) => a - b);
    if (due.length === 0) continue;

    await notifyOrganization(d.organizationId, "expiry", {
      subject: `[Vault] Expiry reminder: "${d.title}" (${daysLeft} day(s) left)`,
      text: `"${d.title}" will expire on ${d.expiresAt.toISOString()} (${daysLeft} day(s) remaining).`,
    });

    for (const o of due) alreadySent.add(o);
    await db.document.update({
      where: { id: d.id },
      data: { reminderSentDays: [...alreadySent] },
    });
    sent += 1;
  }

  return { sent };
}

export async function integritySweepJob(): Promise<{ checked: number; alertsCreated: number }> {
  const docs = await db.document.findMany({
    select: {
      id: true,
      organizationId: true,
      title: true,
      fileHash: true,
      merkleRoot: true,
      metadata: true,
      merkleBlocks: { orderBy: { blockIndex: "asc" }, select: { blockHash: true } },
      auditLogEntries: { orderBy: { seq: "asc" } },
      signingRequests: {
        select: {
          id: true,
          merkleRoot: true,
          slots: {
            where: { status: "SIGNED" },
            select: {
              id: true,
              signature: true,
              signedAt: true,
              userKey: { select: { publicKey: true } },
            },
          },
        },
      },
    },
  });

  let alertsCreated = 0;

  for (const doc of docs) {
    const failures: string[] = [];

    const chain = verifyAuditChain(
      doc.auditLogEntries as unknown as AuditLogEntryData[],
      doc.id,
      resolveGenesisFileHash(doc.fileHash, doc.metadata)
    );
    if (!chain.isValid) {
      failures.push(`Audit chain broken at seq #${chain.brokenSeq ?? "?"}: ${chain.reason}`);
    }

    if (doc.merkleBlocks.length > 0) {
      const recomputedRoot = buildMerkleTreeFromLeaves(doc.merkleBlocks.map((b) => b.blockHash)).root;
      if (recomputedRoot !== doc.merkleRoot) {
        failures.push("Stored Merkle blocks do not match document merkleRoot");
      }
    }

    for (const sr of doc.signingRequests) {
      for (const slot of sr.slots) {
        if (!slot.signature || !slot.signedAt || !slot.userKey?.publicKey) {
          failures.push(`Signing slot ${slot.id} is missing signature or public key`);
          continue;
        }
        const ok = verifyEd25519Signature(
          slot.userKey.publicKey,
          buildSigningMessage({
            merkleRoot: sr.merkleRoot,
            requestId: sr.id,
            timestamp: slot.signedAt.toISOString(),
          }),
          slot.signature
        );
        if (!ok) {
          failures.push(`Ed25519 signature invalid on request ${sr.id}, slot ${slot.id}`);
        }
      }
    }

    if (failures.length > 0) {
      const reason = failures[0];
      const alert = await db.tamperAlert.create({
        data: {
          organizationId: doc.organizationId,
          documentId: doc.id,
          reason,
          details: { failures, title: doc.title },
        },
      });
      alertsCreated += 1;

      emitOrgEvent(doc.organizationId, "tamper", {
        id: alert.id,
        documentId: doc.id,
        title: doc.title,
        reason,
      });

      await notifyOrganization(doc.organizationId, "tamper_alert", {
        subject: `[Vault CRITICAL] Integrity check failed for "${doc.title}"`,
        text: failures.join("\n"),
      });
    }
  }

  return { checked: docs.length, alertsCreated };
}

export async function runScheduledJobs() {
  const expiry = await expireDocumentsJob();
  const reminders = await sendExpiryRemindersJob();
  const integrity = await integritySweepJob();
  return { expiry, reminders, integrity };
}
