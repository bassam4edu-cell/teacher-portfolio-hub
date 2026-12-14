import { useEffect, useState } from "react";
import { Activity, CheckCircle2, ExternalLink, RefreshCw, Send } from "lucide-react";
import { errorText } from "@/lib/portfolio/api";
import type { GeminiConnectionDiagnostics } from "@/lib/portfolio/gemini-assistant";
import { checkGeminiConnection } from "@/lib/portfolio/gemini-assistant.functions";
import {
  connectTelegramWebhook,
  getTelegramBotStatus,
  type TelegramBotStatus,
} from "@/lib/portfolio/telegram-bot.functions";

export function TelegramBotManager() {
  const [status, setStatus] = useState<TelegramBotStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checkingGemini, setCheckingGemini] = useState(false);
  const [geminiDiag, setGeminiDiag] = useState<GeminiConnectionDiagnostics | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setStatus(await getTelegramBotStatus());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function activate() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await connectTelegramWebhook({ data: { origin: window.location.origin } });
      setStatus(next);
      setMessage(
        next.botUsername
          ? `تم تفعيل وربط البوت @${next.botUsername} بموقعك بنجاح! افتحه في تيليجرام وأرسل صورة أو /status.`
          : "تم تفعيل وربط بوت تيليجرام بموقعك بنجاح!",
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function runGeminiTest() {
    setCheckingGemini(true);
    setError("");
    try {
      setGeminiDiag(await checkGeminiConnection());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCheckingGemini(false);
    }
  }

  const expectedWebhook =
    typeof window !== "undefined" ? `${window.location.origin}/api/telegram` : "/api/telegram";
  const isConnected = Boolean(status?.webhookUrl && status.webhookUrl === expectedWebhook);

  return (
    <section className="owner-manager" aria-label="ربط بوت تيليجرام">
      <div className="owner-section-head">
        <h2>أيجنت المحادثة عبر تيليجرام</h2>
        <p>
          أرسل صور الحصص أو ملفات PDF لشهادات الدورات مباشرة للبوت في تيليجرام، وسيجهز لك Gemini
          المسودة ويرد عليك بزر «✅ اعتماد ونشر» بدون ما تفتح لوحة الإدارة.
        </p>
      </div>

      {error && (
        <div className="gemini-alert gemini-alert-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="gemini-alert gemini-alert-success" role="status">
          <CheckCircle2 size={18} />
          <div>{message}</div>
        </div>
      )}

      {loading ? (
        <p role="status">جارٍ فحص حالة بوت تيليجرام…</p>
      ) : (
        status && (
          <div className="gemini-step-card">
            <h3>حالة الربط الحالية</h3>
            <div className="owner-kpis owner-kpis-4">
              <div className={`owner-kpi-card ${status.hasToken ? "" : "is-warning"}`}>
                <strong>{status.hasToken ? "موجود" : "ناقص"}</strong>
                <span>رمز البوت (TELEGRAM_BOT_TOKEN)</span>
              </div>
              <div className={`owner-kpi-card ${status.hasOwnerId ? "" : "is-warning"}`}>
                <strong>{status.hasOwnerId ? "محمي" : "ناقص"}</strong>
                <span>رقم حسابك (TELEGRAM_OWNER_ID)</span>
              </div>
              <div className={`owner-kpi-card ${status.hasGeminiKey ? "" : "is-warning"}`}>
                <strong>{status.hasGeminiKey ? "موجود" : "ناقص"}</strong>
                <span>مفتاح Gemini (GEMINI_API_KEY)</span>
              </div>
              <div className={`owner-kpi-card ${isConnected ? "" : "is-warning"}`}>
                <strong>{isConnected ? "متصل" : "غير مفعّل"}</strong>
                <span>حالة الربط بالموقع</span>
              </div>
            </div>

            {status.botUsername && (
              <p className="course-editor-notice">
                البوت المرتبط:{" "}
                <a href={`https://t.me/${status.botUsername}`} target="_blank" rel="noreferrer">
                  @{status.botUsername} <ExternalLink size={13} />
                </a>
              </p>
            )}

            {status.lastError && (
              <div className="gemini-alert gemini-alert-warning">
                آخر ملاحظة من تيليجرام: {status.lastError}
              </div>
            )}

            {geminiDiag && (
              <div
                className={`gemini-alert ${geminiDiag.ok ? "gemini-alert-success" : "gemini-alert-error"}`}
                role="status"
              >
                <div>
                  <strong>{geminiDiag.summaryArabic}</strong>
                  {geminiDiag.keyHint && (
                    <div className="gemini-diag-meta">المفتاح: {geminiDiag.keyHint}</div>
                  )}
                  {geminiDiag.detail && (
                    <div className="gemini-diag-detail" dir="auto">
                      {geminiDiag.detail}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="owner-form-actions">
              <button
                type="button"
                className="folio-primary"
                disabled={busy || !status.hasToken}
                onClick={activate}
              >
                <Send size={16} />
                {busy
                  ? "جارٍ التفعيل…"
                  : isConnected
                    ? "إعادة ربط وتحديث البوت"
                    : "تفعيل وربط بوت تيليجرام الآن"}
              </button>
              <button
                type="button"
                disabled={busy || checkingGemini}
                onClick={() => void runGeminiTest()}
              >
                <Activity size={15} />
                {checkingGemini ? "جارٍ فحص Gemini…" : "فحص اتصال Gemini"}
              </button>
              <button type="button" disabled={busy || loading} onClick={() => void refresh()}>
                <RefreshCw size={15} />
                تحديث الحالة
              </button>
            </div>
          </div>
        )
      )}

      <div className="gemini-step-card">
        <h3>خطوات التشغيل (مرة واحدة وتأخذ دقيقتين — مجاني 100%)</h3>
        <ol className="telegram-steps">
          <li>
            افتح تيليجرام وابحث عن{" "}
            <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">
              @BotFather
            </a>{" "}
            وأرسل له <code>/newbot</code> واختر اسمًا للبوت، ثم انسخ <strong>التوكن (Token)</strong>{" "}
            الذي يعطيك إياه.
          </li>
          <li>
            افتح <strong>Secrets</strong> في مشروعك على Lovable وأضف:
            <br />• <code>TELEGRAM_BOT_TOKEN</code> = التوكن الذي نسخته من BotFather.
          </li>
          <li>
            أعد النشر في Lovable ثم ارجع هنا واضغط زر{" "}
            <strong>«تفعيل وربط بوت تيليجرام الآن»</strong>.
          </li>
          <li>
            افتح بوتك في تيليجرام وأرسل له <code>/id</code> — سيرد عليك برقم حسابك الشخصي.
          </li>
          <li>
            أضف رقم حسابك في <strong>Secrets</strong> داخل Lovable باسم{" "}
            <code>TELEGRAM_OWNER_ID</code> ثم أعد النشر، وبذلك يصبح البوت حصريًا لك وحدك!
          </li>
        </ol>
        <p className="course-editor-notice">
          طريقة الاستخدام اليومية داخل تيليجرام: أرسل أي <strong>صورة حصة</strong> (مع سطر اختياري)
          لإعداد تقرير شاهد، أو أرسل <strong>ملف PDF لشهادة دورة</strong> لإضافتها فورًا، أو أرسل{" "}
          <code>النواقص</code> لمعرفة العناصر الفارغة في ملفك، أو أرسل <code>فحص</code> لاختبار
          اتصال Gemini مباشرة.
        </p>
      </div>
    </section>
  );
}
