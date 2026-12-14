import {
  courseDraftSchema,
  criteriaPromptList,
  parseGeminiJson,
  parseImageDataUrl,
  reportDraftSchema,
  type GeminiConnectionDiagnostics,
  type GeminiDraftInput,
  type GeminiDraftResult,
} from "./gemini-assistant";
import { kinds } from "./model";

export const DEFAULT_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-flash-latest",
  "gemini-2.5-flash-lite",
];

const EXCLUDED_MODEL_PATTERN =
  /(tts|image|live|audio|transcribe|embedding|aqa|robotics|veo|imagen|omni|gemma|learnlm|computer-use|deep-research)/i;

export function readServerEnv(name: string, env?: Record<string, unknown>): string {
  const fromProcess = typeof process !== "undefined" ? process.env?.[name] : undefined;
  const fromBinding = env && typeof env[name] === "string" ? (env[name] as string) : undefined;
  const raw = (fromProcess ?? fromBinding ?? "").trim();
  return raw.replace(/^["'](.*)["']$/, "$1").trim();
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return "";
  if (trimmed.length >= 10) {
    return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)} (${trimmed.length} حرفًا)`;
  }
  return `(${trimmed.length} حرفًا)`;
}

export function sanitizeGoogleError(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[API_KEY]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

export function pickDiscoverableGeminiModels(
  models: Array<{ name?: string; supportedGenerationMethods?: string[] }>,
): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];

  for (const item of models) {
    const methods = item.supportedGenerationMethods ?? [];
    if (!methods.includes("generateContent")) continue;
    const id = (item.name ?? "").replace(/^models\//, "").trim();
    if (!id.startsWith("gemini-")) continue;
    if (EXCLUDED_MODEL_PATTERN.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    valid.push(id);
  }

  function score(id: string): number {
    if (id.includes("3.5-flash-lite")) return 100;
    if (id.includes("3.1-flash-lite")) return 95;
    if (id.includes("flash-lite")) return 90;
    if (id.includes("3.6-flash")) return 85;
    if (id.includes("3.8-flash")) return 80;
    if (id.includes("4-hydrogen")) return 75;
    if (id.includes("flash")) return 70;
    if (id.includes("pro")) return 50;
    return 30;
  }

  return valid.sort((a, b) => score(b) - score(a) || b.localeCompare(a));
}

function geminiModelUrl(model: string) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverAvailableModels(
  apiKey: string,
): Promise<{ ok: true; models: string[] } | { ok: false; status: number; reason: string }> {
  try {
    const res = await fetchWithTimeout(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
      {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
      },
      8_000,
    );
    if (!res.ok) {
      let reason = "";
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        reason = sanitizeGoogleError(errJson.error?.message ?? "");
      } catch {
        reason = "";
      }
      return { ok: false, status: res.status, reason };
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    return { ok: true, models: pickDiscoverableGeminiModels(data.models ?? []) };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      reason: isAbort ? "timeout" : sanitizeGoogleError(err instanceof Error ? err.message : ""),
    };
  }
}

export function classifyGeminiFailure(input: {
  status: number;
  googleReason: string;
  attempts: string[];
}): { summaryArabic: string; detail: string } {
  const reason = sanitizeGoogleError(input.googleReason);
  const lower = reason.toLowerCase();
  const detail = [
    input.status ? `HTTP ${input.status}` : "",
    reason,
    input.attempts.length ? `المحاولات: ${input.attempts.slice(-3).join(" | ")}` : "",
  ]
    .filter(Boolean)
    .join(" — ");

  if (
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key expired")
  ) {
    return {
      summaryArabic:
        "مفتاح GEMINI_API_KEY غير صالح أو منتهي الصلاحية. افتح aistudio.google.com/apikey وانسخ المفتاح من جديد وتأكد ألا توجد مسافات أو علامات اقتباس ثم احفظه في Secrets داخل Lovable وأعد النشر.",
      detail,
    };
  }

  if (lower.includes("leaked")) {
    return {
      summaryArabic:
        "أوقفت Google هذا المفتاح لأنه ظهر علنًا سابقًا. أنشئ مفتاحًا جديدًا من aistudio.google.com/apikey واستبدل GEMINI_API_KEY في Secrets داخل Lovable ثم أعد النشر.",
      detail,
    };
  }

  if (
    input.status === 402 ||
    lower.includes("free tier") ||
    lower.includes("prepayment") ||
    lower.includes("billing") ||
    lower.includes("not available for this project")
  ) {
    return {
      summaryArabic:
        "مشروع Google AI Studio المرتبط بهذا المفتاح لا يدعم الخطة المجانية حاليًا أو يطلب تفعيل الفوترة. جرّب إنشاء مشروع/مفتاح جديد في aistudio.google.com/apikey أو فعّل الفوترة في Google AI Studio.",
      detail,
    };
  }

  if (lower.includes("location is not supported") || lower.includes("failed_precondition")) {
    return {
      summaryArabic:
        "Google رفض الطلب بسبب المنطقة الجغرافية للخادم أو قيد على المشروع. أعد المحاولة بعد قليل أو أنشئ مفتاحًا جديدًا في Google AI Studio.",
      detail,
    };
  }

  if (
    lower.includes("generative language api has not been used") ||
    lower.includes("service_disabled")
  ) {
    return {
      summaryArabic:
        "خدمة Generative Language API غير مفعّلة في هذا المشروع. أنشئ المفتاح مباشرة من aistudio.google.com/apikey (وليس من Google Cloud يدويًا) ثم احفظه في Secrets.",
      detail,
    };
  }

  if (input.status === 429 || lower.includes("quota") || lower.includes("resource_exhausted")) {
    return {
      summaryArabic:
        "تم الوصول للحد المؤقت لطلبات Gemini المجانية في حسابك (أو الحصة المجانية = 0). انتظر دقيقة ثم أعد المحاولة، أو راجع صفحة Rate Limits في Google AI Studio.",
      detail,
    };
  }

  if (input.status === 401 || input.status === 403) {
    return {
      summaryArabic:
        "رفضت Google مفتاح GEMINI_API_KEY (صلاحية غير كافية أو مشروع مقيّد). راجع حالة المفتاح والمشروع في Google AI Studio.",
      detail,
    };
  }

  if (input.status === 503 || input.status === 500 || lower.includes("overloaded")) {
    return {
      summaryArabic: "خوادم Google Gemini مزدحمة مؤقتًا في هذه اللحظة. أعد المحاولة بعد دقيقة.",
      detail,
    };
  }

  if (lower.includes("timeout") || input.status === 504) {
    return {
      summaryArabic: "تأخر رد Google Gemini أكثر من المتوقع. أعد المحاولة الآن.",
      detail,
    };
  }

  return {
    summaryArabic: `تعذر إتمام الطلب مع Google Gemini (رمز الخطأ ${input.status || "شبكة"}).`,
    detail,
  };
}

function isFatalKeyError(status: number, reason: string): boolean {
  const lower = reason.toLowerCase();
  if (status === 401 || status === 403) return true;
  if (
    status === 400 &&
    (lower.includes("api key not valid") ||
      lower.includes("api_key_invalid") ||
      lower.includes("api key expired") ||
      lower.includes("location is not supported"))
  ) {
    return true;
  }
  return false;
}

function reportSystemPrompt() {
  const kindList = Object.entries(kinds)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join("\n");

  return `أنت مساعد تربوي متخصص في إعداد تقارير ملف الإنجاز المهني لمعلم اللغة الإنجليزية بالمرحلة الثانوية في المملكة العربية السعودية (وزارة التعليم).
التزم حرفيًا بقواعد المعلم المعتمدة:
1. عنوان التقرير (title): يسمّي الاستراتيجية أو الممارسة التعليمية بصورة عامة وواضحة (مثال: «توظيف استراتيجية التعلم بالأقران في تدريس اللغة الإنجليزية»)، وليس وصفًا للأشخاص أو ما يظهر في الصورة.
2. الأهداف (objectives): من 2 إلى 4 أهداف تعليمية عامة ومختصرة للاستراتيجية (كل هدف أقل من 180 حرفًا)، لا تصف الصور أو الأدوات المعروضة.
3. الوصف وخطوات التنفيذ (description): فقرة عربية واضحة ومختصرة (3 إلى 5 جمل، أقل من 1200 حرف) تشرح منهج الاستراتيجية وتسلسلها التعليمي بصيغة تفسيرية عامة مثل «تقوم الاستراتيجية على… وتبدأ خطواتها…»، دون عبارات مثل «تظهر الصورة» ودون اختراع نتائج طلاب أو أعداد غير مؤكدة.
4. التصنيف: اختر رقم العنصر الأنسب (criterion من 1 إلى 11) من عناصر الأداء الوظيفي الرسمية:
${criteriaPromptList()}
واختر نوع الشاهد (kind) من القائمة فقط:
${kindList}
5. التاريخ (execution_on): اتركه نصًا فارغًا "" إلا إذا ذكر المعلم تاريخًا ميلاديًا صريحًا في ملاحظته (بصيغة YYYY-MM-DD). لا تخترع تاريخًا.
6. المكان (place): افتراضيًا «غرفة الصف» ما لم يذكر المعلم مكانًا آخر.

أعد كائن JSON فقط بدون أي نص إضافي خارج JSON بالمفاتيح التالية بالضبط:
{
  "title": "string",
  "criterion": 4,
  "kind": "strategy",
  "classification_reason": "سبب مختصر لاختيار العنصر",
  "description": "string",
  "objectives": ["string", "string", "string"],
  "place": "غرفة الصف",
  "execution_on": ""
}`;
}

function courseSystemPrompt() {
  return `أنت مساعد لاستخراج بيانات شهادات الدورات التدريبية بدقة تامة دون أي اختراع أو تخمين.
التزم بالقواعد التالية:
1. استخرج عنوان الدورة (title) والجهة المقدمة (provider) كما وردا في الشهادة بالضبط.
2. إذا ظهر تاريخ ميلادي واضح ومؤكد في الشهادة ضعه في execution_on بصيغة YYYY-MM-DD؛ وإذا كان التاريخ هجريًا فقط أو غير مؤكد فاترك execution_on بالقيمة null ولا تخمّن التحويل.
3. ضع نص التاريخ كما ورد في الشهادة (هجريًا أو ميلاديًا) في date_label (أو null إن لم يظهر).
4. استخرج المدة في duration_value (رقم موجب) ووحدتها في duration_unit بالقيمة "hours" للساعات أو "days" للأيام فقط. لا تحوّل الأيام إلى ساعات، وإذا لم تذكر المدة فاتركهما null.
5. إذا لم تجد عنوانًا واضحًا من الشهادة ولا من ملاحظة المعلم، استخدم «دورة تدريبية (بحاجة لتأكيد العنوان)».

أعد كائن JSON فقط بدون أي نص إضافي خارج JSON بالمفاتيح التالية بالضبط:
{
  "title": "string",
  "provider": "string or null",
  "execution_on": "YYYY-MM-DD or null",
  "date_label": "string or null",
  "duration_value": 6,
  "duration_unit": "hours"
}`;
}

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

async function runGeminiGenerateContent(options: {
  apiKey: string;
  systemText?: string | undefined;
  parts: GeminiPart[];
  wantJson: boolean;
  timeoutMs: number;
  preferredModel?: string | undefined;
  preDiscoveredModels?: string[] | undefined;
}): Promise<
  | { ok: true; text: string; model: string; attempts: string[] }
  | { ok: false; status: number; reason: string; attempts: string[] }
> {
  const initialQueue: string[] = [];
  const pushUnique = (id: string) => {
    const clean = id.trim();
    if (clean && !initialQueue.includes(clean)) initialQueue.push(clean);
  };

  if (options.preferredModel) pushUnique(options.preferredModel);
  for (const m of DEFAULT_GEMINI_MODELS) pushUnique(m);
  for (const m of options.preDiscoveredModels ?? []) pushUnique(m);

  const tried = new Set<string>();
  const attempts: string[] = [];
  let lastStatus = 0;
  let lastReason = "";

  async function trySingleModel(
    model: string,
    wantJson: boolean,
  ): Promise<
    | { outcome: "ok"; text: string }
    | { outcome: "retry_plain" }
    | { outcome: "fatal"; status: number; reason: string }
    | { outcome: "next"; status: number; reason: string }
  > {
    const payload: {
      contents: Array<{ role: "user"; parts: GeminiPart[] }>;
      systemInstruction?: { parts: Array<{ text: string }> };
      generationConfig?: { responseMimeType: string };
    } = {
      contents: [{ role: "user", parts: options.parts }],
    };
    if (options.systemText) {
      payload.systemInstruction = { parts: [{ text: options.systemText }] };
    }
    if (wantJson) {
      payload.generationConfig = { responseMimeType: "application/json" };
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(
        geminiModelUrl(model),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": options.apiKey,
          },
          body: JSON.stringify(payload),
        },
        options.timeoutMs,
      );
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      const reason = isAbort
        ? "timeout"
        : sanitizeGoogleError(err instanceof Error ? err.message : "network error");
      attempts.push(`${model}: ${reason}`);
      return { outcome: "next", status: isAbort ? 504 : 0, reason };
    }

    if (response.ok) {
      const json = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
      };
      const content = json.candidates?.[0]?.content?.parts
        ?.filter((part) => !part.thought)
        .map((part) => part.text ?? "")
        .join("")
        .trim();
      if (content) {
        return { outcome: "ok", text: content };
      }
      attempts.push(`${model}: empty`);
      return { outcome: "next", status: 200, reason: "empty response" };
    }

    let reason = "";
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      reason = sanitizeGoogleError(errJson.error?.message ?? "");
    } catch {
      reason = "";
    }

    attempts.push(`${model}: ${response.status}${reason ? ` (${reason.slice(0, 60)})` : ""}`);

    if (
      response.status === 400 &&
      wantJson &&
      /(json|response_mime_type|responsemimetype)/i.test(reason)
    ) {
      return { outcome: "retry_plain" };
    }

    if (isFatalKeyError(response.status, reason)) {
      return { outcome: "fatal", status: response.status, reason };
    }

    return { outcome: "next", status: response.status, reason };
  }

  async function runQueue(queue: string[]) {
    for (const model of queue) {
      if (tried.has(model)) continue;
      tried.add(model);

      let step = await trySingleModel(model, options.wantJson);
      if (step.outcome === "retry_plain") {
        step = await trySingleModel(model, false);
      }
      if (step.outcome === "ok") {
        return { ok: true as const, text: step.text, model, attempts };
      }
      if (step.outcome === "fatal") {
        return { ok: false as const, status: step.status, reason: step.reason, attempts };
      }
      if (step.outcome === "next") {
        lastStatus = step.status;
        lastReason = step.reason;
      }
    }
    return null;
  }

  const firstPass = await runQueue(initialQueue);
  if (firstPass) return firstPass;

  // Dynamic model discovery fallback if hardcoded models all failed with non-fatal errors (e.g. 404/429/503).
  if (!options.preDiscoveredModels) {
    const discovered = await discoverAvailableModels(options.apiKey);
    if (discovered.ok && discovered.models.length > 0) {
      const freshModels = discovered.models.filter((m) => !tried.has(m)).slice(0, 4);
      const secondPass = await runQueue(freshModels);
      if (secondPass) return secondPass;
    }
  }

  return { ok: false, status: lastStatus, reason: lastReason, attempts };
}

export async function generatePortfolioDraft(
  input: GeminiDraftInput,
  extraParts: Array<{ mimeType: string; data: string }> = [],
  env?: Record<string, unknown>,
): Promise<GeminiDraftResult> {
  // Uses the owner's own Google AI Studio key stored in Lovable Secrets — never deducts Lovable AI credits.
  const apiKey = readServerEnv("GEMINI_API_KEY", env);
  if (!apiKey) {
    throw new Error(
      "لم يُضف مفتاح Google Gemini بعد. أنشئ مفتاحًا من aistudio.google.com/apikey ثم أضفه في Secrets داخل Lovable باسم GEMINI_API_KEY وأعد النشر.",
    );
  }

  const noteText = input.note.trim();
  const promptText =
    input.mode === "report"
      ? noteText
        ? `أعدّ مسودة تقرير شاهد صفي وفق القواعد المعتمدة بناءً على ملاحظة المعلم التالية والصور المرفقة:\n${noteText}`
        : "أعدّ مسودة تقرير شاهد صفي وفق القواعد المعتمدة بناءً على الصور المرفقة كشواهد داعمة للممارسة التعليمية."
      : noteText
        ? `استخرج بيانات الدورة التدريبية بدقة من الشهادة المرفقة وملاحظة المعلم التالية:\n${noteText}`
        : "استخرج بيانات الدورة التدريبية بدقة من الشهادة المرفقة دون تخمين.";

  const parts: GeminiPart[] = [
    { text: promptText },
    ...input.images.map((url) => ({ inlineData: parseImageDataUrl(url) })),
    ...extraParts.map((inlineData) => ({ inlineData })),
  ];

  const configured = readServerEnv("GEMINI_MODEL", env);
  const res = await runGeminiGenerateContent({
    apiKey,
    systemText: input.mode === "report" ? reportSystemPrompt() : courseSystemPrompt(),
    parts,
    wantJson: true,
    timeoutMs: 24_000,
    preferredModel: configured || undefined,
  });

  if (!res.ok) {
    const diagnosed = classifyGeminiFailure({
      status: res.status,
      googleReason: res.reason,
      attempts: res.attempts,
    });
    throw new Error(
      diagnosed.detail
        ? `${diagnosed.summaryArabic}\n(${diagnosed.detail})`
        : diagnosed.summaryArabic,
    );
  }

  if (input.mode === "report") {
    return { mode: "report", draft: parseGeminiJson(res.text, reportDraftSchema) };
  }
  return { mode: "course", draft: parseGeminiJson(res.text, courseDraftSchema) };
}

export async function testGeminiConnection(
  env?: Record<string, unknown>,
): Promise<GeminiConnectionDiagnostics> {
  const startedAt = Date.now();
  const apiKey = readServerEnv("GEMINI_API_KEY", env);
  if (!apiKey) {
    return {
      ok: false,
      hasKey: false,
      keyHint: "",
      workingModel: "",
      availableModels: [],
      latencyMs: Date.now() - startedAt,
      httpStatus: 0,
      summaryArabic:
        "مفتاح GEMINI_API_KEY غير موجود في Secrets داخل Lovable (أو لم يُعد نشر الموقع بعد إضافته).",
      detail: "Missing GEMINI_API_KEY",
      attempts: [],
    };
  }

  const keyHint = maskApiKey(apiKey);
  const discovered = await discoverAvailableModels(apiKey);
  const availableModels = discovered.ok ? discovered.models : [];

  if (!discovered.ok && isFatalKeyError(discovered.status, discovered.reason)) {
    const diagnosed = classifyGeminiFailure({
      status: discovered.status,
      googleReason: discovered.reason,
      attempts: [`models.list: ${discovered.status}`],
    });
    return {
      ok: false,
      hasKey: true,
      keyHint,
      workingModel: "",
      availableModels: [],
      latencyMs: Date.now() - startedAt,
      httpStatus: discovered.status,
      summaryArabic: diagnosed.summaryArabic,
      detail: diagnosed.detail,
      attempts: [`models.list: ${discovered.status}`],
    };
  }

  const configured = readServerEnv("GEMINI_MODEL", env);
  const probe = await runGeminiGenerateContent({
    apiKey,
    parts: [{ text: "أجب بكلمة واحدة فقط: جاهز" }],
    wantJson: false,
    timeoutMs: 12_000,
    preferredModel: configured || undefined,
    preDiscoveredModels: availableModels.slice(0, 6),
  });

  const latencyMs = Date.now() - startedAt;

  if (probe.ok) {
    return {
      ok: true,
      hasKey: true,
      keyHint,
      workingModel: probe.model,
      availableModels: availableModels.slice(0, 12),
      latencyMs,
      httpStatus: 200,
      summaryArabic: `Gemini متصل ويعمل بنجاح على النموذج ${probe.model} (الاستجابة خلال ${(latencyMs / 1000).toFixed(1)} ثانية).`,
      detail: availableModels.length
        ? `النماذج المتاحة لحسابك: ${availableModels.slice(0, 5).join("، ")}`
        : "",
      attempts: probe.attempts,
    };
  }

  const diagnosed = classifyGeminiFailure({
    status: probe.status,
    googleReason: probe.reason,
    attempts: probe.attempts,
  });

  return {
    ok: false,
    hasKey: true,
    keyHint,
    workingModel: "",
    availableModels: availableModels.slice(0, 12),
    latencyMs,
    httpStatus: probe.status,
    summaryArabic: diagnosed.summaryArabic,
    detail: diagnosed.detail,
    attempts: probe.attempts,
  };
}
