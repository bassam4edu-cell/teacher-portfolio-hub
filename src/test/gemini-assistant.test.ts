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
