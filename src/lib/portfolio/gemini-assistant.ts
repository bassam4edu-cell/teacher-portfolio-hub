import { z } from "zod";
import { db, filePackage, importPackage, loadSimplePortfolio, rpc } from "./api";
import { courseInputSchema, saveCoursePackage } from "./courses";
import { criterionNames, kinds, todayRiyadh, type Kind } from "./model";
import { reportDefaults } from "./simple-report";

const kindKeys = Object.keys(kinds) as [Kind, ...Kind[]];

export const geminiDraftInputSchema = z.object({
  mode: z.enum(["report", "course"]),
  note: z.string().max(2000).default(""),
  images: z
    .array(z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/))
    .max(6)
    .default([]),
});
export type GeminiDraftInput = z.infer<typeof geminiDraftInputSchema>;

export const reportDraftSchema = z.object({
  title: z.string().trim().min(1).max(300),
  criterion: z.number().int().min(1).max(11),
  kind: z.enum(kindKeys),
  classification_reason: z.string().trim().max(400).default(""),
  description: z.string().trim().min(1).max(1800),
  objectives: z.array(z.string().trim().min(1).max(200)).min(1).max(5),
  place: z.string().trim().min(1).max(120).default("غرفة الصف"),
  execution_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .or(z.literal(""))
    .default(""),
});
export type ReportDraft = z.infer<typeof reportDraftSchema>;

export const courseDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    provider: z.string().trim().max(300).nullable().default(null),
    execution_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .default(null),
    date_label: z.string().trim().max(100).nullable().default(null),
    duration_value: z.number().positive().max(100000).nullable().default(null),
    duration_unit: z.enum(["hours", "days"]).nullable().default(null),
  })
  .transform((c) =>
    c.duration_value === null || c.duration_unit === null
      ? { ...c, duration_value: null, duration_unit: null }
      : c,
  );
export type CourseDraft = z.infer<typeof courseDraftSchema>;

export type GeminiDraftResult =
  { mode: "report"; draft: ReportDraft } | { mode: "course"; draft: CourseDraft };

export type GeminiConnectionDiagnostics = {
  ok: boolean;
  hasKey: boolean;
  keyHint: string;
  workingModel: string;
  availableModels: string[];
  latencyMs: number;
  httpStatus: number;
  summaryArabic: string;
  detail: string;
  attempts: string[];
};

export function parseGeminiJson<S extends z.ZodTypeAny>(raw: string, schema: S): z.output<S> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("تعذر قراءة مسودة Gemini. أعد المحاولة.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw new Error("تعذر تحليل استجابة Gemini. أعد المحاولة.");
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new Error("استجابة Gemini غير مكتملة. أضف ملاحظة أوضح وأعد المحاولة.");
  }
  return result.data;
}

export function parseImageDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw new Error("صيغة الصورة غير صالحة للمعالجة.");
  }
  return { mimeType: match[1]!, data: match[2]! };
}

export function criteriaPromptList() {
  return criterionNames.map((name, i) => `${i + 1}. ${name}`).join("\n");
}

function canvasToJpegDataUrl(canvas: HTMLCanvasElement, quality = 0.82) {
  return canvas.toDataURL("image/jpeg", quality);
}

async function imageBlobToPreview(blob: Blob, maxSide = 1280): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("تعذر تجهيز معاينة الصورة.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvasToJpegDataUrl(canvas);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pdfFirstPagePreview(file: File, maxSide = 1400): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, maxSide / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("تعذر قراءة صفحة PDF.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    const dataUrl = canvasToJpegDataUrl(canvas, 0.85);
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
    return dataUrl;
  } finally {
    await task.destroy();
  }
}

/** Creates a lightweight JPEG preview strictly for AI reading without altering the original File. */
export async function fileToGeminiPreview(file: File): Promise<string> {
  if (file.type === "application/pdf") return pdfFirstPagePreview(file);
  if (file.type.startsWith("image/")) return imageBlobToPreview(file);
  throw new Error("الملفات المدعومة هي الصور (JPG، PNG، WebP) وملفات PDF.");
}

export async function publishAssistedReport(draft: ReportDraft, files: File[]) {
  const clean = reportDraftSchema.parse(draft);
  const { settings } = await loadSimplePortfolio();
  const periodId = settings.current_period || settings.periods[0]?.id;
  if (!periodId) throw new Error("لم تُحدد فترة دراسية حالية في إعدادات الملف.");

  const attachments = await Promise.all(files.map(filePackage));
  const created = await importPackage({
    schema_version: 1,
    request_id: crypto.randomUUID(),
    operation: "create",
    evidence: {
      period_id: periodId,
      title: clean.title,
      kind: clean.kind,
      criterion: clean.criterion,
      status: "complete",
      data: {
        subject: settings.teacher.subject || "اللغة الإنجليزية",
        audience: reportDefaults.audience,
        place: clean.place,
        execution_on: clean.execution_on,
        report_on: todayRiyadh(),
        classification_reason:
          clean.classification_reason ||
          `توثيق ممارسة تعليمية ضمن العنصر ${clean.criterion}: ${criterionNames[clean.criterion - 1]}`,
        objective: clean.objectives.join("\n"),
        practice: clean.description,
        procedures: clean.description,
        source: "مساعد Gemini داخل لوحة المالك — مع المرفقات الأصلية",
        additional_criteria: [],
      },
    },
    attachments,
  });

  if (!created.id || !created.version) {
    throw new Error("تعذر حفظ سجل الشاهد قبل النشر.");
  }

  let assetIds: string[] = [];
  if (attachments.length > 0) {
    const { data: savedAttachments, error } = await db
      .from("portfolio_attachments")
      .select("id, sha256, mime")
      .eq("evidence_id", created.id);
    if (error) throw new Error(error.message);
    const bySha = new Map(
      (savedAttachments ?? [])
        .filter((a) => ["image/jpeg", "image/png", "image/webp"].includes(String(a.mime)))
        .map((a) => [String(a.sha256), String(a.id)]),
    );
    assetIds = attachments
      .map((a) => bySha.get(a.sha256))
      .filter((id): id is string => Boolean(id));
  }

  await rpc("portfolio_agent_publish", {
    p_package: {
      request_id: crypto.randomUUID(),
      id: created.id,
      version: created.version,
      report: {
        description: clean.description,
        objectives: clean.objectives,
        place: clean.place,
        duration: reportDefaults.duration,
        audience: reportDefaults.audience,
        field: "تعليم",
        ...(clean.execution_on ? { execution_on: clean.execution_on } : {}),
      },
      asset_ids: assetIds,
    },
  });

  return { id: created.id, criterion: clean.criterion };
}

export async function publishAssistedCourse(draft: CourseDraft, certificateFile: File | null) {
  const clean = courseInputSchema.parse({
    title: draft.title,
    provider: draft.provider || null,
    execution_on: draft.execution_on || null,
    date_label: draft.date_label || null,
    duration_value: draft.duration_value,
    duration_unit: draft.duration_unit,
    is_public: true,
  });
  return saveCoursePackage({
    operation: "upsert",
    course: {
      ...clean,
      source: "مساعد Gemini داخل لوحة المالك — من شهادة المعلم",
    },
    ...(certificateFile ? { original: await filePackage(certificateFile) } : {}),
    publish_original: Boolean(certificateFile),
    privacy_reviewed: true,
  });
}
