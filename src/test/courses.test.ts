import { describe, expect, it } from "vitest";
import {
  courseInputSchema,
  courseTotals,
  courseDuration,
  courseUsesOriginal,
  coursesPendingOriginalPublish,
  type Course,
} from "@/lib/portfolio/courses";
import { courseCertificateImages, courseImageFilename } from "@/lib/portfolio/course-export";
describe("Course durations", () => {
  it("counts hours separately from days and unknown durations", () => {
    const rows = [
      { duration_value: 6, duration_unit: "hours" },
      { duration_value: 2, duration_unit: "days" },
      { duration_value: null, duration_unit: null },
    ] as Course[];
    expect(courseTotals(rows)).toEqual({ count: 3, hours: 6, days: 2, unknown: 1 });
    expect(courseDuration(rows[2]!)).toBe("المدة غير محددة");
  });
  it("rejects negative or unpaired durations without requiring guessed dates", () => {
    const input = { title: "دورة", duration_value: null, duration_unit: null };
    expect(courseInputSchema.parse(input).execution_on).toBeUndefined();
    expect(() => courseInputSchema.parse({ ...input, duration_value: 3 })).toThrow();
    expect(() =>
      courseInputSchema.parse({ ...input, duration_value: -1, duration_unit: "hours" }),
    ).toThrow();
  });
  it("identifies active courses displaying a separate copy instead of their original", () => {
    const doc = (id: string) => ({ id, mime: "application/pdf", sha256: "a".repeat(64), size: 10 });
    const rows = [
      {
        id: "1",
        archived: false,
        original_document: "orig-1",
        document: doc("orig-1"),
      },
      {
        id: "2",
        archived: false,
        original_document: "orig-2",
        document: doc("blur-2"),
      },
      {
        id: "3",
        archived: false,
        original_document: "orig-3",
        document: null,
      },
      {
        id: "4",
        archived: true,
        original_document: "orig-4",
        document: doc("blur-4"),
      },
      {
        id: "5",
        archived: false,
        original_document: null,
        document: null,
      },
    ] as Course[];
    expect(courseUsesOriginal(rows[0]!)).toBe(true);
    expect(courseUsesOriginal(rows[1]!)).toBe(false);
    expect(courseUsesOriginal(rows[4]!)).toBe(false);
    expect(coursesPendingOriginalPublish(rows).map((c) => c.id)).toEqual(["2", "3"]);
  });
  it("builds safe filenames and preserves image blobs when downloading a course as an image", async () => {
    expect(courseImageFilename("دورة: مهارات / التدريس", "image/png")).toBe(
      "دورة مهارات التدريس.png",
    );
    expect(courseImageFilename("شهادة", "image/jpeg", 1, 2)).toBe("شهادة - 2.jpg");
    expect(courseImageFilename("   ", "image/webp")).toBe("شهادة الدورة.webp");
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    const files = await courseCertificateImages(blob, "تقنيات التعلم");
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toBe("تقنيات التعلم.png");
    expect(files[0]!.type).toBe("image/png");
  });
});
