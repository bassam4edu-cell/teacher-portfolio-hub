import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, ImagePlus, Pencil, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { attachmentUrl, errorText } from "@/lib/portfolio/api";
import { draftWithGemini } from "@/lib/portfolio/gemini-assistant.functions";
import {
  criterionNames,
  kinds,
  todayRiyadh,
  type Attachment,
  type Evidence,
  type Kind,
} from "@/lib/portfolio/model";
import {
  archiveEvidenceRecord,
  isStandaloneDocument,
  restoreEvidenceRecord,
  updatePublishedReport,
  type OwnerContext,
  type OwnerPublication,
} from "@/lib/portfolio/owner-admin";

type EditState = {
  evidence: Evidence;
  title: string;
  criterion: number;
  kind: Kind;
  place: string;
  execution_on: string;
  description: string;
  objectivesText: string;
  keepAssetIds: string[];
  existingAttachments: Attachment[];
};

function AttachmentThumb({ attachment }: { attachment: Attachment }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    let allocated = "";
    attachmentUrl(attachment)
      .then((u) => {
        allocated = u;
        if (active) setUrl(u);
        else if (u.startsWith("blob:")) URL.revokeObjectURL(u);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (allocated.startsWith("blob:")) URL.revokeObjectURL(allocated);
    };
  }, [attachment]);
  return url ? <img src={url} alt={attachment.name} /> : <span>…</span>;
}

export function ReportManager({
  context,
  initialCriterion = null,
  onChanged,
}: {
  context: OwnerContext;
  initialCriterion?: number | null;
  onChanged: () => Promise<void>;
}) {
  const [filterStatus, setFilterStatus] = useState<"active" | "archived">("active");
  const [filterCriterion, setFilterCriterion] = useState<number>(initialCriterion ?? 0);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<EditState | null>(null);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [improving, setImproving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (initialCriterion) setFilterCriterion(initialCriterion);
  }, [initialCriterion]);

  const pubById = useMemo(
    () => new Map<string, OwnerPublication>(context.publications.map((p) => [p.id, p])),
    [context.publications],
  );

  const reportRecords = useMemo(
    () =>
      context.evidence
        .filter((e) => !isStandaloneDocument(e))
        .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || "")),
    [context.evidence],
  );

  const activeCount = reportRecords.filter((e) => e.status !== "archived").length;
  const archivedCount = reportRecords.filter((e) => e.status === "archived").length;

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("ar");
    return reportRecords.filter((e) => {
      const isArchived = e.status === "archived";
      if (filterStatus === "active" && isArchived) return false;
      if (filterStatus === "archived" && !isArchived) return false;
      if (filterCriterion > 0 && e.criterion !== filterCriterion) return false;
      if (!q) return true;
      const pub = pubById.get(e.id);
      const hay = `${e.title} ${pub?.report?.description ?? ""} ${criterionNames[e.criterion - 1] ?? ""}`;
      return hay.toLocaleLowerCase("ar").includes(q);
    });
  }, [reportRecords, filterStatus, filterCriterion, query, pubById]);

  function startEdit(evidence: Evidence) {
    const pub = pubById.get(evidence.id);
    const imageAttachments = context.attachments.filter(
      (a) =>
        a.evidence_id === evidence.id && ["image/jpeg", "image/png", "image/webp"].includes(a.mime),
    );
    const keepAssetIds = pub?.asset_ids?.length
      ? pub.asset_ids.filter((id) => imageAttachments.some((a) => a.id === id))
      : imageAttachments.map((a) => a.id);

    const objectives = pub?.report?.objectives?.length
      ? pub.report.objectives
      : (evidence.data.objective || "").split(/\n+/).filter(Boolean);

    setEditing({
      evidence,
      title: pub?.title || evidence.title,
      criterion: pub?.criterion ?? evidence.criterion,
      kind: evidence.kind,
      place: pub?.report?.place || evidence.data.place || "غرفة الصف",
      execution_on: pub?.report?.execution_on || evidence.data.execution_on || "",
      description: pub?.report?.description || evidence.data.practice || "",
      objectivesText: objectives.join("\n"),
      keepAssetIds,
      existingAttachments: imageAttachments,
    });
    setNewFiles([]);
    setError("");
    setMessage("");
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function toggleKeepAsset(id: string) {
    if (!editing) return;
    setEditing({
      ...editing,
      keepAssetIds: editing.keepAssetIds.includes(id)
        ? editing.keepAssetIds.filter((x) => x !== id)
        : [...editing.keepAssetIds, id],
    });
  }

  async function polishWithGemini() {
    if (!editing) return;
    setImproving(true);
    setError("");
    try {
      const note = `حسّن صياغة هذا التقرير التعليمي وفق قواعد المعلم المعتمدة مع الحفاظ على موضوعه:\nالعنوان الحالي: ${editing.title}\nالعنصر: ${editing.criterion} (${criterionNames[editing.criterion - 1]})\nالوصف الحالي: ${editing.description}\nالأهداف الحالية: ${editing.objectivesText}\n${editing.execution_on ? `التاريخ: ${editing.execution_on}` : ""}`;
      const result = await draftWithGemini({ data: { mode: "report", note, images: [] } });
      if (result.mode === "report") {
        setEditing({
          ...editing,
          title: result.draft.title,
          description: result.draft.description,
          objectivesText: result.draft.objectives.join("\n"),
          place: result.draft.place || editing.place,
        });
        setMessage("تم تحسين صياغة المسودة بـ Gemini. راجعها ثم اضغط «حفظ التعديلات ونشرها».");
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImproving(false);
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const objectives = editing.objectivesText
      .split(/\n+/)
      .map((line) => line.replace(/^[-•*\d.)\s]+/, "").trim())
      .filter(Boolean)
      .slice(0, 5);
    if (!objectives.length) {
      setError("أضف هدفًا تعليميًا واحدًا على الأقل.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await updatePublishedReport({
        evidence: editing.evidence,
        title: editing.title,
        criterion: editing.criterion,
        kind: editing.kind,
        place: editing.place,
        execution_on: editing.execution_on,
        description: editing.description,
        objectives,
        keepAssetIds: editing.keepAssetIds,
        newFiles,
      });
      await onChanged();
      setMessage(`تم حفظ ونشر تعديلات التقرير «${editing.title}» مع حفظ النسخة السابقة.`);
      setEditing(null);
      setNewFiles([]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeReport(evidence: Evidence) {
    if (
      !window.confirm(
        `هل تريد حذف التقرير «${evidence.title}» من الموقع العام؟ (سيُنقل إلى المحذوفات ويمكنك استرجاعه لاحقًا).`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await archiveEvidenceRecord(evidence);
      await onChanged();
      if (editing?.evidence.id === evidence.id) setEditing(null);
      setMessage(`تم حذف التقرير «${evidence.title}» من الموقع العام ونقله إلى المحذوفات.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function restoreReport(evidence: Evidence) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await restoreEvidenceRecord(evidence, true);
      await onChanged();
      setMessage(`تم استرجاع التقرير «${evidence.title}» وإعادته للموقع العام.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-manager" aria-label="إدارة التقارير">
      <div className="owner-section-head">
        <h2>إدارة التقارير المنشورة</h2>
        <p>عدّل أي تقرير قائم أو غيّر صوره أو احذفه من الموقع العام مع إمكانية الاسترجاع.</p>
      </div>

      {error && (
        <div className="gemini-alert gemini-alert-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="gemini-alert gemini-alert-success" role="status">
          {message}
        </div>
      )}

      {editing && (
        <form ref={formRef} className="gemini-step-card" onSubmit={saveEdit}>
          <div className="owner-edit-header">
            <h3>تعديل التقرير</h3>
            <button type="button" disabled={busy || improving} onClick={polishWithGemini}>
              <Sparkles size={15} />
              {improving ? "جارٍ التحسين…" : "تحسين الصياغة بـ Gemini"}
            </button>
          </div>

          <label className="gemini-field">
            عنوان التقرير
            <input
              required
              maxLength={300}
              disabled={busy}
              value={editing.title}
              onChange={(e) => setEditing({ ...editing, title: e.target.value })}
            />
          </label>

          <div className="two-columns">
            <label className="gemini-field">
              عنصر الأداء
              <select
                disabled={busy}
                value={editing.criterion}
                onChange={(e) => setEditing({ ...editing, criterion: Number(e.target.value) })}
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
                value={editing.kind}
                onChange={(e) => setEditing({ ...editing, kind: e.target.value as Kind })}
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
                value={editing.place}
                onChange={(e) => setEditing({ ...editing, place: e.target.value })}
              />
            </label>

            <label className="gemini-field">
              تاريخ التنفيذ
              <div className="gemini-date-row">
                <input
                  type="date"
                  dir="ltr"
                  disabled={busy}
                  value={editing.execution_on}
                  onChange={(e) => setEditing({ ...editing, execution_on: e.target.value })}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditing({ ...editing, execution_on: todayRiyadh() })}
                >
                  اليوم
                </button>
                {editing.execution_on && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing({ ...editing, execution_on: "" })}
                  >
                    مسح
                  </button>
                )}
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
              value={editing.description}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            />
          </label>

          <label className="gemini-field">
            الأهداف التعليمية (كل هدف في سطر — حتى 5 أهداف)
            <textarea
              required
              rows={4}
              disabled={busy}
              value={editing.objectivesText}
              onChange={(e) => setEditing({ ...editing, objectivesText: e.target.value })}
            />
          </label>

          {editing.existingAttachments.length > 0 && (
            <div className="owner-attachments-picker">
              <p className="course-editor-notice">
                الصور المرفقة الحالية (أزل علامة الصح لاستبعاد أي صورة من التقرير المنشور):
              </p>
              <div className="owner-thumb-grid">
                {editing.existingAttachments.map((att) => {
                  const kept = editing.keepAssetIds.includes(att.id);
                  return (
                    <label key={att.id} className={`owner-thumb-card ${kept ? "is-kept" : ""}`}>
                      <AttachmentThumb attachment={att} />
                      <span>
                        <input
                          type="checkbox"
                          checked={kept}
                          onChange={() => toggleKeepAsset(att.id)}
                        />
                        {kept ? "مضمّنة" : "مستبعدة"}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <label className="gemini-upload">
            <ImagePlus size={18} />
            <span>
              {newFiles.length > 0
                ? `سيتم إضافة ${newFiles.length} صور جديدة مع الحفظ`
                : "إضافة صور جديدة للتقرير (اختياري)"}
            </span>
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={(e) => setNewFiles(Array.from(e.target.files ?? []).slice(0, 6))}
            />
          </label>

          <div className="owner-form-actions">
            <button type="submit" className="folio-primary" disabled={busy}>
              {busy ? "جارٍ الحفظ والنشر…" : "حفظ التعديلات ونشرها"}
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(null)}>
              إلغاء التعديل
            </button>
          </div>
        </form>
      )}

      <div className="owner-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={filterStatus === "active"}
          className={filterStatus === "active" ? "active" : ""}
          onClick={() => setFilterStatus("active")}
        >
          التقارير المنشورة ({activeCount})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filterStatus === "archived"}
          className={filterStatus === "archived" ? "active" : ""}
          onClick={() => setFilterStatus("archived")}
        >
          المحذوفة / المؤرشفة ({archivedCount})
        </button>
      </div>

      <div className="owner-filters">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ابحث باسم التقرير أو العنصر…"
          aria-label="بحث في التقارير"
        />
        <select
          value={filterCriterion}
          onChange={(e) => setFilterCriterion(Number(e.target.value))}
          aria-label="تصفية حسب عنصر الأداء"
        >
          <option value={0}>جميع عناصر الأداء (11)</option>
          {criterionNames.map((name, i) => (
            <option key={i + 1} value={i + 1}>
              {String(i + 1).padStart(2, "0")}. {name}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <p className="course-editor-notice">لا توجد تقارير مطابقة للعرض الحالي.</p>
      ) : (
        <div className="owner-list">
          {filtered.map((ev) => {
            const pub = pubById.get(ev.id);
            const execDate = pub?.report?.execution_on || ev.data.execution_on || "";
            const photoCount = pub?.asset_ids?.length ?? 0;
            return (
              <article className="course-admin-row" key={ev.id}>
                <div className="owner-row-meta">
                  <span className="owner-criterion-num">
                    {String(ev.criterion).padStart(2, "0")}
                  </span>
                  <strong>{pub?.title || ev.title}</strong>
                </div>
                <small>
                  {criterionNames[ev.criterion - 1]} ·{" "}
                  {execDate ? `التاريخ: ${execDate}` : "بدون تاريخ تنفيذ"} · {photoCount} صور ·
                  النسخة {ev.version}
                </small>
                <div className="owner-row-actions">
                  {ev.status !== "archived" ? (
                    <>
                      <button type="button" disabled={busy} onClick={() => startEdit(ev)}>
                        <Pencil size={14} />
                        تعديل
                      </button>
                      <a
                        className="owner-link-btn"
                        href={`/#criteria/${ev.criterion}/report/${ev.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalLink size={14} />
                        عرض
                      </a>
                      <button
                        type="button"
                        className="owner-danger-btn"
                        disabled={busy}
                        onClick={() => removeReport(ev)}
                      >
                        <Trash2 size={14} />
                        حذف من الموقع
                      </button>
                    </>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => restoreReport(ev)}>
                      <RotateCcw size={14} />
                      استرجاع للموقع
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
