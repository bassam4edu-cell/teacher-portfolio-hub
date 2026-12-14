import {
  courseDraftSchema,
  criteriaPromptList,
  parseGeminiJson,
  parseImageDataUrl,
  reportDraftSchema,
  type GeminiDraftInput,
  type GeminiDraftResult,
} from "./gemini-assistant";
import { kinds } from "./model";

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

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

export async function generatePortfolioDraft(input: GeminiDraftInput): Promise<GeminiDraftResult> {
  // Uses the owner's own Google AI Studio key stored in Lovable Secrets — never deducts Lovable AI credits.
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) {
    throw new Error(
      "لم يُضف مفتاح Google Gemini بعد. أنشئ مفتاحًا من aistudio.google.com/apikey ثم أضفه في Secrets داخل Lovable باسم GEMINI_API_KEY.",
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
        : "استخرج بيانات الدورة التدريبية بدقة من صورة الشهادة المرفقة دون تخمين.";

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: promptText },
    ...input.images.map((url) => ({ inlineData: parseImageDataUrl(url) })),
  ];

  const response = await fetch(GEMINI_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: input.mode === "report" ? reportSystemPrompt() : courseSystemPrompt() }],
      },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: input.mode === "course" ? 0.1 : 0.4,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!response.ok) {
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new Error(
        "مفتاح GEMINI_API_KEY غير صالح أو غير مفعّل في حساب Google AI Studio. تحقق منه في Secrets داخل Lovable.",
      );
    }
    if (response.status === 429) {
      throw new Error("تم الوصول للحد المؤقت لطلبات Gemini المجانية. انتظر دقيقة ثم أعد المحاولة.");
    }
    throw new Error(`تعذر الاتصال بـ Google Gemini (رمز الخطأ ${response.status}). أعد المحاولة.`);
  }

  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const content = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  if (!content) {
    throw new Error("لم يرجع Gemini نتيجة. أعد المحاولة أو أضف ملاحظة أوضح.");
  }

  if (input.mode === "report") {
    return { mode: "report", draft: parseGeminiJson(content, reportDraftSchema) };
  }
  return { mode: "course", draft: parseGeminiJson(content, courseDraftSchema) };
}
