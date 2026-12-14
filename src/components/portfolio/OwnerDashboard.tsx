import { AlertTriangle, CheckCircle2, FileText, Sparkles } from "lucide-react";
import { computeCriteriaCoverage, type OwnerContext } from "@/lib/portfolio/owner-admin";

export function OwnerDashboard({
  context,
  onAddWithGemini,
  onOpenReports,
}: {
  context: OwnerContext;
  onAddWithGemini: (criterionId: number) => void;
  onOpenReports: (criterionId?: number) => void;
}) {
  const summary = computeCriteriaCoverage(context);

  return (
    <section className="owner-dashboard" aria-label="متابعة عناصر الأداء الوظيفي">
      <div className="owner-kpis">
        <div className="owner-kpi-card">
          <strong>
            {summary.coveredCount} / {summary.rows.length}
          </strong>
          <span>عناصر أداء مغطاة بشواهد</span>
        </div>
        <div className={`owner-kpi-card ${summary.emptyCriteria.length > 0 ? "is-warning" : ""}`}>
          <strong>{summary.emptyCriteria.length}</strong>
          <span>
            عناصر فارغة{" "}
            {summary.missingWeight > 0 ? `(وزنها ${summary.missingWeight}%)` : "(مكتملة)"}
          </span>
        </div>
        <div className="owner-kpi-card">
          <strong>{context.settings.goals.length}</strong>
          <span>أهداف مهنية مسجلة</span>
        </div>
      </div>

      {(summary.undatedReports.length > 0 || summary.duplicateTitles.length > 0) && (
        <div className="owner-alerts">
          {summary.undatedReports.length > 0 && (
            <div className="gemini-alert gemini-alert-warning">
              <AlertTriangle size={18} />
              <div>
                <strong>توجد {summary.undatedReports.length} تقارير بدون تاريخ تنفيذ محدد:</strong>{" "}
                {summary.undatedReports.map((r) => `«${r.title}»`).join("، ")}.
                <div className="owner-inline-actions">
                  <button type="button" onClick={() => onOpenReports()}>
                    تعديلها من إدارة التقارير
                  </button>
                </div>
              </div>
            </div>
          )}
          {summary.duplicateTitles.length > 0 && (
            <div className="gemini-alert gemini-alert-warning">
              <AlertTriangle size={18} />
              <div>
                <strong>تنبيه عنوان مكرر في أكثر من عنصر:</strong>{" "}
                {summary.duplicateTitles
                  .map(
                    (d) =>
                      `«${d.title}» (العناصر: ${d.criteria.map((c) => String(c).padStart(2, "0")).join(" و")})`,
                  )
                  .join(" — ")}
                .
                <div className="owner-inline-actions">
                  <button type="button" onClick={() => onOpenReports()}>
                    مراجعة في إدارة التقارير
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="owner-section-head">
        <h3>تغطية عناصر الأداء الـ 11</h3>
        <p>العناصر المظلّلة بالأصفر لا تحتوي بعد على تقارير أو وثائق.</p>
      </div>

      <div className="owner-criteria-grid">
        {summary.rows.map((row) => (
          <article
            key={row.id}
            className={`owner-criterion-item ${row.empty ? "is-empty" : "is-covered"}`}
          >
            <div className="owner-criterion-top">
              <span className="owner-criterion-num">{String(row.id).padStart(2, "0")}</span>
              <span className="owner-criterion-weight">الوزن {row.weight}%</span>
              {row.empty ? (
                <span className="owner-pill is-missing">ناقص</span>
              ) : (
                <span className="owner-pill is-done">
                  <CheckCircle2 size={13} /> مغطى
                </span>
              )}
            </div>
            <h4>{row.name}</h4>
            <p className="owner-criterion-counts">
              {row.empty
                ? "لا توجد تقارير أو وثائق لهذا العنصر بعد."
                : `${row.reports} تقرير · ${row.documents} وثيقة PDF`}
            </p>
            <div className="owner-criterion-actions">
              <button
                type="button"
                className={row.empty ? "folio-primary" : ""}
                onClick={() => onAddWithGemini(row.id)}
              >
                <Sparkles size={14} />
                أضف بـ Gemini
              </button>
              {row.reports > 0 && (
                <button type="button" onClick={() => onOpenReports(row.id)}>
                  <FileText size={14} />
                  إدارة التقارير
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
