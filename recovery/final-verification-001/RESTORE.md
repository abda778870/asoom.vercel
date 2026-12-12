# استعادة قابلة للتنفيذ — دون الكتابة فوق النظام الأصلي

## 1. تنزيل وتحقق المصدر

من Chrome سجلي دخول إدارة المعاينة، ثم افتحي:
`https://3000-ia8orzgrrvpmq9pe1grky.e2b.app/api/operations/recovery/download`

ينزّل `ASOOM-FINAL-VERIFICATION-001-restore.zip`؛ الرابط401قبلالدخول و403لموظفقراءة. يتوقف بتوقف خادمArena. احفظي ZIP وSHA256SUMS.txt خارجArena. الملف المعروض أيضًا في مرفقات التسليم. الحجم والبصمة الفعليان ومعرفالشفرة في delivery.json بجانب التقرير.

علىجهازتطوير بـNode22أوأحدث وnpm وPython3، وفي مجلدجديد:

```sh
sha256sum ASOOM-FINAL-VERIFICATION-001-restore.zip
# قارني الناتج حرفيًا بالبصمة في delivery.json / SHA256SUMS.txt.
# macOS: shasum -a 256 ASOOM-FINAL-VERIFICATION-001-restore.zip
# PowerShell: Get-FileHash .\ASOOM-FINAL-VERIFICATION-001-restore.zip -Algorithm SHA256
mkdir asoom-restored
python3 -m zipfile -e ASOOM-FINAL-VERIFICATION-001-restore.zip asoom-restored
cd asoom-restored
python3 - <<'PY'
import hashlib,json,pathlib
m=json.loads(pathlib.Path('MANIFEST.json').read_text())
for f in m['source_files']:
 p=pathlib.Path('source')/f['path']
 assert hashlib.sha256(p.read_bytes()).hexdigest()==f['sha256'],str(p)
print('All source hashes verified:',len(m['source_files']))
PY
git init history-check
git -C history-check bundle verify ../history/active-branch.bundle
cd source
npm ci
npm run build
```

Gitbundle يحفظ تاريخ الفرع المتاح حتىsource_commit فيMANIFEST. لا تختاري فرعًا آخر في جلسةArena، ولا تدفعي شيئًا لمستودعأصلأوعام. ملفات .github محفوظة كمرجع فقط؛ لا تُفعليActionsأوالنشر قبل تفويض وفحصالعزل.

كثير من ملفات النظامالأصلي كانت غيرمتتبعة في checkout؛ لذلك **المصدر الكامل فيsource/** وليسGitbundle وحده. لا تتضمن الحزمة node_modules أو.env أوكلماتمرور أوبياناتAuthأوقاعدةإنتاج أوجلساتعاملة. يعيدnpmci تثبيت lockfile؛ يتطلب اتصالnpm.

## 2. تشغيل معزول فقط

على Linux/macOS:

```sh
ASOOM_INTEGRATION_PREVIEW=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run start -- --port 3000
```

على PowerShell:

```powershell
$env:ASOOM_INTEGRATION_PREVIEW='1'
$env:NEXT_PUBLIC_SUPABASE_URL=''
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY=''
npm run start -- --port 3000
```

يفتح `http://localhost:3000` على نفسالجهاز. `preview` / `asoom-preview-2026` للتجربةفقط. لا تضعي بياناتحقيقية. لا يفتح localhost علىهاتفمختلف؛ لتجربةهاتفك استخدمي رابطArenaالمرفق أوإعدادتطويرHTTPSمصرح، لا تغييرإنتاج.

## 3. استعادة بيانات وصور المعاينة إلى قاعدة جديدة

من إدارة المعاينة الأصلية: مركزالتشغيل ← تنزيل نسخةبياناتوصورقابلةللاستعادة. هذاJSONخاصيحويصورًاوتكاليف؛ ليس نفسZIPالمصدر. احفظيه سرًا خارجالمحادثة ولا تضعيه فيpublic/أوGit.

```sh
node --import tsx scripts/restore-isolated-workspace.mjs --input /ABSOLUTE/PATH/backup.json --output backups/restored-verification
```

الأداة تتحقق بصماتالنسخة ومجموعةالجداول، وتُنشئbackups/إنغاب، وترفض المجلدالموجود وsymlink ولا تعمل فيVercel/production. لا تعيدي الأمر بنفسالمجلدالقائم؛ اختارياسمًا جديدًا عند اختباراستعادةأخرى. لا تستخدميترحيلSupabase أوsetup-owner.

ثم:

```sh
ASOOM_INTEGRATION_PREVIEW=1 ASOOM_OPERATIONS_LOCAL_PATH=backups/restored-verification NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run start -- --port 3000
```

تبقى ملفاتالمستخدمين والأدوار والصلاحيات والهويات والسجلاتالماليةوالصور وحركاتالمحفظةوسجلمنعالتكرار. الجلساتوالدعواتومنحالإضافةلا تستعاد: سجليالدخولوأصدريروابطجديدة، وراجعيالجداولقبلتمكينها. تصديرالنسخةلا يُبطِلجلساتالمصدر نفسه.

## 4. حدود استعادة النظام الأصلي

لواجهةالمصادقةالأصلية: أوقفيالعمليةوازيليعلمASOOM_INTEGRATION_PREVIEW، وجهزي إعداداتSupabaseالخاصة **بـstagingمعزول** وفقإجراءاتالمالكخارجالمحادثة، ثمأعيديالبناءوالتشغيل. نقصالإعداداتيعطيخطأإعدادصريحًا، ولا يُستبدلبحسابpreview.

ZIPالمصدر ونسخةPGlite ليسا نسخةauth.users أوتجزئاتكلماتمرورSupabaseأوإعداداتSMTP. استعادةحساباتالإنتاجكاملة **BLOCKED في هذهالمهمة** حتىوجودنسخةAuthوتفويضوبيئةمستقلةواختبارمصادقةفعلي. لا تُنسخالمفاتيحالحيةمنالإنتاجلمجردتشغيلهذهالنسخة،ولا يُشغّل setup-owner كحللتجاوزحسابسابق.

بعدالاستعادة:

```sh
npm run typecheck
npm run lint
node --import tsx --test --test-concurrency=1 tests/*.test.ts tests/v2-advisor/*.test.ts
```

اختباراتالمتصفحموضحةفيالتقرير؛ تستخدمfixturesوموفّرمحاكىحيثصرّحبه،وليسالإنتاج.
