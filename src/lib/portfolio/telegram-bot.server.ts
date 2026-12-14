import type { SupabaseClient } from "@supabase/supabase-js";
import {
  generatePortfolioDraft,
  readServerEnv,
  testGeminiConnection,
} from "./gemini-assistant.server";
import {
  criterionNames,
  defaultSettings,
  todayRiyadh,
  type Evidence,
  type Settings,
} from "./model";
import { computeCriteriaCoverage, type OwnerContext, type OwnerPublication } from "./owner-admin";
import { reportDefaults } from "./simple-report";

type TelegramPhotoSize = { file_id: string; file_size?: number; width: number; height: number };
type TelegramDocument = {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
};
type TelegramMessage = {
  message_id: number;
  from?: { id: number; first_name?: string; username?: string };
  chat: { id: number };
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
};
type TelegramCallbackQuery = {
  id: string;
  from: { id: number };
  message?: { message_id: number; chat: { id: number }; text?: string };
  data?: string;
};
export type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
};

type ExecutionCtx = { waitUntil?: (promise: Promise<unknown>) => void } | undefined;

const MAX_TELEGRAM_BYTES = 18 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return toHex(new Uint8Array(digest));
}

export async function deriveWebhookSecret(
  botToken: string,
  explicitSecret?: string,
): Promise<string> {
  const custom = explicitSecret?.trim();
  if (custom) return custom;
  const hash = await sha256Hex(new TextEncoder().encode(`portfolio-telegram-webhook:${botToken}`));
  return hash.slice(0, 48);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function detectTelegramIntent(input: {
  mime?: string;
  caption?: string;
}): "course" | "report" {
  if (input.mime === "application/pdf") return "course";
  const text = (input.caption ?? "").trim();
  if (/(دور[ةه]|شهاد[ةه]|تدريب|ساع[ةه]|course|certificate)/i.test(text)) return "course";
  return "report";
}

export function parseTelegramCallback(
  data: string | undefined,
): { action: "pub_rep" | "del_rep" | "pub_crs" | "del_crs"; id: string } | null {
  if (!data) return null;
  const match = /^(pub_rep|del_rep|pub_crs|del_crs):([0-9a-f-]{36})$/i.exec(data.trim());
  if (!match) return null;
  return {
    action: match[1] as "pub_rep" | "del_rep" | "pub_crs" | "del_crs",
    id: match[2]!,
  };
}

async function telegramApi<T = unknown>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.description || `Telegram API error (${res.status})`);
  }
  return json.result as T;
}

async function sendTelegramMessage(
  token: string,
  chatId: number,
  text: string,
  extra?: Record<string, unknown>,
) {
  return telegramApi(token, "sendMessage", {
    chat_id: chatId,
    text,
    ...extra,
  });
}

async function downloadTelegramFile(
  token: string,
  fileId: string,
  fallbackMime: string,
  fallbackName: string,
) {
  const meta = await telegramApi<{ file_path?: string; file_size?: number }>(token, "getFile", {
    file_id: fileId,
  });
  if (!meta.file_path) throw new Error("تعذر قراءة مسار الملف من تيليجرام.");
  if (meta.file_size && meta.file_size > MAX_TELEGRAM_BYTES) {
    throw new Error("حجم الملف أكبر من الحد المسموح (18 ميجابايت).");
  }
  const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${meta.file_path}`);
  if (!fileRes.ok) throw new Error("تعذر تنزيل الملف من خوادم تيليجرام.");
  const bytes = new Uint8Array(await fileRes.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_TELEGRAM_BYTES) {
    throw new Error("حجم الملف غير صالح.");
  }
  let mime = fallbackMime;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = "image/jpeg";
  else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    mime = "image/png";
  else if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  )
    mime = "application/pdf";
  else if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    mime = "image/webp";

  if (!ALLOWED_MIME.has(mime)) {
    throw new Error("الصيغ المدعومة فقط هي الصور (JPG، PNG، WebP) وملفات PDF.");
  }

  return {
    name: fallbackName,
    mime,
    bytes,
    base64: bytesToBase64(bytes),
    sha256: await sha256Hex(bytes),
  };
}

async function withEphemeralAgentKey<T>(
  fn: (ctx: { admin: SupabaseClient; key: string }) => Promise<T>,
): Promise<T> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const key = toHex(raw);
  const tokenHash = await sha256Hex(new TextEncoder().encode(key));
  const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();

  const { data: inserted, error } = await admin
    .from("portfolio_keys")
    .insert({
      token_hash: tokenHash,
      label: "Ephemeral Telegram bot action",
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  if (error || !inserted?.id) {
    throw new Error("تعذر تهيئة صلاحية الحفظ في قاعدة البيانات.");
  }

  try {
    return await fn({ admin, key });
  } finally {
    await admin.from("portfolio_keys").delete().eq("id", inserted.id);
  }
}

async function loadServerOwnerContext(admin: SupabaseClient, key: string): Promise<OwnerContext> {
  const { data, error } = await admin.rpc("portfolio_agent_context", { p_key: key });
  if (error) throw new Error(error.message);
  const payload = data as {
    settings: { version: number; data: Partial<Settings> } | null;
    evidence: Evidence[] | null;
    attachments: OwnerContext["attachments"] | null;
    publications: OwnerPublication[] | null;
  };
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

async function handleStatusCommand(token: string, chatId: number) {
  await withEphemeralAgentKey(async ({ admin, key }) => {
    const ctx = await loadServerOwnerContext(admin, key);
    const { data: coursesData } = await admin.rpc("portfolio_courses_view", {
      p_owner: false,
      p_key: key,
    });
    const coursesCount = Array.isArray(coursesData) ? coursesData.length : 0;
    const summary = computeCriteriaCoverage(ctx);
    const emptyText = summary.emptyCriteria.length
      ? summary.emptyCriteria
          .map((c) => `• العنصر ${String(c.id).padStart(2, "0")}: ${c.name} (${c.weight}%)`)
          .join("\n")
      : "ممتاز! جميع العناصر الـ 11 مغطاة.";
    const text = [
      "📊 ملخص ملف الإنجاز الحالي:",
      `• العناصر المغطاة: ${summary.coveredCount} من ${summary.rows.length}`,
      `• التقارير المنشورة: ${ctx.publications.filter((p) => p.is_public).length}`,
      `• الدورات التدريبية: ${coursesCount}`,
      "",
      summary.emptyCriteria.length
        ? `⚠️ العناصر الفارغة (وزنها ${summary.missingWeight}%):\n${emptyText}`
        : emptyText,
      "",
      "أرسل صورة شاهد أو ملف PDF لشهادة دورة وسأجهّزها للنشر فورًا.",
    ].join("\n");
    await sendTelegramMessage(token, chatId, text);
  });
}

async function handleMediaMessage(
  token: string,
  msg: TelegramMessage,
  origin: string,
  env?: Record<string, unknown>,
) {
  const chatId = msg.chat.id;
  const caption = (msg.caption ?? "").trim();

  let fileId = "";
  let fallbackMime = "image/jpeg";
  let fallbackName = "telegram-upload.jpg";

  if (msg.photo?.length) {
    const largest = msg.photo[msg.photo.length - 1]!;
    fileId = largest.file_id;
  } else if (msg.document) {
    fileId = msg.document.file_id;
    fallbackMime = msg.document.mime_type || "application/pdf";
    fallbackName = msg.document.file_name || "certificate.pdf";
  }

  const intent = detectTelegramIntent({ mime: fallbackMime, caption });

  await sendTelegramMessage(
    token,
    chatId,
    intent === "course"
      ? "⏳ جارٍ قراءة الشهادة واستخراج بيانات الدورة بواسطة Gemini…"
      : "⏳ جارٍ تحليل الصورة وإعداد مسودة التقرير بواسطة Gemini…",
  );

  const file = await downloadTelegramFile(token, fileId, fallbackMime, fallbackName);
  const effectiveMode = file.mime === "application/pdf" ? "course" : intent;

  const result = await generatePortfolioDraft(
    { mode: effectiveMode, note: caption, images: [] },
    [{ mimeType: file.mime, data: file.base64 }],
    env,
  );

  if (result.mode === "report") {
    const draft = result.draft;
    const saved = await withEphemeralAgentKey(async ({ admin, key }) => {
      const ctx = await loadServerOwnerContext(admin, key);
      const periodId = ctx.settings.current_period || ctx.settings.periods[0]?.id;
      if (!periodId) throw new Error("لم تُحدد فترة دراسية حالية في إعدادات الملف.");

      const { data, error } = await admin.rpc("portfolio_import", {
        p_key: key,
        p_package: {
          schema_version: 1,
          request_id: `tg-rep-${crypto.randomUUID()}`,
          operation: "create",
          evidence: {
            period_id: periodId,
            title: draft.title,
            kind: draft.kind,
            criterion: draft.criterion,
            status: "draft",
            data: {
              subject: ctx.settings.teacher.subject || "اللغة الإنجليزية",
              audience: reportDefaults.audience,
              place: draft.place || "غرفة الصف",
              execution_on: draft.execution_on || todayRiyadh(),
              report_on: todayRiyadh(),
              classification_reason:
                draft.classification_reason ||
                `توثيق ضمن العنصر ${draft.criterion}: ${criterionNames[draft.criterion - 1]}`,
              objective: draft.objectives.join("\n"),
              practice: draft.description,
              procedures: draft.description,
              source: "بوت تيليجرام (Gemini) — مع الصورة الأصلية",
              additional_criteria: [],
            },
          },
          attachments: [
            {
              name: file.name,
              mime: file.mime,
              base64: file.base64,
              sha256: file.sha256,
            },
          ],
        },
      });
      if (error) throw new Error(error.message);
      return data as { id: string; version: number };
    });

    const preview = [
      "📝 مسودة التقرير جاهزة للمراجعة:",
      "",
      `📌 العنوان: ${draft.title}`,
      `📂 العنصر: ${String(draft.criterion).padStart(2, "0")} — ${criterionNames[draft.criterion - 1]}`,
      `📅 التاريخ: ${draft.execution_on || todayRiyadh()}`,
      `📍 المكان: ${draft.place || "غرفة الصف"}`,
      "",
      `📖 الوصف:\n${draft.description}`,
      "",
      `🎯 الأهداف:\n${draft.objectives.map((o) => `• ${o}`).join("\n")}`,
      "",
      "اختر إجراءً:",
    ].join("\n");

    await sendTelegramMessage(token, chatId, preview, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ اعتماد ونشر في الموقع", callback_data: `pub_rep:${saved.id}` },
            { text: "❌ إلغاء", callback_data: `del_rep:${saved.id}` },
          ],
        ],
      },
    });
    return;
  }

  // Course mode
  const draft = result.draft;
  const saved = await withEphemeralAgentKey(async ({ admin, key }) => {
    const { data, error } = await admin.rpc("portfolio_course_import", {
      p_key: key,
      p_package: {
        schema_version: 1,
        request_id: `tg-crs-${crypto.randomUUID()}`,
        operation: "upsert",
        course: {
          title: draft.title,
          provider: draft.provider,
          execution_on: draft.execution_on,
          date_label: draft.date_label,
          duration_value: draft.duration_value,
          duration_unit: draft.duration_unit,
          is_public: false,
          source: "بوت تيليجرام (Gemini) — من شهادة المعلم",
        },
        original: {
          name: file.name,
          mime: file.mime,
          base64: file.base64,
          sha256: file.sha256,
        },
        publish_original: true,
        privacy_reviewed: true,
      },
    });
    if (error) throw new Error(error.message);
    return data as { id: string; version: number };
  });

  const durText =
    draft.duration_value !== null && draft.duration_unit !== null
      ? `${draft.duration_value} ${draft.duration_unit === "hours" ? "ساعة تدريبية" : "يوم تدريبي"}`
      : "غير محددة";

  const preview = [
    "🎓 بيانات الدورة المستخرجة من الشهادة:",
    "",
    `📌 الدورة: ${draft.title}`,
    `🏛️ الجهة: ${draft.provider || "غير محددة"}`,
    `📅 التاريخ: ${draft.execution_on || draft.date_label || "غير محدد"}`,
    `⏱️ المدة: ${durText}`,
    "🪪 الشهادة الأصلية محفوظة برقم الهوية ظاهرًا.",
    "",
    `سيظهر الرابط بعد النشر في: ${origin}/#courses`,
  ].join("\n");

  await sendTelegramMessage(token, chatId, preview, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "✅ اعتماد ونشر الدورة", callback_data: `pub_crs:${saved.id}` },
          { text: "❌ إلغاء", callback_data: `del_crs:${saved.id}` },
        ],
      ],
    },
  });
}

async function handleCallback(token: string, query: TelegramCallbackQuery, origin: string) {
  const parsed = parseTelegramCallback(query.data);
  const chatId = query.message?.chat.id;
  if (!parsed || !chatId) {
    await telegramApi(token, "answerCallbackQuery", { callback_query_id: query.id });
    return;
  }

  await telegramApi(token, "answerCallbackQuery", {
    callback_query_id: query.id,
    text: "جارٍ التنفيذ…",
  });

  if (parsed.action === "pub_rep") {
    const published = await withEphemeralAgentKey(async ({ admin, key }) => {
      const { data: ev, error: evErr } = await admin
        .from("portfolio_evidence")
        .select("*")
        .eq("id", parsed.id)
        .single();
      if (evErr || !ev) throw new Error("لم يتم العثور على مسودة التقرير.");
      const evidence = ev as Evidence;

      const { data: updated, error: updErr } = await admin.rpc("portfolio_import", {
        p_key: key,
        p_package: {
          schema_version: 1,
          request_id: `tg-pub-upd-${crypto.randomUUID()}`,
          operation: "update",
          evidence: {
            id: evidence.id,
            version: evidence.version,
            status: "complete",
          },
        },
      });
      if (updErr) throw new Error(updErr.message);
      const nextVer = (updated as { version: number }).version;

      const { data: atts } = await admin
        .from("portfolio_attachments")
        .select("id, mime")
        .eq("evidence_id", evidence.id);
      const assetIds = (atts ?? [])
        .filter((a) => ["image/jpeg", "image/png", "image/webp"].includes(String(a.mime)))
        .map((a) => String(a.id));

      const objectives = (evidence.data.objective || "")
        .split(/\n+/)
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 5);

      const { error: pubErr } = await admin.rpc("portfolio_agent_publish", {
        p_key: key,
        p_package: {
          request_id: `tg-pub-${crypto.randomUUID()}`,
          id: evidence.id,
          version: nextVer,
          report: {
            description: evidence.data.practice || evidence.title,
            objectives: objectives.length ? objectives : [evidence.title],
            place: evidence.data.place || "غرفة الصف",
            duration: reportDefaults.duration,
            audience: reportDefaults.audience,
            field: "تعليم",
            ...(evidence.data.execution_on ? { execution_on: evidence.data.execution_on } : {}),
          },
          asset_ids: assetIds,
        },
      });
      if (pubErr) throw new Error(pubErr.message);
      return { id: evidence.id, criterion: evidence.criterion, title: evidence.title };
    });

    await sendTelegramMessage(
      token,
      chatId,
      `✅ تم نشر التقرير «${published.title}» في موقعك بنجاح!\n🔗 ${origin}/#criteria/${published.criterion}/report/${published.id}`,
    );
    return;
  }

  if (parsed.action === "del_rep") {
    await withEphemeralAgentKey(async ({ admin, key }) => {
      const { data: ev } = await admin
        .from("portfolio_evidence")
        .select("id, version")
        .eq("id", parsed.id)
        .maybeSingle();
      if (!ev) return;
      await admin.rpc("portfolio_import", {
        p_key: key,
        p_package: {
          schema_version: 1,
          request_id: `tg-del-${crypto.randomUUID()}`,
          operation: "archive",
          evidence: { id: ev.id, version: ev.version },
        },
      });
    });
    await sendTelegramMessage(token, chatId, "🗑️ تم إلغاء المسودة وعدم نشرها.");
    return;
  }

  if (parsed.action === "pub_crs") {
    const title = await withEphemeralAgentKey(async ({ admin, key }) => {
      const { data: c, error } = await admin
        .from("portfolio_courses")
        .select("id, version, title")
        .eq("id", parsed.id)
        .single();
      if (error || !c) throw new Error("لم يتم العثور على مسودة الدورة.");
      const { error: pubErr } = await admin.rpc("portfolio_course_import", {
        p_key: key,
        p_package: {
          schema_version: 1,
          request_id: `tg-cpub-${crypto.randomUUID()}`,
          operation: "upsert",
          course: { id: c.id, version: c.version, is_public: true },
          publish_original: true,
          privacy_reviewed: true,
        },
      });
      if (pubErr) throw new Error(pubErr.message);
      return String(c.title);
    });

    await sendTelegramMessage(
      token,
      chatId,
      `✅ تم نشر دورة «${title}» بشهادتها الأصلية في موقعك!\n🔗 ${origin}/#courses`,
    );
    return;
  }

  if (parsed.action === "del_crs") {
    await withEphemeralAgentKey(async ({ admin, key }) => {
      const { data: c } = await admin
        .from("portfolio_courses")
        .select("id, version")
        .eq("id", parsed.id)
        .maybeSingle();
      if (!c) return;
      await admin.rpc("portfolio_course_import", {
        p_key: key,
        p_package: {
          schema_version: 1,
          request_id: `tg-cdel-${crypto.randomUUID()}`,
          operation: "archive",
          course: { id: c.id, version: c.version },
        },
      });
    });
    await sendTelegramMessage(token, chatId, "🗑️ تم إلغاء مسودة الدورة وعدم نشرها.");
  }
}

async function handleGeminiTestCommand(
  token: string,
  chatId: number,
  env?: Record<string, unknown>,
) {
  await sendTelegramMessage(token, chatId, "🔍 جارٍ فحص اتصال Google Gemini…");
  const diag = await testGeminiConnection(env);
  if (diag.ok) {
    const lines = [
      `✅ ${diag.summaryArabic}`,
      diag.keyHint ? `🔑 المفتاح: ${diag.keyHint}` : "",
      diag.detail ? `📋 ${diag.detail}` : "",
    ].filter(Boolean);
    await sendTelegramMessage(token, chatId, lines.join("\n"));
    return;
  }
  const lines = [
    `❌ مشكلة في اتصال Gemini:\n${diag.summaryArabic}`,
    diag.keyHint ? `🔑 المفتاح: ${diag.keyHint}` : "",
    diag.detail ? `ℹ️ التفاصيل التقنية:\n${diag.detail}` : "",
  ].filter(Boolean);
  await sendTelegramMessage(token, chatId, lines.join("\n\n"));
}

async function processUpdate(
  token: string,
  update: TelegramUpdate,
  origin: string,
  env?: Record<string, unknown>,
) {
  const ownerIdRaw = readServerEnv("TELEGRAM_OWNER_ID", env);
  const allowedIds = new Set(
    ownerIdRaw
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );

  const senderId = String(update.message?.from?.id ?? update.callback_query?.from.id ?? "");
  const chatId = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
  if (!chatId) return;

  const text = (update.message?.text ?? "").trim();

  // Always allow /id so the owner can easily discover their numeric Telegram ID during setup.
  if (text === "/id") {
    await sendTelegramMessage(
      token,
      chatId,
      `رقم حسابك في تيليجرام (TELEGRAM_OWNER_ID) هو:\n${senderId}`,
    );
    return;
  }

  if (allowedIds.size === 0) {
    await sendTelegramMessage(
      token,
      chatId,
      `البوت متصل لكن لم يُضف TELEGRAM_OWNER_ID في Secrets داخل Lovable بعد.\nرقم حسابك هو: ${senderId}\nأضفه باسم TELEGRAM_OWNER_ID ثم أعد النشر.`,
    );
    return;
  }

  if (!allowedIds.has(senderId)) {
    await sendTelegramMessage(token, chatId, "عذرًا، هذا البوت خاص بمالك ملف الإنجاز فقط.");
    return;
  }

  try {
    if (update.callback_query) {
      await handleCallback(token, update.callback_query, origin);
      return;
    }

    const msg = update.message;
    if (!msg) return;

    if (msg.photo?.length || msg.document) {
      await handleMediaMessage(token, msg, origin, env);
      return;
    }

    if (text === "/status" || text === "النواقص" || text === "الحالة") {
      await handleStatusCommand(token, chatId);
      return;
    }

    if (text === "/test" || text === "/gemini" || text === "فحص" || text === "اختبار") {
      await handleGeminiTestCommand(token, chatId, env);
      return;
    }

    await sendTelegramMessage(
      token,
      chatId,
      [
        "👋 أهلًا بك في بوت ملف الإنجاز المهني!",
        "",
        "• لإضافة تقرير شاهد صفي: أرسل صورة الحصة (مع ملاحظة قصيرة اختيارية).",
        "• لإضافة دورة تدريبية: أرسل ملف PDF للشهادة (أو صورة الشهادة واكتب «دورة» في الوصف).",
        "• لمعرفة العناصر الناقصة في ملفك: أرسل /status أو كلمة «النواقص».",
        "• لفحص اتصال Gemini ومعرفة أي مشكلة: أرسل /test أو كلمة «فحص».",
      ].join("\n"),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "حدث خطأ غير متوقع.";
    await sendTelegramMessage(token, chatId, `⚠️ تعذر إكمال الطلب:\n${message}`).catch(() => {});
  }
}

export async function handleTelegramWebhook(
  request: Request,
  ctx?: ExecutionCtx,
  env?: Record<string, unknown>,
): Promise<Response> {
  const token = readServerEnv("TELEGRAM_BOT_TOKEN", env);
  if (!token) {
    return new Response("Telegram bot is not configured", { status: 503 });
  }

  const expectedSecret = await deriveWebhookSecret(
    token,
    readServerEnv("TELEGRAM_WEBHOOK_SECRET", env),
  );
  const receivedSecret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!constantTimeEqual(receivedSecret, expectedSecret)) {
    return new Response("Forbidden", { status: 403 });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  const origin = new URL(request.url).origin;
  const work = processUpdate(token, update, origin, env).catch((err) => {
    console.error("[TelegramBot]", err);
  });

  if (ctx?.waitUntil) {
    ctx.waitUntil(work);
  } else {
    await work;
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function getTelegramBotStatusServer() {
  const token = readServerEnv("TELEGRAM_BOT_TOKEN");
  const ownerId = readServerEnv("TELEGRAM_OWNER_ID");
  const hasGeminiKey = Boolean(readServerEnv("GEMINI_API_KEY"));

  if (!token) {
    return {
      hasToken: false,
      hasOwnerId: Boolean(ownerId),
      hasGeminiKey,
      botUsername: "",
      webhookUrl: "",
      lastError: "",
    };
  }

  try {
    const [me, info] = await Promise.all([
      telegramApi<{ username?: string }>(token, "getMe"),
      telegramApi<{ url?: string; last_error_message?: string }>(token, "getWebhookInfo"),
    ]);
    return {
      hasToken: true,
      hasOwnerId: Boolean(ownerId),
      hasGeminiKey,
      botUsername: me.username ?? "",
      webhookUrl: info.url ?? "",
      lastError: info.last_error_message ?? "",
    };
  } catch (err) {
    return {
      hasToken: true,
      hasOwnerId: Boolean(ownerId),
      hasGeminiKey,
      botUsername: "",
      webhookUrl: "",
      lastError: err instanceof Error ? err.message : "تعذر التحقق من حالة البوت.",
    };
  }
}

export async function registerTelegramWebhookServer(origin: string) {
  const token = readServerEnv("TELEGRAM_BOT_TOKEN");
  if (!token) {
    throw new Error("أضف TELEGRAM_BOT_TOKEN في Secrets داخل Lovable أولًا ثم أعد النشر.");
  }
  const cleanOrigin = origin.replace(/\/+$/, "");
  if (!cleanOrigin.startsWith("https://")) {
    throw new Error("يتطلب تيليجرام رابط موقع HTTPS منشور لتفعيل الربط.");
  }
  const webhookUrl = `${cleanOrigin}/api/telegram`;
  const secretToken = await deriveWebhookSecret(token, readServerEnv("TELEGRAM_WEBHOOK_SECRET"));

  await telegramApi(token, "setWebhook", {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });

  return getTelegramBotStatusServer();
}
