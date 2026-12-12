/**
 * A6 — التقارير الإدارية.
 *
 * قيود إلزامية:
 *  - المحتوى من الحقائق فقط (لا أرقام مُقدَّرة).
 *  - التوقيت والجدولة صريحان.
 *  - الوجهات المخوّلة فقط؛ أي وجهة غير مصرّح بها تُرفض.
 *  - حالات الفشل ظاهرة ومُبلَّغة، مع إمكانية إعادة المحاولة.
 */
import { MoneyError } from "../exact-money";

export type Reporter = {
  id: string;
  /** قناة التقرير. */
  channel: "telegram" | "email";
  /** وجهة مخوّلة (chat id أو بريد موثّق). */
  destination: string;
  /** هل الوجهة مصرّح بها صراحةً؟ */
  authorized: boolean;
};

export type Schedule = {
  /** تعبير cron مبسط (دقيقة/ساعة/يوم). */
  cron: string;
  timezone: string;
};

export function assertReporter(r: Reporter): true {
  if (!r.authorized) throw new MoneyError("DESTINATION_NOT_AUTHORIZED");
  if (!r.destination || r.destination.length > 200)
    throw new MoneyError("INVALID_DESTINATION");
  if (!["telegram", "email"].includes(r.channel))
    throw new MoneyError("INVALID_CHANNEL");
  return true;
}

export function assertSchedule(s: Schedule): true {
  // accepts 5-field cron; day-of-month/day-of-week validation is delegated
  const parts = s.cron.trim().split(/\s+/);
  if (parts.length !== 5) throw new MoneyError("INVALID_CRON");
  if (!s.timezone || s.timezone.length > 100)
    throw new MoneyError("INVALID_TIMEZONE");
  return true;
}

/**
 * محتوى التقرير: مقاييس من الحقائق فقط. يرفض أي قيمة تحمل علامة تقدير.
 */
export type ReportFact = {
  metricId: string;
  label: string;
  valueMinor: string | number;
  currency?: string;
  source: string;
};

export function buildReport(input: {
  title: string;
  facts: readonly ReportFact[];
  generatedAt: string;
}): { title: string; lines: string[]; generatedAt: string; factCount: number } {
  if (!input.title) throw new MoneyError("TITLE_REQUIRED");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input.generatedAt))
    throw new MoneyError("INVALID_INSTANT");
  const lines: string[] = [];
  for (const f of input.facts) {
    if (!f.source) throw new MoneyError(`FACT_WITHOUT_SOURCE:${f.metricId}`);
    if (typeof f.valueMinor === "string" && !/^-?\d+$/.test(f.valueMinor))
      throw new MoneyError(`FACT_NOT_EXACT:${f.metricId}`);
    const cur = f.currency ? ` ${f.currency}` : "";
    lines.push(`${f.label}: ${f.valueMinor}${cur}`);
  }
  return {
    title: input.title,
    lines,
    generatedAt: input.generatedAt,
    factCount: input.facts.length,
  };
}

/**
 * إرسال تقرير: لا يرسل فعلياً؛ يسجّل النتيجة، ويعيد الفشل بصراحة.
 */
export type ReportAttempt = {
  reporterId: string;
  at: string;
  outcome: { ok: true; providerMessageId: string } | { ok: false; error: string };
};

export function summarizeAttempts(attempts: readonly ReportAttempt[]): {
  sent: number;
  failed: number;
  visibleFailures: readonly { reporterId: string; error: string }[];
} {
  let sent = 0;
  const failures: { reporterId: string; error: string }[] = [];
  let failed = 0;
  for (const a of attempts) {
    if (!/^\d{4}-\d{2}-\d{2}T/.test(a.at)) throw new MoneyError("INVALID_INSTANT");
    if (a.outcome.ok && a.outcome.providerMessageId) sent += 1;
    else {
      failed += 1;
      failures.push({
        reporterId: a.reporterId,
        error: a.outcome.ok ? "MISSING_PROVIDER_ID" : a.outcome.error,
      });
    }
  }
  return { sent, failed, visibleFailures: failures };
}
