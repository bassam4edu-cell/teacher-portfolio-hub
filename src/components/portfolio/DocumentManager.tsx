import { useMemo, useRef, useState } from "react";
import { FileText, Pencil, RotateCcw, Trash2, Upload } from "lucide-react";
import { errorText } from "@/lib/portfolio/api";
import { criterionNames, type Evidence } from "@/lib/portfolio/model";
import {
  archiveEvidenceRecord,
  isStandaloneDocument,
  publishStandalonePdfDocument,
  restoreEvidenceRecord,
  standaloneDocumentMeta,
  updateStandalonePdfDocument,
  type OwnerContext,
} from "@/lib/portfolio/owner-admin";

export function DocumentManager({
  context,
  onChanged,
}: {
  context: OwnerContext;
  onChanged: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [criterion, setCriterion] = useState(6);
  const [file, setFile] = useState<File | null>(null);
  const [editing, setEditing] = useState<Evidence | null>(null);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const docs = useMemo(
    () =>
      context.evidence
        .filter((e) => isStandaloneDocument(e))
        .sort((a, b) => a.criterion - b.criterion || b.updated_at.localeCompare(a.updated_at)),
    [context.evidence],
  );

  const activeDocs = docs.filter((d) => d.status !== "archived");
  const archivedDocs = docs.filter((d) => d.status === "archived");
  const visible = tab === "active" ? activeDocs : archivedDocs;

  function startEdit(doc: Evidence) {
    setEditing(doc);
    setTitle(doc.title);
    setCriterion(doc.criterion);
    setFile(null);
    setError("");
    setMessage("");
    requestAnimationFrame(() =>
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }

  function cancelEdit() {
    setEditing(null);
    setTitle("");
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (editing) {
        await updateStandalonePdfDocument({ evidence: editing, title, criterion });
        await onChanged();
        setMessage(`تم تحديث الوثيقة «${title}».`);
        cancelEdit();
      } else {
        if (!file) throw new Error("اختر ملف PDF أولًا.");
        const periodId = context.settings.current_period || context.settings.periods[0]?.id;
        if (!periodId) throw new Error("لم تُحدد فترة دراسية حالية.");
        const res = await publishStandalonePdfDocument({ title, criterion, periodId, file });
        await onChanged();
        setMessage(`تم نشر الوثيقة «${title}» (${res.pages} صفحة) في العنصر ${criterion}.`);
        cancelEdit();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeDoc(doc: Evidence) {
    if (!window.confirm(`هل تريد حذف الوثيقة «${doc.title}» من الموقع العام؟`)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await archiveEvidenceRecord(doc);
      await onChanged();
      if (editing?.id === doc.id) cancelEdit();
      setMessage(`تم حذف الوثيقة «${doc.title}» من الموقع العام.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function restoreDoc(doc: Evidence) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await restoreEvidenceRecord(doc, true);
      await onChanged();
      setMessage(`تم استرجاع الوثيقة «${doc.title}» إلى الموقع العام.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-manager" aria-label="إدارة الوثائق المستقلة PDF">
      <div className="owner-section-head">
        <h2>الوثائق والشواهد المستقلة (PDF)</h2>
        <p>
          ارفع ملفات PDF الأصلية (مثل توزيع المنهج أو تحليل النتائج أو الاختبارات التشخيصية) لتظهر
          كوثيقة أصلية مباشرة تحت العنصر المناسب.
        </p>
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

      <form ref={formRef} className="gemini-step-card" onSubmit={submit}>
        <h3>{editing ? "تعديل بيانات الوثيقة" : "رفع وثيقة PDF مستقلة جديدة"}</h3>

        <label className="gemini-field">
          عنوان الوثيقة
          <input
            required
            maxLength={240}
            disabled={busy}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="مثال: توزيع منهج اللغة الإنجليزية — الفصل الدراسي الأول"
          />
        </label>

        <label className="gemini-field">
          عنصر الأداء
          <select
            disabled={busy}
            value={criterion}
            onChange={(e) => setCriterion(Number(e.target.value))}
          >
            {criterionNames.map((name, i) => (
              <option key={i + 1} value={i + 1}>
                {String(i + 1).padStart(2, "0")}. {name}
              </option>
            ))}
          </select>
        </label>

        {!editing && (
          <label className="gemini-upload">
            <Upload size={18} />
            <span>{file ? `الملف المختار: ${file.name}` : "اختر ملف PDF (حتى 20 ميجابايت)"}</span>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf"
              disabled={busy}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        )}

        <div className="owner-form-actions">
          <button type="submit" className="folio-primary" disabled={busy}>
            {busy ? "جارٍ الحفظ…" : editing ? "حفظ التعديلات" : "رفع ونشر الوثيقة"}
          </button>
          {editing && (
            <button type="button" disabled={busy} onClick={cancelEdit}>
              إلغاء التعديل
            </button>
          )}
        </div>
      </form>

      <div className="owner-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "active"}
          className={tab === "active" ? "active" : ""}
          onClick={() => setTab("active")}
        >
          الوثائق المنشورة ({activeDocs.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "archived"}
          className={tab === "archived" ? "active" : ""}
          onClick={() => setTab("archived")}
        >
          المحذوفة / المؤرشفة ({archivedDocs.length})
        </button>
      </div>

      {visible.length === 0 ? (
        <p className="course-editor-notice">لا توجد وثائق في هذا القسم.</p>
      ) : (
        <div className="owner-list">
          {visible.map((doc) => {
            const meta = standaloneDocumentMeta(doc);
            return (
              <article className="course-admin-row" key={doc.id}>
                <div className="owner-row-meta">
                  <span className="owner-criterion-num">
                    {String(doc.criterion).padStart(2, "0")}
                  </span>
                  <strong>{doc.title}</strong>
                </div>
                <small>
                  <FileText size={13} /> {criterionNames[doc.criterion - 1]}
                  {meta.pages ? ` · ${meta.pages} صفحة` : ""} · النسخة {doc.version}
                </small>
                <div className="owner-row-actions">
                  {doc.status !== "archived" ? (
                    <>
                      <button type="button" disabled={busy} onClick={() => startEdit(doc)}>
                        <Pencil size={14} />
                        تعديل
                      </button>
                      <button
                        type="button"
                        className="owner-danger-btn"
                        disabled={busy}
                        onClick={() => removeDoc(doc)}
                      >
                        <Trash2 size={14} />
                        حذف من الموقع
                      </button>
                    </>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => restoreDoc(doc)}>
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
