import { describe, expect, it } from "vitest";
import { defaultSettings, type Evidence } from "@/lib/portfolio/model";
import {
  computeCriteriaCoverage,
  isStandaloneDocument,
  type OwnerContext,
} from "@/lib/portfolio/owner-admin";

describe("Owner admin coverage and alerts", () => {
  it("computes covered/empty criteria, missing weight, undated reports, and duplicates", () => {
    const settings = { ...defaultSettings, current_period: "1448-term-1" };
    const makeEvidence = (
      id: string,
      criterion: number,
      title: string,
      status: Evidence["status"] = "complete",
      extraData: Record<string, unknown> = {},
    ): Evidence =>
      ({
        id,
        version: 1,
        period_id: "1448-term-1",
        title,
        kind: "strategy",
        criterion,
        status,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        data: {
          classification_reason: "",
          additional_criteria: [],
          subject: "اللغة الإنجليزية",
          audience: "طلاب الصف الثالث الثانوي",
          objective: "",
          practice: "",
          procedures: "",
          assessment: "",
          impact: "",
          reflection: "",
          source: "",
          featured: false,
          submitted_for_review: false,
          ...extraData,
        },
      }) as Evidence;

    const ctx: OwnerContext = {
      settings,
      settingsVersion: 2,
      attachments: [],
      evidence: [
        makeEvidence("e1", 1, "تعزيز قيم التسامح"),
        makeEvidence("e2", 8, "تعزيز قيم التسامح"),
        makeEvidence("e3", 7, "توظيف التقنية"),
        makeEvidence("e4", 6, "توزيع المنهج", "complete", {
          document_only: true,
          document_pages: 1,
          public_document_asset_id: "a-pdf",
        }),
        makeEvidence("e5", 2, "تقرير مؤرشف", "archived"),
      ],
      publications: [
        {
          id: "e1",
          criterion: 1,
          period_id: "1448-term-1",
          title: "تعزيز قيم التسامح",
          report: { description: "وصف", objectives: ["هدف"], execution_on: "2026-11-16" },
          asset_ids: [],
          is_public: true,
          updated_at: "2026-11-16T00:00:00Z",
        },
        {
          id: "e2",
          criterion: 8,
          period_id: "1448-term-1",
          title: "تعزيز قيم التسامح",
          report: { description: "وصف", objectives: ["هدف"], execution_on: "2026-11-16" },
          asset_ids: [],
          is_public: true,
          updated_at: "2026-11-16T00:00:00Z",
        },
        {
          id: "e3",
          criterion: 7,
          period_id: "1448-term-1",
          title: "توظيف التقنية",
          report: { description: "وصف", objectives: ["هدف"] },
          asset_ids: [],
          is_public: true,
          updated_at: "2026-11-16T00:00:00Z",
        },
        {
          id: "e5",
          criterion: 2,
          period_id: "1448-term-1",
          title: "تقرير مؤرشف",
          report: { description: "وصف", objectives: ["هدف"], execution_on: "2026-11-10" },
          asset_ids: [],
          is_public: true,
          updated_at: "2026-11-10T00:00:00Z",
        },
      ],
    };

    expect(isStandaloneDocument(ctx.evidence[3]!)).toBe(true);
    expect(isStandaloneDocument(ctx.evidence[0]!)).toBe(false);

    const summary = computeCriteriaCoverage(ctx);
    expect(summary.coveredCount).toBe(4); // criteria 1, 6, 7, 8 (archived #2 excluded)
    expect(summary.emptyCriteria.map((c) => c.id)).toEqual([2, 3, 4, 5, 9, 10, 11]);
    expect(summary.missingWeight).toBe(65);
    expect(summary.undatedReports.map((r) => r.id)).toEqual(["e3"]);
    expect(summary.duplicateTitles).toEqual([{ title: "تعزيز قيم التسامح", criteria: [1, 8] }]);
  });
});
