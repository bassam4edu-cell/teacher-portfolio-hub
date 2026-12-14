import { useEffect, useState } from "react";
import { CalendarDays, Plus, Save, Target, Trash2, UserRound } from "lucide-react";
import { errorText, saveSettings } from "@/lib/portfolio/api";
import { days, todayRiyadh, type Goal, type Lesson, type Settings } from "@/lib/portfolio/model";
import type { OwnerContext } from "@/lib/portfolio/owner-admin";

type SectionTab = "profile" | "goals" | "schedule";

type GridCell = {
  subject: string;
  grade: string;
  duty: string;
};

const PERIOD_COUNT = 8;

function scheduleToGrid(lessons: Lesson[]): Record<string, GridCell> {
  const grid: Record<string, GridCell> = {};
  for (const lesson of lessons) {
    const key = `${lesson.day}-${lesson.period}`;
    grid[key] = {
      subject: lesson.subject,
      grade: lesson.grade ?? "",
      duty: lesson.duty || "تدريس",
    };
  }
  return grid;
}

function gridToLessons(grid: Record<string, GridCell>): Lesson[] {
  const lessons: Lesson[] = [];
  for (let day = 0; day < 5; day++) {
    for (let period = 1; period <= PERIOD_COUNT; period++) {
      const cell = grid[`${day}-${period}`];
      if (!cell) continue;
      const subject = cell.subject.trim();
      const grade = cell.grade.trim();
      const duty = cell.duty.trim() || "تدريس";
      if (!subject && !grade && duty === "فراغ") continue;
      if (!subject && !grade) continue;
      lessons.push({
        id: `d${day}-p${period}`,
        day,
        period,
        subject: subject || "اللغة الإنجليزية",
        ...(grade ? { grade } : {}),
        duty: duty === "انتظار" ? "انتظار" : "تدريس",
      });
    }
  }
  return lessons;
}

export function SiteSettingsManager({
  context,
  onChanged,
}: {
  context: OwnerContext;
  onChanged: () => Promise<void>;
}) {
  const [section, setSection] = useState<SectionTab>("profile");
  const [teacher, setTeacher] = useState(context.settings.teacher);
  const [vision, setVision] = useState(context.settings.vision);
  const [mission, setMission] = useState(context.settings.mission);
  const [goals, setGoals] = useState<Goal[]>(context.settings.goals);
  const [newGoal, setNewGoal] = useState({ title: "", description: "", indicator: "" });
  const [scheduleDay, setScheduleDay] = useState(0);
  const [scheduleEffective, setScheduleEffective] = useState(
    context.settings.schedules.at(-1)?.effective_on ?? todayRiyadh(),
  );
  const [grid, setGrid] = useState<Record<string, GridCell>>(() =>
    scheduleToGrid(context.settings.schedules.at(-1)?.lessons ?? []),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setTeacher(context.settings.teacher);
    setVision(context.settings.vision);
    setMission(context.settings.mission);
    setGoals(context.settings.goals);
    const latest = context.settings.schedules.at(-1);
    setScheduleEffective(latest?.effective_on ?? todayRiyadh());
    setGrid(scheduleToGrid(latest?.lessons ?? []));
  }, [context.settings]);

  async function persist(next: Settings, successText: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await saveSettings(next, context.settingsVersion);
      await onChanged();
      setMessage(successText);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    await persist(
      { ...context.settings, teacher, vision, mission },
      "تم حفظ بيانات المعلم والرؤية والرسالة بنجاح.",
    );
  }

  async function addGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!newGoal.title.trim()) return;
    const added: Goal = {
      id: crypto.randomUUID(),
      title: newGoal.title.trim(),
      ...(newGoal.description.trim() ? { description: newGoal.description.trim() } : {}),
      ...(newGoal.indicator.trim() ? { indicator: newGoal.indicator.trim() } : {}),
      status: "نشط",
      evidence_ids: [],
    };
    const nextGoals = [...goals, added];
    setGoals(nextGoals);
    setNewGoal({ title: "", description: "", indicator: "" });
    await persist({ ...context.settings, goals: nextGoals }, "تمت إضافة الهدف المهني وحفظه.");
  }

  async function removeGoal(id: string) {
    if (!window.confirm("هل تريد حذف هذا الهدف المهني؟")) return;
    const nextGoals = goals.filter((g) => g.id !== id);
    setGoals(nextGoals);
    await persist({ ...context.settings, goals: nextGoals }, "تم حذف الهدف المهني.");
  }

  function updateCell(day: number, period: number, patch: Partial<GridCell>) {
    const key = `${day}-${period}`;
    setGrid((prev) => {
      const current = prev[key] ?? { subject: "", grade: "", duty: "تدريس" };
      return { ...prev, [key]: { ...current, ...patch } };
    });
  }

  function clearCell(day: number, period: number) {
    const key = `${day}-${period}`;
    setGrid((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function saveSchedule(e: React.FormEvent) {
    e.preventDefault();
    const lessons = gridToLessons(grid);
    const nextSchedule = {
      id: `schedule-${Date.now()}`,
      effective_on: scheduleEffective || todayRiyadh(),
      lessons,
    };
    // Preserve previous schedule versions per docs/INTEGRATION.md.
    const nextSchedules = [...context.settings.schedules, nextSchedule];
    await persist(
      { ...context.settings, schedules: nextSchedules },
      `تم حفظ الجدول المدرسي المحدّث (${lessons.length} حصة) مع الاحتفاظ بالنسخ السابقة.`,
    );
  }

  return (
    <section className="owner-manager" aria-label="إعدادات الموقع والجدول المدرسي">
      <div className="owner-section-head">
        <h2>بيانات المعلم والأهداف والجدول المدرسي</h2>
        <p>عدّل بياناتك الأساسية أو أضف أهدافك المهنية أو حدّث الجدول الأسبوعي مباشرة.</p>
      </div>

      <div className="owner-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={section === "profile"}
          className={section === "profile" ? "active" : ""}
          onClick={() => setSection("profile")}
        >
          <UserRound size={15} />
          بيانات المعلم
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "goals"}
          className={section === "goals" ? "active" : ""}
          onClick={() => setSection("goals")}
        >
          <Target size={15} />
          الأهداف المهنية ({goals.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "schedule"}
          className={section === "schedule" ? "active" : ""}
          onClick={() => setSection("schedule")}
        >
          <CalendarDays size={15} />
          الجدول المدرسي
        </button>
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

      {section === "profile" && (
        <form className="gemini-step-card" onSubmit={saveProfile}>
          <div className="two-columns">
            <label className="gemini-field">
              اسم المعلم
              <input
                required
                disabled={busy}
                value={teacher.name}
                onChange={(e) => setTeacher({ ...teacher, name: e.target.value })}
              />
            </label>
            <label className="gemini-field">
              المادة الدراسية
              <input
                required
                disabled={busy}
                value={teacher.subject}
                onChange={(e) => setTeacher({ ...teacher, subject: e.target.value })}
              />
            </label>
          </div>
          <div className="two-columns">
            <label className="gemini-field">
              المدرسة
              <input
                required
                disabled={busy}
                value={teacher.school}
                onChange={(e) => setTeacher({ ...teacher, school: e.target.value })}
              />
            </label>
            <label className="gemini-field">
              إدارة التعليم
              <input
                required
                disabled={busy}
                value={teacher.administration}
                onChange={(e) => setTeacher({ ...teacher, administration: e.target.value })}
              />
            </label>
          </div>
          <div className="two-columns">
            <label className="gemini-field">
              مدير المدرسة
              <input
                required
                disabled={busy}
                value={teacher.director}
                onChange={(e) => setTeacher({ ...teacher, director: e.target.value })}
              />
            </label>
            <label className="gemini-field">
              الفئة المستهدفة
              <input
                required
                disabled={busy}
                value={teacher.audience}
                onChange={(e) => setTeacher({ ...teacher, audience: e.target.value })}
              />
            </label>
          </div>
          <div className="two-columns">
            <label className="gemini-field">
              المؤهل العلمي
              <input
                disabled={busy}
                value={teacher.qualification ?? ""}
                onChange={(e) => setTeacher({ ...teacher, qualification: e.target.value })}
              />
            </label>
            <label className="gemini-field">
              الرخصة المهنية / الرتبة
              <input
                disabled={busy}
                value={teacher.license ?? ""}
                onChange={(e) => setTeacher({ ...teacher, license: e.target.value })}
              />
            </label>
          </div>
          <label className="gemini-field">
            النبذة التعريفية (تظهر في الواجهة الرئيسية)
            <textarea
              rows={3}
              disabled={busy}
              value={teacher.bio}
              onChange={(e) => setTeacher({ ...teacher, bio: e.target.value })}
            />
          </label>
          <label className="gemini-field">
            الرؤية
            <textarea
              rows={2}
              disabled={busy}
              value={vision}
              onChange={(e) => setVision(e.target.value)}
            />
          </label>
          <label className="gemini-field">
            الرسالة
            <textarea
              rows={2}
              disabled={busy}
              value={mission}
              onChange={(e) => setMission(e.target.value)}
            />
          </label>
          <button type="submit" className="folio-primary" disabled={busy}>
            <Save size={16} />
            {busy ? "جارٍ الحفظ…" : "حفظ البيانات"}
          </button>
        </form>
      )}

      {section === "goals" && (
        <>
          <form className="gemini-step-card" onSubmit={addGoal}>
            <h3>إضافة هدف مهني جديد</h3>
            <label className="gemini-field">
              عنوان الهدف
              <input
                required
                disabled={busy}
                value={newGoal.title}
                onChange={(e) => setNewGoal({ ...newGoal, title: e.target.value })}
                placeholder="مثال: رفع مهارة التحدث باللغة الإنجليزية لدى طلاب الثالث الثانوي"
              />
            </label>
            <label className="gemini-field">
              الوصف (اختياري)
              <textarea
                rows={2}
                disabled={busy}
                value={newGoal.description}
                onChange={(e) => setNewGoal({ ...newGoal, description: e.target.value })}
              />
            </label>
            <label className="gemini-field">
              مؤشر التحقق (اختياري)
              <input
                disabled={busy}
                value={newGoal.indicator}
                onChange={(e) => setNewGoal({ ...newGoal, indicator: e.target.value })}
                placeholder="مثال: تنفيذ 4 أنشطة محادثة وتقييم أدائها"
              />
            </label>
            <button type="submit" className="folio-primary" disabled={busy}>
              <Plus size={16} />
              {busy ? "جارٍ الإضافة…" : "إضافة الهدف"}
            </button>
          </form>

          {goals.length === 0 ? (
            <p className="course-editor-notice">لم تُضف أهداف مهنية بعد.</p>
          ) : (
            <div className="owner-list">
              {goals.map((goal) => (
                <article className="course-admin-row" key={goal.id}>
                  <strong>{goal.title}</strong>
                  {goal.description && <small>{goal.description}</small>}
                  {goal.indicator && <small>مؤشر التحقق: {goal.indicator}</small>}
                  <div className="owner-row-actions">
                    <button
                      type="button"
                      className="owner-danger-btn"
                      disabled={busy}
                      onClick={() => removeGoal(goal.id)}
                    >
                      <Trash2 size={14} />
                      حذف الهدف
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {section === "schedule" && (
        <form className="gemini-step-card" onSubmit={saveSchedule}>
          <h3>تعديل الجدول المدرسي الأسبوعي</h3>
          <label className="gemini-field">
            تاريخ سريان الجدول
            <input
              type="date"
              dir="ltr"
              disabled={busy}
              value={scheduleEffective}
              onChange={(e) => setScheduleEffective(e.target.value)}
            />
          </label>

          <div className="owner-subtabs" role="tablist" aria-label="أيام الأسبوع">
            {days.map((d, idx) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={scheduleDay === idx}
                className={scheduleDay === idx ? "active" : ""}
                onClick={() => setScheduleDay(idx)}
              >
                {d}
              </button>
            ))}
          </div>

          <div className="owner-schedule-day">
            {Array.from({ length: PERIOD_COUNT }, (_, i) => i + 1).map((period) => {
              const cell = grid[`${scheduleDay}-${period}`] ?? {
                subject: "",
                grade: "",
                duty: "تدريس",
              };
              return (
                <div className="owner-schedule-slot" key={period}>
                  <strong>الحصة {period}</strong>
                  <input
                    placeholder="المادة (مثل: اللغة الإنجليزية)"
                    disabled={busy}
                    value={cell.subject}
                    onChange={(e) => updateCell(scheduleDay, period, { subject: e.target.value })}
                  />
                  <input
                    placeholder="الصف / الفصل (مثل: 3/1)"
                    disabled={busy}
                    value={cell.grade}
                    onChange={(e) => updateCell(scheduleDay, period, { grade: e.target.value })}
                  />
                  <select
                    disabled={busy}
                    value={cell.duty}
                    onChange={(e) => updateCell(scheduleDay, period, { duty: e.target.value })}
                  >
                    <option value="تدريس">تدريس</option>
                    <option value="انتظار">انتظار</option>
                  </select>
                  {(cell.subject || cell.grade) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => clearCell(scheduleDay, period)}
                      aria-label={`تفريغ الحصة ${period}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <p className="course-editor-notice">
            اترك الحصة فارغة إذا لم يكن لديك فيها درس. تُحفظ نسخة جديدة للجدول مع بقاء النسخ السابقة
            في السجل.
          </p>

          <button type="submit" className="folio-primary" disabled={busy}>
            <Save size={16} />
            {busy ? "جارٍ حفظ الجدول…" : "حفظ ونشر الجدول المدرسي"}
          </button>
        </form>
      )}
    </section>
  );
}
