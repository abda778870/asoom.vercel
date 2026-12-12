import { createClient } from "@supabase/supabase-js";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";

/** Trusted operator command only: no public registration endpoint or default password.
 * @param {{email:string,password:string,name:string}} input
 * @param {Record<string,string|undefined>} env
 * @param {typeof createClient} makeClient */
export async function setupOwner(
  input,
  env = process.env,
  makeClient = createClient,
) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.endsWith("@staff.asoom.internal")
  )
    throw new Error("استخدم بريداً حقيقياً تملكه لحساب المالك.");
  if (
    input.password.length < 12 ||
    input.password.length > 128 ||
    !name ||
    name.length > 80
  )
    throw new Error(
      "الاسم مطلوب (حتى 80 حرفاً)، وكلمة المرور من 12 إلى 128 حرفاً.",
    );
  let url;
  try {
    url = new URL(env.NEXT_PUBLIC_SUPABASE_URL || "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error();
  } catch {
    throw new Error("اضبط Project URL الصحيح في .env.local أولاً.");
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    throw new Error(
      "إعدادات الخادم ناقصة: يلزم المفتاح العام ومفتاح service_role السري في .env.local فقط.",
    );
  const options = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  };
  const admin = makeClient(url.origin, env.SUPABASE_SERVICE_ROLE_KEY, options);
  async function ensureNoOwner() {
    const { data, error } = await admin
      .from("profiles")
      .select("id")
      .eq("role", "admin")
      .limit(1);
    if (error)
      throw new Error(
        "تعذر فحص الحسابات. تأكد من الاتصال وتطبيق ترحيلات SQL أولاً.",
      );
    if (!Array.isArray(data) || data.length)
      throw new Error(
        "يوجد حساب أدمن بالفعل، أو تعذر تأكيد خلو المشروع. لن نغير أي حساب؛ استخدم تسجيل الدخول أو استعادة كلمة المرور.",
      );
  }
  await ensureNoOwner();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
  });
  let id = data?.user?.id;
  if (error || !id) {
    // Existing Auth account is never reset or promoted without proving its password.
    const auth = makeClient(
      url.origin,
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      options,
    );
    const result = await auth.auth.signInWithPassword({
      email,
      password: input.password,
    });
    if (
      result.error ||
      !result.data.user?.email_confirmed_at ||
      result.data.user.email?.toLowerCase() !== email
    )
      throw new Error(
        "تعذر إنشاء الحساب أو التحقق منه. إذا كان البريد مسجلاً استخدم كلمة مروره الحالية وأكّد البريد؛ لم نغيّر أي كلمة مرور.",
      );
    id = result.data.user.id;
  }
  await ensureNoOwner();
  const { error: profileError } = await admin.from("profiles").insert({
    id,
    name,
    username: "asoom",
    role: "admin",
    active: true,
    permissions: { add: true, payment: true, delete: true, profit: true },
  });
  if (profileError)
    throw new Error(
      "لم يتأكد تفعيل الأدمن. قد يكون حساب الدخول أُنشئ؛ لم نحذفه أو نغيّر حسابات موجودة. افحص profiles وإعدادات الاتصال قبل إعادة المحاولة بنفس البريد وكلمة المرور.",
    );
  return { ok: true };
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error(
      "شغّل الأمر في طرفية خاصة تفاعلية؛ لا تمرّر كلمات المرور في الأوامر أو السجلات.",
    );
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!hidden) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  rl.on("SIGINT", () => {
    rl.close();
    process.exit(130);
  });
  try {
    console.log(
      "إعداد مالك ASOOM WORLDS — شغّل نسخة واحدة فقط على المشروع المقصود. لا يوجد باسورد افتراضي.",
    );
    const target = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
    console.log(`المشروع: ${target.hostname}`);
    if (
      (await rl.question("اكتب اسم مضيف المشروع الظاهر للتأكيد: ")).trim() !==
      target.hostname
    )
      throw new Error("أُلغي الإعداد؛ لم يتطابق المشروع.");
    const name = await rl.question("اسم المالك: ");
    const email = await rl.question("بريدك الحقيقي: ");
    process.stdout.write("كلمة المرور (12 حرفاً على الأقل، لن تظهر): ");
    hidden = true;
    const password = await rl.question("");
    process.stdout.write("\nأعد كلمة المرور: ");
    const repeated = await rl.question("");
    hidden = false;
    process.stdout.write("\n");
    if (password !== repeated)
      throw new Error("كلمتا المرور غير متطابقتين؛ لم يُنشأ حساب.");
    await setupOwner({ name, email, password });
    console.log(
      "تم إنشاء/تفعيل حساب المالك. افتح الموقع وادخل بالبريد وكلمة المرور التي اخترتها. لم تُحفظ كلمة المرور في أي ملف محلي.",
    );
  } finally {
    rl.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      "تعذر إكمال الإعداد. تحقق من .env.local والترحيلات، وعدم وجود أدمن سابق، وصحة بيانات الحساب. لم نطبع أي أسرار. راجع تعليمات README.",
    );
    process.exitCode = 1;
  });
