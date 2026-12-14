import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  FileText,
  GraduationCap,
  ImagePlus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { errorText } from "@/lib/portfolio/api";
import {
  fileToGeminiPreview,
  publishAssistedCourse,
  publishAssistedReport,
  type CourseDraft,
  type GeminiConnectionDiagnostics,
  type ReportDraft,
} from "@/lib/portfolio/gemini-assistant";
import { checkGeminiConnection, draftWithGemini } from "@/lib/portfolio/gemini-assistant.functions";
import { criterionNames, kinds, todayRiyadh, type Kind } from "@/lib/portfolio/model";
import "./gemini-assistant.css";

type Mode = "report" | "course";

export function GeminiAssistant({
  initialCriterion = null,
  onPublished,
}: {
  initialCriterion?: number | null;
  onPublished?: () => void;
}) {
  const [mode, setMode] = useState<Mode>("report");
  const [note, setNote] = useState(() =>
    initialCriterion
      ? `توثيق شاهد ضمن العنصر ${initialCriterion}: ${criterionNames[initialCriterion - 1] ?? ""}`
      : "",
  );
  const [files, setFiles] = useState<File[]>([]);
  const [reportDraft, setReportDraft] = useState<ReportDraft | null>(null);
  const [objectivesText, setObjectivesText] = useState("");
  const [courseDraft, setCourseDraft] = useState<CourseDraft | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [diag, setDiag] = useState<GeminiConnectionDiagnostics | null>(null);
  const [error, setError] = useState("");
  const [published, setPublished] = useState<{ label: string; href: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialCriterion) {
      setMode("report");
      setNote(
        `توثيق شاهد ضمن العنصر ${initialCriterion}: ${criterionNames[initialCriterion - 1] ?? ""}`,
      );
    }
  }, [initialCriterion]);

  const previews = useMemo(
    () =>
      files.map((file) => ({
        file,
        url: file.type.startsWith("image/") ? URL.createObjectURL(file) : "",
      })),
    [files],
  );

  useEffect(() => {
    return () => {
      previews.forEach((p) => {
        if (p.url) URL.revokeObjectURL(p.url);
      });
    };
  }, [previews]);

  function resetAll(nextMode = mode) {
    setMode(nextMode);
    setNote("");
    setFiles([]);
    setReportDraft(null);
    setObjectivesText("");
    setCourseDraft(null);
    setError("");
    setPublished(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    if (!picked.length) return;
    setError("");
    setPublished(null);
    if (mode === "course") {
      setFiles(picked.slice(0, 1));
    } else {
      setFiles((prev) => [...prev, ...picked].slice(0, 4));
    }
    e.target.value = "";
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }

  async function generateDraft() {
    if (!files.length && !note.trim()) {
      setError(
        mode === "report"
          ? "ارفع صورة واحدة على الأقل أو اكتب ملاحظة عن الدرس أولًا."
          : "ارفع صورة أو ملف PDF لشهادة الدورة أولًا.",
      );
      return;
    }
    setDrafting(true);
    setError("");
    setPublished(null);
    try {
      const images = await Promise.all(files.map((f) => fileToGeminiPreview(f)));
      const result = await draftWithGemini({
        data: { mode, note: note.trim(), images },
      });
      if (result.mode === "report") {
        setReportDraft(result.draft);
        setObjectivesText(result.draft.objectives.join("\n"));
        setCourseDraft(null);
      } else {
        setCourseDraft(result.draft);
        setReportDraft(null);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDrafting(false);
    }
  }

  async function publishReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportDraft) return;
    const objectives = objectivesText
      .split(/\n+/)
      .map((line) => line.replace(/^[-•*\d.)\s]+/, "").trim())
      .filter(Boolean)
      .slice(0, 5);
    if (!objectives.length) {
      setError("أضف هدفًا تعليميًا واحدًا على الأقل.");
      return;
    }
    setPublishing(true);
    setError("");
    try {
      const result = await publishAssistedReport({ ...reportDraft, objectives }, files);
      setPublished({
        label: `تم نشر التقرير «${reportDraft.title}» في الموقع بنجاح.`,
        href: `/#criteria/${result.criterion}/report/${result.id}`,
      });
      setReportDraft(null);
      setObjectivesText("");
      setFiles([]);
      setNote("");
      onPublished?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPublishing(false);
    }
  }

  async function publishCourse(e: React.FormEvent) {
    e.preventDefault();
    if (!courseDraft) return;
    setPublishing(true);
    setError("");
    try {
      await publishAssistedCourse(courseDraft, files[0] ?? null);
      setPublished({
        label: `تم حفظ ونشر الدورة «${courseDraft.title}» في صفحة الدورات بنجاح.`,
        href: "/#courses",
      });
      setCourseDraft(null);
      setFiles([]);
      setNote("");
      onPublished?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPublishing(false);
    }
  }

  async function runConnectionCheck() {
    setChecking(true);
    setError("");
    try {
      setDiag(await checkGeminiConnection());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setChecking(false);
    }
  }

  const busy = drafting || publishing;

  return (
    <section className="gemini-assistant" aria-label="مساعد Gemini للتقارير والدورات">
      <div className="gemini-header">
        <div className="gemini-header-top">
          <span className="gemini-badge">
            <Sparkles size={16} />
            مدعوم بـ Gemini
          </span>
          <button
            type="button"
            className="gemini-check-btn"
            disabled={busy || checking}
            onClick={() => void runConnectionCheck()}
          >
            <Activity size={15} />
            {checking ? "جارٍ فحص الاتصال…" : "فحص اتصال Gemini"}
          </button>
        </div>
        <h2>مساعد إعداد التقارير والدورات</h2>
        <p>
          ارفع صور الحصة أو شهادة الدورة، وسيصيغ لك Gemini المسودة كاملة وفق أسلوبك المعتمد، ثم
          تراجعها وتنشرها في موقعك بضغطة زر.
        </p>
      </div>

      {diag && (
        <div
          className={`gemini-alert ${diag.ok ? "gemini-alert-success" : "gemini-alert-error"}`}
          role="status"
        >
          <div>
            <strong>{diag.summaryArabic}</strong>
            {diag.keyHint && <div className="gemini-diag-meta">المفتاح: {diag.keyHint}</div>}
            {diag.detail && (
              <div className="gemini-diag-detail" dir="auto">
                {diag.detail}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="gemini-modes" role="tablist" aria-label="نوع المحتوى">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "report"}
          className={mode === "report" ? "active" : ""}
          disabled={busy}
          onClick={() => resetAll("report")}
        >
          <FileText size={17} />
          تقرير شاهد صفي
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "course"}
          className={mode === "course" ? "active" : ""}
          disabled={busy}
          onClick={() => resetAll("course")}
        >
          <GraduationCap size={17} />
          شهادة دورة تدريبية
        </button>
      </div>

      {error && (
        <div className="gemini-alert gemini-alert-error" role="alert">
          {error}
        </div>
      )}

      {published && (
        <div className="gemini-alert gemini-alert-success" role="status">
          <CheckCircle2 size={20} />
          <div>
            <strong>{published.label}</strong>
            <div className="gemini-success-actions">
              <a href={published.href} target="_blank" rel="noreferrer">
                عرض في الموقع <ExternalLink size={15} />
              </a>
              <button type="button" onClick={() => resetAll(mode)}>
                إضافة عنصر جديد
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="gemini-step-card">
        <h3>1. {mode === "report" ? "ارفع صور الشاهد واكتب ملاحظتك" : "ارفع شهادة الدورة"}</h3>

        <label className="gemini-upload">
          <ImagePlus size={20} />
          <span>
            {mode === "report"
              ? "اختر صور الشاهد (حتى 4 صور: JPG أو PNG أو WebP)"
              : "اختر ملف الشهادة (PDF أو صورة: JPG / PNG / WebP)"}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            multiple={mode === "report"}
            accept={
              mode === "report"
                ? "image/jpeg,image/png,image/webp"
                : "application/pdf,image/jpeg,image/png,image/webp"
            }
            disabled={busy}
            onChange={handleFilesSelected}
          />
        </label>

        {previews.length > 0 && (
          <div className="gemini-previews">
            {previews.map((item, idx) => (
              <div className="gemini-preview-item" key={`${item.file.name}-${idx}`}>
                {item.url ? (
                  <img src={item.url} alt={item.file.name} />
                ) : (
                  <div className="gemini-preview-pdf">
                    <FileText size={24} />
                    <span>{item.file.name}</span>
                  </div>
                )}
                <button
                  type="button"
                  aria-label={`إزالة ${item.file.name}`}
                  disabled={busy}
                  onClick={() => removeFile(idx)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        <label className="gemini-field">
          {mode === "report" ? "ملاحظة سريعة للمساعد (اختياري)" : "ملاحظة إضافية (اختياري)"}
          <textarea
            rows={3}
            maxLength={2000}
            disabled={busy}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              mode === "report"
                ? "مثال: توظيف استراتيجية التعلم التعاوني اليوم مع طلاب ثالث ثانوي…"
                : "مثال: أي تفاصيل إضافية غير واضحة في الشهادة إن وجدت…"
            }
          />
        </label>

        <button
          type="button"
          className="folio-primary gemini-generate-btn"
          disabled={busy}
          onClick={generateDraft}
        >
          <Sparkles size={17} />
          {drafting
            ? "جارٍ تجهيز المسودة بواسطة Gemini…"
            : reportDraft || courseDraft
              ? "إعادة صياغة المسودة بـ Gemini"
              : "جهّز المسودة بـ Gemini"}
        </button>
      </div>

      {reportDraft && (
        <form className="gemini-step-card" onSubmit={publishReport}>
          <h3>2. راجع التقرير ثم انشره في الموقع</h3>

          <label className="gemini-field">
            عنوان التقرير
            <input
              required
              maxLength={300}
              disabled={busy}
              value={reportDraft.title}
              onChange={(e) => setReportDraft({ ...reportDraft, title: e.target.value })}
            />
          </label>

          <div className="two-columns">
            <label className="gemini-field">
              عنصر الأداء
              <select
                disabled={busy}
                value={reportDraft.criterion}
                onChange={(e) =>
                  setReportDraft({ ...reportDraft, criterion: Number(e.target.value) })
                }
              >
                {criterionNames.map((name, i) => (
                  <option key={i + 1} value={i + 1}>
                    {i + 1}. {name}
                  </option>
                ))}
              </select>
            </label>

            <label className="gemini-field">
              نوع الشاهد
              <select
                disabled={busy}
                value={reportDraft.kind}
                onChange={(e) => setReportDraft({ ...reportDraft, kind: e.target.value as Kind })}
              >
                {Object.entries(kinds).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="two-columns">
            <label className="gemini-field">
              مكان التنفيذ
              <input
                required
                maxLength={120}
                disabled={busy}
                value={reportDraft.place}
                onChange={(e) => setReportDraft({ ...reportDraft, place: e.target.value })}
              />
            </label>

            <label className="gemini-field">
              تاريخ التنفيذ (اختياري)
              <div className="gemini-date-row">
                <input
                  type="date"
                  dir="ltr"
                  disabled={busy}
                  value={reportDraft.execution_on}
                  onChange={(e) => setReportDraft({ ...reportDraft, execution_on: e.target.value })}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setReportDraft({ ...reportDraft, execution_on: todayRiyadh() })}
                >
                  اليوم
                </button>
              </div>
            </label>
          </div>

          <label className="gemini-field">
            خطوات التنفيذ / الوصف
            <textarea
              required
              rows={4}
              maxLength={1800}
              disabled={busy}
              value={reportDraft.description}
              onChange={(e) => setReportDraft({ ...reportDraft, description: e.target.value })}
            />
          </label>

          <label className="gemini-field">
            الأهداف التعليمية (كل هدف في سطر — حتى 5 أهداف)
            <textarea
              required
              rows={4}
              disabled={busy}
              value={objectivesText}
              onChange={(e) => setObjectivesText(e.target.value)}
            />
          </label>

          <p className="course-editor-notice">
            الإعدادات المعتمدة تلقائيًا: المدة «حصة دراسية» · المستفيدون «طلاب الصف الثالث الثانوي»
            · تُحفظ الصور الأصلية المرفوعة دون تعديل.
          </p>

          <button type="submit" className="folio-primary" disabled={busy}>
            {publishing ? "جارٍ حفظ ونشر التقرير…" : "اعتماد ونشر التقرير في الموقع"}
          </button>
        </form>
      )}

      {courseDraft && (
        <form className="gemini-step-card" onSubmit={publishCourse}>
          <h3>2. راجع بيانات الدورة ثم انشرها</h3>

          <label className="gemini-field">
            عنوان الدورة
            <input
              required
              maxLength={300}
              disabled={busy}
              value={courseDraft.title}
              onChange={(e) => setCourseDraft({ ...courseDraft, title: e.target.value })}
            />
          </label>

          <label className="gemini-field">
            الجهة المقدمة
            <input
              maxLength={300}
              disabled={busy}
              value={courseDraft.provider ?? ""}
              onChange={(e) => setCourseDraft({ ...courseDraft, provider: e.target.value || null })}
            />
          </label>

          <div className="two-columns">
            <label className="gemini-field">
              التاريخ الميلادي (إن وُجد)
              <input
                type="date"
                dir="ltr"
                disabled={busy}
                value={courseDraft.execution_on ?? ""}
                onChange={(e) =>
                  setCourseDraft({ ...courseDraft, execution_on: e.target.value || null })
                }
              />
            </label>

            <label className="gemini-field">
              نص التاريخ كما ورد في الشهادة
              <input
                maxLength={100}
                disabled={busy}
                value={courseDraft.date_label ?? ""}
                onChange={(e) =>
                  setCourseDraft({ ...courseDraft, date_label: e.target.value || null })
                }
              />
            </label>
          </div>

          <div className="two-columns">
            <label className="gemini-field">
              المدة
              <input
                type="number"
                min="0.01"
                step="any"
                max="100000"
                disabled={busy}
                value={courseDraft.duration_value ?? ""}
                onChange={(e) => {
                  const raw = e.target.value;
                  setCourseDraft({
                    ...courseDraft,
                    duration_value: raw ? Number(raw) : null,
                    duration_unit: raw ? (courseDraft.duration_unit ?? "hours") : null,
                  });
                }}
              />
            </label>

            <label className="gemini-field">
              الوحدة
              <select
                disabled={busy || courseDraft.duration_value === null}
                value={courseDraft.duration_unit ?? "hours"}
                onChange={(e) =>
                  setCourseDraft({
                    ...courseDraft,
                    duration_unit: e.target.value as "hours" | "days",
                  })
                }
              >
                <option value="hours">ساعات</option>
                <option value="days">أيام</option>
              </select>
            </label>
          </div>

          <p className="course-editor-notice">
            وفق توجيهك المعتمد، تُنشر الشهادة الأصلية مباشرة برقم الهوية ظاهرًا دون تغبيش.
          </p>

          <button type="submit" className="folio-primary" disabled={busy}>
            {publishing ? "جارٍ حفظ ونشر الدورة…" : "حفظ ونشر الدورة في الموقع (برقم الهوية)"}
          </button>
        </form>
      )}
    </section>
  );
}
