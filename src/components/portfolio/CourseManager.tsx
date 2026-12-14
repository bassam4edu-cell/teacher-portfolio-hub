import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil, RotateCcw, Trash2 } from "lucide-react";
import {
  courseDate,
  courseDuration,
  courseInputSchema,
  courseDocument,
  courseUsesOriginal,
  coursesPendingOriginalPublish,
  loadCourses,
  publishOriginalCourse,
  saveCoursePackage,
  type Course,
} from "@/lib/portfolio/courses";
import { errorText, filePackage } from "@/lib/portfolio/api";
import "./courses.css";

type Draft = {
  title: string;
  provider: string;
  execution_on: string;
  date_label: string;
  duration: string;
  unit: "hours" | "days";
  is_public: boolean;
};

const blank: Draft = {
  title: "",
  provider: "",
  execution_on: "",
  date_label: "",
  duration: "",
  unit: "hours",
  is_public: true,
};

export function CourseManager() {
  const [rows, setRows] = useState<Course[]>([]);
  const [editing, setEditing] = useState<Course | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [listTab, setListTab] = useState<"active" | "archived">("active");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(true);
  const [publishOriginal, setPublishOriginal] = useState(true);
  const [withdraw, setWithdraw] = useState(false);
  const original = useRef<HTMLInputElement>(null);
  const publicCopy = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  async function refresh() {
    setRows(await loadCourses(true));
  }

  useEffect(() => {
    refresh().catch((e) => setMessage(errorText(e)));
  }, []);

  const pendingOriginals = coursesPendingOriginalPublish(rows);
  const activeCount = rows.filter((r) => !r.archived).length;
  const archivedCount = rows.filter((r) => r.archived).length;

  const visibleRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("ar");
    return rows.filter((c) => {
      if (listTab === "active" && c.archived) return false;
      if (listTab === "archived" && !c.archived) return false;
      if (!q) return true;
      return `${c.title} ${c.provider ?? ""}`.toLocaleLowerCase("ar").includes(q);
    });
  }, [rows, listTab, query]);

  function edit(course: Course | null) {
    setEditing(course);
    setDraft(
      course
        ? {
            title: course.title,
            provider: course.provider ?? "",
            execution_on: course.execution_on ?? "",
            date_label: course.date_label ?? "",
            duration: course.duration_value === null ? "" : String(course.duration_value),
            unit: course.duration_unit ?? "hours",
            is_public: course.is_public,
          }
        : { ...blank },
    );
    const usesOriginal = course ? courseUsesOriginal(course) : true;
    setReviewed(!course || usesOriginal);
    setPublishOriginal(!course || usesOriginal);
    setWithdraw(false);
    if (original.current) original.current.value = "";
    if (publicCopy.current) publicCopy.current.value = "";
    if (course) {
      requestAnimationFrame(() => {
        formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const data = courseInputSchema.parse({
        ...(editing ? { id: editing.id, version: editing.version } : {}),
        title: draft.title,
        provider: draft.provider || null,
        execution_on: draft.execution_on || null,
        date_label: draft.date_label || null,
        duration_value: draft.duration ? Number(draft.duration) : null,
        duration_unit: draft.duration ? draft.unit : null,
        is_public: draft.is_public,
      });
      const source = original.current?.files?.[0];
      const copy = publicCopy.current?.files?.[0];
      const hasOriginal = Boolean(source || editing?.original_document);
      const shouldPublishOriginal = publishOriginal && !copy && !withdraw && hasOriginal;
      if (publishOriginal && copy)
        throw Error("اختر الشهادة الأصلية أو نسخة عرض بديلة، وليس كليهما.");
      if ((shouldPublishOriginal || copy) && !reviewed)
        throw Error("أكّد اعتماد الشهادة المختارة للعرض العام قبل الحفظ.");
      await saveCoursePackage({
        operation: "upsert",
        course: data,
        ...(source ? { original: await filePackage(source) } : {}),
        ...(copy ? { public_copy: await filePackage(copy) } : {}),
        privacy_reviewed: reviewed,
        publish_original: shouldPublishOriginal,
        withdraw_document: withdraw,
      });
      await refresh();
      edit(null);
      setMessage("حُفظت الدورة ووثائقها، مع الاحتفاظ بالنسخة السابقة.");
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function publishOriginalFor(course: Course) {
    setBusy(true);
    setMessage(`جارٍ نشر الشهادة الأصلية لدورة «${course.title}»…`);
    try {
      await publishOriginalCourse(course);
      await refresh();
      if (editing?.id === course.id) edit(null);
      setMessage(
        `نُشرت الشهادة الأصلية (برقم الهوية) لدورة «${course.title}» مع حفظ النسخة السابقة.`,
      );
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function publishAllOriginals() {
    const targets = coursesPendingOriginalPublish(rows);
    if (!targets.length) return;
    setBusy(true);
    let updated = 0;
    const failed: string[] = [];
    try {
      for (const course of targets) {
        setMessage(
          `جارٍ نشر الشهادات الأصلية (برقم الهوية): ${updated + failed.length + 1} من ${targets.length}…`,
        );
        try {
          await publishOriginalCourse(course);
          updated++;
        } catch (e) {
          failed.push(`${course.title}: ${errorText(e)}`);
        }
      }
      await refresh();
      if (editing) edit(null);
      setMessage(
        failed.length
          ? `تم نشر الشهادات الأصلية لـ ${updated} دورة، وتعذّر تحديث ${failed.length}: ${failed[0]}`
          : `تم نشر الشهادات الأصلية (برقم الهوية) لـ ${updated} دورة بنجاح مع حفظ النسخ السابقة.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function archive(course: Course) {
    if (
      !course.archived &&
      !window.confirm(
        `هل تريد حذف دورة «${course.title}» من الموقع العام؟ (ستُنقل إلى المحذوفات ويمكنك استرجاعها لاحقًا).`,
      )
    ) {
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      await saveCoursePackage({
        operation: course.archived ? "restore" : "archive",
        course: { id: course.id, version: course.version },
      });
      await refresh();
      if (editing?.id === course.id) edit(null);
      setMessage(
        course.archived
          ? `تم استرجاع دورة «${course.title}» إلى الموقع العام.`
          : `تم حذف دورة «${course.title}» من الموقع العام ونقلها إلى المحذوفات.`,
      );
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function download(id: string) {
    setBusy(true);
    try {
      const blob = await courseDocument(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `أصل شهادة الدورة.${({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[blob.type]}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="course-editor">
      <h2>إدارة الدورات</h2>
      <p className="course-editor-notice">
        ابحث في الدورات وعدّل أي دورة أو احذفها من الموقع العام (مع إمكانية استرجاعها من تبويب
        المحذوفات). الملفات المدعومة: PDF وJPG وPNG وWebP حتى 20 ميجابايت.
      </p>
      {rows.length > 0 && (
        <div className="course-originals-banner">
          {pendingOriginals.length > 0 ? (
            <>
              <p>
                توجد <strong>{pendingOriginals.length}</strong> دورة نشطة تعرض حاليًا نسخة عرض
                منفصلة/مغبّشة بدلًا من الشهادة الأصلية المحفوظة (التي تتضمن رقم الهوية).
              </p>
              <button
                type="button"
                className="folio-primary"
                disabled={busy}
                onClick={publishAllOriginals}
              >
                {busy
                  ? "جارٍ تحديث الشهادات…"
                  : `نشر الشهادات الأصلية برقم الهوية لجميع الدورات (${pendingOriginals.length})`}
              </button>
            </>
          ) : (
            <p>جميع الدورات النشطة التي تتوفر لها شهادة أصلية تعرض النسخة الأصلية حاليًا.</p>
          )}
        </div>
      )}
      {message && (
        <div className="gemini-alert gemini-alert-success" role="status">
          {message}
        </div>
      )}
      <form ref={formRef} className="gemini-step-card" onSubmit={save}>
        <h3>{editing ? `تعديل الدورة: ${editing.title}` : "إضافة دورة جديدة يدويًا"}</h3>
        <label>
          عنوان الدورة
          <input
            required
            maxLength={300}
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </label>
        <label>
          الجهة المقدمة
          <input
            maxLength={300}
            value={draft.provider}
            onChange={(e) => setDraft({ ...draft, provider: e.target.value })}
          />
        </label>
        <div className="two-columns">
          <label>
            التاريخ الميلادي (للترتيب)
            <input
              type="date"
              dir="ltr"
              value={draft.execution_on}
              onChange={(e) => setDraft({ ...draft, execution_on: e.target.value })}
            />
          </label>
          <label>
            نص التاريخ كما ورد في الشهادة
            <input
              maxLength={100}
              value={draft.date_label}
              onChange={(e) => setDraft({ ...draft, date_label: e.target.value })}
              placeholder="مثال: 15/05/1448 هـ"
            />
          </label>
        </div>
        <div className="two-columns">
          <label>
            المدة
            <input
              type="number"
              min="0.01"
              step="any"
              max="100000"
              value={draft.duration}
              onChange={(e) => setDraft({ ...draft, duration: e.target.value })}
            />
          </label>
          <label>
            الوحدة
            <select
              value={draft.unit}
              onChange={(e) => setDraft({ ...draft, unit: e.target.value as "hours" | "days" })}
            >
              <option value="hours">ساعات</option>
              <option value="days">أيام</option>
            </select>
          </label>
        </div>
        <label>
          الشهادة الأصلية
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            ref={original}
          />
        </label>
        <label>
          نسخة عرض بديلة (اختياري)
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            ref={publicCopy}
            onChange={(e) => {
              if (e.target.files?.length) setPublishOriginal(false);
            }}
          />
        </label>
        <p className="course-editor-notice">
          الافتراضي المعتمد هو نشر الشهادة الأصلية كما هي (برقم الهوية ظاهرًا).
        </p>
        <label className="course-editor-check">
          <input
            type="checkbox"
            checked={publishOriginal}
            onChange={(e) => setPublishOriginal(e.target.checked)}
          />{" "}
          استخدام الشهادة الأصلية كنسخة للعرض العام (برقم الهوية)
        </label>
        <label className="course-editor-check">
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />{" "}
          أؤكد اعتماد وثيقة الشهادة المختارة للعرض العام في ملف الإنجاز
        </label>
        <label className="course-editor-check">
          <input
            type="checkbox"
            checked={draft.is_public}
            onChange={(e) => setDraft({ ...draft, is_public: e.target.checked })}
          />{" "}
          إتاحة بيانات الدورة للزوار
        </label>
        {editing?.document && (
          <label className="course-editor-check">
            <input
              type="checkbox"
              checked={withdraw}
              onChange={(e) => setWithdraw(e.target.checked)}
            />{" "}
            سحب وثيقة العرض الحالية مع حفظ أصلها
          </label>
        )}
        <div className="owner-form-actions">
          <button className="folio-primary" disabled={busy}>
            {busy ? "جارٍ الحفظ…" : editing ? "حفظ تعديلات الدورة" : "حفظ الدورة"}
          </button>
          {editing && (
            <button type="button" disabled={busy} onClick={() => edit(null)}>
              إلغاء التعديل
            </button>
          )}
        </div>
      </form>

      <div className="owner-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={listTab === "active"}
          className={listTab === "active" ? "active" : ""}
          onClick={() => setListTab("active")}
        >
          الدورات النشطة ({activeCount})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={listTab === "archived"}
          className={listTab === "archived" ? "active" : ""}
          onClick={() => setListTab("archived")}
        >
          المحذوفة / المؤرشفة ({archivedCount})
        </button>
      </div>

      <div className="owner-filters">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ابحث باسم الدورة أو الجهة…"
          aria-label="بحث في الدورات"
        />
      </div>

      {visibleRows.length === 0 ? (
        <p className="course-editor-notice">لا توجد دورات في هذا القسم.</p>
      ) : (
        visibleRows.map((course) => {
          const usesOriginal = courseUsesOriginal(course);
          const canPublishOriginal =
            !course.archived && Boolean(course.original_document) && !usesOriginal;
          const docStatus = usesOriginal
            ? "تعرض الشهادة الأصلية"
            : course.document
              ? "تعرض نسخة عرض منفصلة"
              : "دون وثيقة عرض";
          return (
            <div className="course-admin-row" key={course.id}>
              <strong>{course.title}</strong>
              <small>
                {course.provider ? `${course.provider} · ` : ""}
                {courseDate(course)} · {courseDuration(course)} · {docStatus} · النسخة{" "}
                {course.version}
              </small>
              <div className="owner-row-actions">
                <button type="button" disabled={busy} onClick={() => edit(course)}>
                  <Pencil size={14} />
                  تعديل
                </button>
                {canPublishOriginal && (
                  <button type="button" disabled={busy} onClick={() => publishOriginalFor(course)}>
                    نشر الأصل (برقم الهوية)
                  </button>
                )}
                <button
                  type="button"
                  className={course.archived ? "" : "owner-danger-btn"}
                  disabled={busy}
                  onClick={() => archive(course)}
                >
                  {course.archived ? (
                    <>
                      <RotateCcw size={14} />
                      استرجاع للموقع
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} />
                      حذف من الموقع
                    </>
                  )}
                </button>
                {course.original_document && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => download(course.original_document!)}
                  >
                    تنزيل الأصل
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
