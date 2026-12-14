import { describe, expect, it } from "vitest";
import {
  courseDraftSchema,
  geminiDraftInputSchema,
  parseGeminiJson,
  parseImageDataUrl,
  reportDraftSchema,
} from "@/lib/portfolio/gemini-assistant";

describe("Gemini assistant schemas and JSON parsing", () => {
  it("parses fenced JSON report drafts and applies defaults", () => {
    const raw = `\`\`\`json
    {
      "title": "توظيف استراتيجية التعلم بالأقران في تدريس اللغة الإنجليزية",
      "criterion": 4,
      "kind": "strategy",
      "classification_reason": "توثيق تنويع استراتيجيات التدريس الصفي",
      "description": "تقوم الاستراتيجية على تعاون الطلاب في ثنائيات لممارسة مهارات اللغة الإنجليزية.",
      "objectives": ["تعزيز التعلم التشاركي", "تنمية مهارات التحدث باللغة الإنجليزية"],
      "place": "غرفة الصف",
      "execution_on": ""
    }
    \`\`\``;
    const draft = parseGeminiJson(raw, reportDraftSchema);
    expect(draft.criterion).toBe(4);
    expect(draft.kind).toBe("strategy");
    expect(draft.objectives).toHaveLength(2);
    expect(draft.execution_on).toBe("");
  });

  it("rejects out-of-range criteria or empty objectives", () => {
    expect(() =>
      parseGeminiJson(
        JSON.stringify({
          title: "عنوان",
          criterion: 12,
          kind: "strategy",
          description: "وصف",
          objectives: ["هدف"],
        }),
        reportDraftSchema,
      ),
    ).toThrow();
    expect(() =>
      parseGeminiJson(
        JSON.stringify({
          title: "عنوان",
          criterion: 4,
          kind: "strategy",
          description: "وصف",
          objectives: [],
        }),
        reportDraftSchema,
      ),
    ).toThrow();
  });

  it("normalizes unpaired course durations to null without inventing units", () => {
    const parsed = parseGeminiJson(
      JSON.stringify({
        title: "دورة تدريبية",
        provider: "مركز تدريب",
        execution_on: null,
        date_label: "15/05/1448 هـ",
        duration_value: 10,
        duration_unit: null,
      }),
      courseDraftSchema,
    );
    expect(parsed.duration_value).toBeNull();
    expect(parsed.duration_unit).toBeNull();
    expect(parsed.date_label).toBe("15/05/1448 هـ");
  });

  it("validates allowed data URL image inputs and extracts Gemini inlineData parts", () => {
    expect(
      geminiDraftInputSchema.parse({
        mode: "report",
        note: "ملاحظة",
        images: ["data:image/jpeg;base64,/9j/4AAQ"],
      }).images,
    ).toHaveLength(1);
    expect(parseImageDataUrl("data:image/png;base64,iVBORw==")).toEqual({
      mimeType: "image/png",
      data: "iVBORw==",
    });
    expect(() =>
      geminiDraftInputSchema.parse({
        mode: "report",
        note: "",
        images: ["https://evil.example/a.jpg"],
      }),
    ).toThrow();
    expect(() => parseImageDataUrl("data:text/html;base64,PGh0bWw+")).toThrow();
  });
});

describe("Gemini server model discovery, sanitization, and diagnostics", () => {
  it("filters out non-text models and prioritizes fast free-tier Flash models", async () => {
    const { pickDiscoverableGeminiModels } =
      await import("@/lib/portfolio/gemini-assistant.server");
    const picked = pickDiscoverableGeminiModels([
      { name: "models/gemini-3.8-flash-tts", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.1-flash-image", supportedGenerationMethods: ["generateContent"] },
      { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
      { name: "models/gemini-4-hydrogen", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.8-live", supportedGenerationMethods: ["bidiGenerateContent"] },
    ]);
    expect(picked).toEqual(["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen"]);
  });

  it("strips accidental quotes from Secrets and never leaks API keys in errors", async () => {
    const { classifyGeminiFailure, maskApiKey, readServerEnv, sanitizeGoogleError } =
      await import("@/lib/portfolio/gemini-assistant.server");

    expect(
      readServerEnv("FAKE_SECRET_TEST", { FAKE_SECRET_TEST: '  "AIzaTestKey1234567890"  ' }),
    ).toBe("AIzaTestKey1234567890");
    expect(maskApiKey("AIzaSy1234567890abcd")).toBe("AIza…abcd (20 حرفًا)");
    expect(sanitizeGoogleError("Invalid key AIzaSySECRETVALUE1234567890 in header")).not.toContain(
      "SECRETVALUE",
    );

    const leaked = classifyGeminiFailure({
      status: 403,
      googleReason: "Your API key was reported as leaked. Please use another API key.",
      attempts: ["gemini-3.5-flash-lite: 403"],
    });
    expect(leaked.summaryArabic).toContain("ظهر علنًا");

    const freeTier = classifyGeminiFailure({
      status: 403,
      googleReason: "Free tier is not available for this project.",
      attempts: ["gemini-3.5-flash-lite: 403"],
    });
    expect(freeTier.summaryArabic).toContain("الخطة المجانية");
  });

  it("falls back across 503/404 responses and succeeds via dynamic model discovery", async () => {
    const { generatePortfolioDraft } = await import("@/lib/portfolio/gemini-assistant.server");
    const originalFetch = globalThis.fetch;
    const calledUrls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calledUrls.push(url);

      if (url.includes("/v1beta/models?pageSize=100")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-custom-flash-exp",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("gemini-custom-flash-exp:generateContent")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: "توظيف استراتيجية التعلم التعاوني",
                        criterion: 4,
                        kind: "strategy",
                        classification_reason: "تنويع استراتيجيات التدريس",
                        description: "تقوم الاستراتيجية على العمل الجماعي المنظم بين الطلاب.",
                        objectives: ["تعزيز المشاركة الصفية"],
                        place: "غرفة الصف",
                        execution_on: "",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ error: { message: "Model overloaded" } }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const result = await generatePortfolioDraft(
        { mode: "report", note: "التعلم التعاوني", images: [] },
        [],
        { GEMINI_API_KEY: "AIzaSyTestFallbackKey12345678" },
      );
      expect(result.mode).toBe("report");
      expect(result.draft.title).toBe("توظيف استراتيجية التعلم التعاوني");
      expect(calledUrls.some((u) => u.includes("/v1beta/models?pageSize=100"))).toBe(true);
      expect(calledUrls.some((u) => u.includes("gemini-custom-flash-exp:generateContent"))).toBe(
        true,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
