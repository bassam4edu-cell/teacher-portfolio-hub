import { db, filePackage, importPackage, rpc } from "./api";
import {
  criterionNames,
  defaultSettings,
  todayRiyadh,
  type Attachment,
  type Evidence,
  type Kind,
  type Settings,
} from "./model";
import { reportDefaults, type SimpleReportData } from "./simple-report";

export type OwnerPublication = {
  id: string;
  criterion: number;
  period_id: string;
  title: string;
  report: SimpleReportData;
  asset_ids: string[];
  is_public: boolean;
  updated_at: string;
};

export type OwnerContext = {
  settings: Settings;
  settingsVersion: number;
  evidence: Evidence[];
  attachments: Attachment[];
  publications: OwnerPublication[];
};

export function isStandaloneDocument(evidence: Pick<Evidence, "data">): boolean {
  return (evidence.data as Record<string, unknown>)?.["document_only"] === true;
}

export function standaloneDocumentMeta(evidence: Pick<Evidence, "data">) {
  const raw = evidence.data as Record<string, unknown>;
  return {
    pages: typeof raw["document_pages"] === "number" ? raw["document_pages"] : null,
    assetId:
      typeof raw["public_document_asset_id"] === "string" ? raw["public_document_asset_id"] : null,
  };
}

export async function loadOwnerContext(): Promise<OwnerContext> {
  const payload = await rpc<{
    settings: { version: number; data: Partial<Settings> } | null;
    evidence: Evidence[] | null;
    attachments: Attachment[] | null;
    publications: OwnerPublication[] | null;
  }>("portfolio_agent_context", { p_key: null });

  return {
    settings: payload.settings?.data
      ? { ...defaultSettings, ...payload.settings.data }
      : defaultSettings,
    settingsVersion: Number(payload.settings?.version ?? 0),
    evidence: payload.evidence ?? [],
    attachments: payload.attachments ?? [],
    publications: payload.publications ?? [],
  };
}

export type CriterionCoverageRow = {
  id: number;
  name: string;
  weight: number;
  reports: number;
  documents: number;
  empty: boolean;
};

export type CoverageSummary = {
  rows: CriterionCoverageRow[];
  coveredCount: number;
  emptyCriteria: CriterionCoverageRow[];
  missingWeight: number;
  undatedReports: OwnerPublication[];
  duplicateTitles: Array<{ title: string; criteria: number[] }>;
};

export function computeCriteriaCoverage(ctx: OwnerContext): CoverageSummary {
  const period = ctx.settings.current_period;
  const activeEvidence = ctx.evidence.filter(
    (e) => e.status !== "archived" && (!period || e.period_id === period),
  );
  const activeIds = new Set(activeEvidence.map((e) => e.id));
  const activePubs = ctx.publications.filter(
    (p) => p.is_public && activeIds.has(p.id) && (!period || p.period_id === period),
  );
  const activeDocs = activeEvidence.filter(
    (e) =>
      e.status === "complete" &&
      isStandaloneDocument(e) &&
      Boolean(standaloneDocumentMeta(e).assetId),
  );

  const rows: CriterionCoverageRow[] = ctx.settings.criteria.map((c) => {
    const reports = activePubs.filter((p) => p.criterion === c.id).length;
    const documents = activeDocs.filter((d) => d.criterion === c.id).length;
    return {
      id: c.id,
      name: c.name,
      weight: c.weight,
      reports,
      documents,
      empty: reports === 0 && documents === 0,
    };
  });

  const emptyCriteria = rows.filter((r) => r.empty);
  const undatedReports = activePubs.filter((p) => !p.report?.execution_on);

  const byTitle = new Map<string, Set<number>>();
  for (const pub of activePubs) {
    const key = pub.title.trim();
    if (!key) continue;
    const set = byTitle.get(key) ?? new Set<number>();
    set.add(pub.criterion);
    byTitle.set(key, set);
  }
  const duplicateTitles = [...byTitle.entries()]
    .filter(([, criteria]) => criteria.size > 1)
    .map(([title, criteria]) => ({ title, criteria: [...criteria].sort((a, b) => a - b) }));

  return {
    rows,
    coveredCount: rows.length - emptyCriteria.length,
    emptyCriteria,
    missingWeight: emptyCriteria.reduce((sum, r) => sum + r.weight, 0),
    undatedReports,
    duplicateTitles,
  };
}

export async function updatePublishedReport(input: {
  evidence: Evidence;
  title: string;
  criterion: number;
  kind: Kind;
  place: string;
  execution_on: string;
  description: string;
  objectives: string[];
  keepAssetIds: string[];
  newFiles: File[];
}) {
  const newAttachments = await Promise.all(input.newFiles.map(filePackage));
  const updated = await importPackage({
    schema_version: 1,
    request_id: crypto.randomUUID(),
    operation: "update",
    evidence: {
      id: input.evidence.id,
      version: input.evidence.version,
      period_id: input.evidence.period_id,
      title: input.title.trim(),
      kind: input.kind,
      criterion: input.criterion,
      status: "complete",
      data: {
        ...input.evidence.data,
        place: input.place.trim() || "غرفة الصف",
        execution_on: input.execution_on.trim(),
        report_on: input.evidence.data.report_on || todayRiyadh(),
        audience: reportDefaults.audience,
        classification_reason:
          input.evidence.data.classification_reason ||
          `توثيق ممارسة تعليمية ضمن العنصر ${input.criterion}: ${criterionNames[input.criterion - 1]}`,
        objective: input.objectives.join("\n"),
        practice: input.description.trim(),
        procedures: input.description.trim(),
        source: input.evidence.data.source || "تعديل من لوحة المالك",
      },
    },
    attachments: newAttachments,
  });

  if (!updated.version) {
    throw new Error("تعذر تحديث نسخة التقرير.");
  }

  let addedAssetIds: string[] = [];
  if (newAttachments.length > 0) {
    const { data: savedAttachments, error } = await db
      .from("portfolio_attachments")
      .select("id, sha256, mime")
      .eq("evidence_id", input.evidence.id);
    if (error) throw new Error(error.message);
    const bySha = new Map(
      (savedAttachments ?? [])
        .filter((a) => ["image/jpeg", "image/png", "image/webp"].includes(String(a.mime)))
        .map((a) => [String(a.sha256), String(a.id)]),
    );
    addedAssetIds = newAttachments
      .map((a) => bySha.get(a.sha256))
      .filter((id): id is string => Boolean(id));
  }

  const finalAssetIds = [...new Set([...input.keepAssetIds, ...addedAssetIds])].slice(0, 12);

  await rpc("portfolio_agent_publish", {
    p_package: {
      request_id: crypto.randomUUID(),
      id: input.evidence.id,
      version: updated.version,
      report: {
        description: input.description.trim(),
        objectives: input.objectives,
        place: input.place.trim() || "غرفة الصف",
        duration: reportDefaults.duration,
        audience: reportDefaults.audience,
        field: "تعليم",
        ...(input.execution_on.trim() ? { execution_on: input.execution_on.trim() } : {}),
      },
      asset_ids: finalAssetIds,
    },
  });

  return { id: input.evidence.id, version: updated.version };
}

export async function archiveEvidenceRecord(evidence: Pick<Evidence, "id" | "version">) {
  return rpc<{ id: string; version: number }>("portfolio_import", {
    p_package: {
      schema_version: 1,
      request_id: crypto.randomUUID(),
      operation: "archive",
      evidence: { id: evidence.id, version: evidence.version },
    },
  });
}

export async function restoreEvidenceRecord(
  evidence: Pick<Evidence, "id" | "version">,
  markComplete = true,
) {
  const restored = await rpc<{ id: string; version: number }>("portfolio_import", {
    p_package: {
      schema_version: 1,
      request_id: crypto.randomUUID(),
      operation: "restore",
      evidence: { id: evidence.id, version: evidence.version },
    },
  });
  if (!markComplete) return restored;
  return rpc<{ id: string; version: number }>("portfolio_import", {
    p_package: {
      schema_version: 1,
      request_id: crypto.randomUUID(),
      operation: "update",
      evidence: { id: restored.id, version: restored.version, status: "complete" },
    },
  });
}

async function countPdfPages(file: File): Promise<number> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    return doc.numPages;
  } finally {
    await task.destroy();
  }
}

export async function publishStandalonePdfDocument(input: {
  title: string;
  criterion: number;
  periodId: string;
  file: File;
}) {
  if (input.file.type !== "application/pdf") {
    throw new Error("الوثائق المستقلة تدعم ملفات PDF فقط.");
  }
  const [pages, packaged] = await Promise.all([countPdfPages(input.file), filePackage(input.file)]);

  const created = await rpc<{ id: string; version: number }>("portfolio_import", {
    p_package: {
      schema_version: 1,
      request_id: crypto.randomUUID(),
      operation: "create",
      evidence: {
        period_id: input.periodId,
        title: input.title.trim(),
        kind: "duty",
        criterion: input.criterion,
        status: "complete",
        data: {
          document_only: true,
          document_pages: pages,
          source: "وثيقة PDF أصلية رفعها المعلم من لوحة المالك",
        },
      },
      attachments: [packaged],
    },
  });

  const { data: attachments, error } = await db
    .from("portfolio_attachments")
    .select("id, sha256, mime")
    .eq("evidence_id", created.id);
  if (error) throw new Error(error.message);
  const match = (attachments ?? []).find(
    (a) => String(a.sha256) === packaged.sha256 && String(a.mime) === "application/pdf",
  );
  if (!match) throw new Error("تعذر ربط ملف PDF الأصلي بعد حفظه.");

  await rpc("portfolio_import", {
    p_package: {
      schema_version: 1,
      request_id: crypto.randomUUID(),
      operation: "update",
      evidence: {
        id: created.id,
        version: created.version,
        status: "complete",
        data: {
          document_only: true,
          document_pages: pages,
          public_document_asset_id: String(match.id),
        },
      },
    },
  });

  return { id: created.id, pages };
}

export async function updateStandalonePdfDocument(input: {
  evidence: Pick<Evidence, "id" | "version">;
  title: string;
  criterion: number;
}) {
  return rpc<{ id: string; version: number }>("portfolio_import", {
    p_package: {
      schema_version: 1,
      request_id: crypto.randomUUID(),
      operation: "update",
      evidence: {
        id: input.evidence.id,
        version: input.evidence.version,
        title: input.title.trim(),
        criterion: input.criterion,
        status: "complete",
      },
    },
  });
}
