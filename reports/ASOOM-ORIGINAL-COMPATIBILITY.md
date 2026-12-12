# ASOOM WORLDS — نطاق الجلسة: حماية توافق النظام الأصلي

## الاعتماد الحالي وتقسيم المسؤولية

تعليمات المالك الأخيرة تخصص هذه الجلسة للنظام الأصلي في `abda778870/asoom.vercel`، بينما تستكمل جلسة أخرى V2 والحزم P06–P13 والمستشار التجاري. **لا تستأنف هذه الجلسة تطوير تلك الحزم بسبب تعليمات continuation الأقدم.** لا تُعدّل ملفات V2 أو تنفذ خطة ترحيل/توافق P11 بدل الجلسة الأخرى.

العمل هنا معزول: تحصين حدود الأصل وفحوص التراجع والتنسيق للدمج لاحقًا. لا Push أو Merge أو Deploy أو SQL إنتاجي أو تشغيل خدمات/cron أو رسائل Telegram أو قراءة أسرار. لا إعدادات Supabase/Vercel/Telegram أو فوترة تغيرت. لا إعادة تصميم أو توليد صور أو تغيير مساراتها.

## ما أضيف فعليًا

1. `reports/legacy-compatibility/original-contract.json`: ختم بصمات **150 ملفًا أصليًا** من baseline الموثق، يشمل الهوية والصور وواجهة النظام وواجهاته و11 ترحيلًا قائمًا وأدوات التكامل وملفات النشر والاختبارات الأصلية.149 تطابق baseline القديم؛ استثناء `next.config.ts` هو تعديل P03 السابق المعروف، وقد خُتمت بايتاته الحالية دون تغييرها هنا.
2. `scripts/compatibility/check-original.mjs`: مدقق محلي للقراءة فقط. لا يستورد التطبيق أو env، ولا يتصل بالشبكة أو قاعدة أو مزود، ولا يحدّث manifest آليًا. يفحص ملفات نسخة مرشحة مقابل baseline المراجع، ويرفض مسارات traversal/credential والروابط ومفقودات/تغير الملفات. لا يثق بملف manifest بديل داخل النسخة المرشحة.
3. `tests/legacy-compatibility.test.ts`: **11 اختبارًا جديدًا** للمدقق وعقود السلوك الأصلي، تشمل صور الطلب القديمة وصور البنود، نصوص عربية طويلة مع pagination دون احتساب المبلغ مرتين، ثبات مدخلات الفاتورة وcost=null، فصل عملات الكشف واستبعاد الملغي وعميل آخر، اسم العلامة، رفض إعدادات browser المميزة، واشتراط تأكيد archive قبل السماح بحذف وسائط.
4. أدلة تنفيذ خام منفصلة في `reports/legacy-compatibility/verification-1/`، ونتيجة منظمة في `reports/legacy-compatibility/result.json`.

## الاستخدام قبل مراجعة تحديثات V2

داخل هذه الشجرة:

```sh
node scripts/compatibility/check-original.mjs
node --import tsx --test tests/legacy-compatibility.test.ts
```

لمقارنة checkout منفصل دون تعديل أي منهما، شغّل أداة **النسخة المرجعية الموثوقة**:

```sh
node /path/to/trusted-original/scripts/compatibility/check-original.mjs --root /path/to/candidate-checkout
```

- exit0 / UNCHANGED: بايتات الملفات المحددة بقيت كما هي، **وليس** قبولًا شاملًا للتحديثات أو سلامة الملفات الجديدة أو سلوك وقت التشغيل.
- exit2 / REVIEW_REQUIRED: ملف محمي تغيّر/اختفى/أصبح رابطًا أو غير قابل للقراءة؛ يحتاج مراجعة مبررة واختبارات مناسبة قبل اعتماد أي baseline أحدث. ليس حكمًا تلقائيًا بأن كل تغيير مشروع خطأ.
- exit1: مدخلات/manifest/root غير صالحة؛ لا متابعة على أنها نتيجة ناجحة.

لا تحدّث hashes فقط لإسكات الفحص. احتفظ بالختم القديم، وسجّل التغيير المقصود، واختبر السلوك والأمان والصور/الفواتير ذات العلاقة. الأداة لا تقارن UI pixels ولا تمنع imports غير آمنة من ملفات جديدة؛ لذلك لا تكفي وحدها للدمج.

## حدود التكامل التي يجب أن تبقى مستقرة

| الحد الأصلي | المرجع الفعلي في المصدر | شرط الدمج لاحقًا |
|---|---|---|
| الهوية وPWA والصور | brand.ts، public/brand، public/icons، manifest.webmanifest، designs، layout/styles وملفات إخراج الفواتير | لا استبدال الهوية أو الأصل المصور؛ مراجعة مرئية منفصلة إذا تغير renderer/CSS، لا يكفي hash للأيقونات |
| عقود بيانات التطبيق | domain.ts، order-items.ts، commands.ts، src/app/api/data/route.ts | إبقاء العملاء/الطلبات/الدفعات/الصور/الصلاحيات والـcommands القديمة قابلة للعمل؛ لا خلط غير معلن بين receipt proof وpayment |
| المتصفح مع Supabase | supabase.ts وsupabase-config.ts | public anon/publishable فقط، رفض service_role/secret، لا fallback محلي يوهم بالحفظ؛ لا تبديل endpoint أو مفاتيح |
| RPC والمخطط الأصلي | server.ts، /api/data، supabase/migrations/001…011 | load_app وapp_command وmy_profile وreadiness/permissions تبقى متوافقة؛ لا إعادة كتابة migration مطبق ولا تشغيل db:migrate هنا |
| الصور والوسائط | /api/upload و/api/media وarchive.ts وmedia-policy.ts | sales-media، تذاكر/صلاحيات القراءة ومراجع الأرشفة، تأكيد المزود قبل الحذف؛ لا افتراض أن رفع V2 يستبدل عقد الرفع القديم |
| Telegram | telegram-client/settings/crypto، cron/archive، backup scripts | التشفير ومراجع file_id والإقرار الصريح والفشل المنقح تبقى؛ الإعداد المحفوظ وخيار env الحاليان لا يستبدلان بأسرار في المتصفح |
| Vercel وGitHub Actions | vercel.json وnext.config.ts وworkflows الحالية | لا دفع أو نشر أو تعديل cron أو hooks أو env من هذه الجلسة؛ الدفع إلى مستودع النظام الأصلي ليس اختبارًا محليًا |
| الدخول/التعافي والفريق | auth/staff/recovery/account/email وملفات server/staff-login | إبقاء صلاحيات الدور وOTP/SMTP وإعادة استخدام username وسلة المحذوفات؛ لا تحويل workAdmin إلى صلاحية إدارة integrations/backups |

هذه حدود المصدر المفحوص محليًا، لا ادعاء تحقق من إعدادات المزود الحية. فحص RECOVERY-002 السابق أبلغ خطر مشاركة metadata اتصال DB بين Preview وProduction في المشروع الأساسي؛ لا نفترض عزل preview ولا نحتاج إعادة اتصال حي لهذا العمل.

## نتائج التحقق الحالية

- فحص الختم: **150/150 متطابقة، صفر drift جديد**.
- الاختبارات الجديدة: **11 ناجحة، صفر فشل/تخطي**.
- تراجع أصلي مستهدف: **30 ناجحة، صفر فشل/تخطي**، عبر branding وsales-document وinvoice-layout وmedia-policy وsupabase-config وtelegram وdeployment.
- TypeScript وESLint: exit0.
- تثبيت dependencies بالـlock القائم مع `--ignore-scripts --no-audit --no-fund`؛ package/lock لم يتغيرا.
- لا إعادة suite299 أو اختبارات P01–P05. إعادة30 اختبارًا أصلية هنا مبررة تقنيًا لأنها عقود الحماية الجديدة نفسها. لا full build أو E2E أو اختبار تكامل حي؛ لم يتغير runtime أو bundling أو renderer.

النجاح هنا **قبول لحزمة أدوات الحماية المعزولة**، وليس جاهزية دمج V2 أو قبول P06 أو certification مالية/إنتاجية.

## حفظ العمل وتنسيقه مع الجلسة الأخرى

- جميع الإضافات محصورة في `scripts/compatibility/` و`tests/legacy-compatibility.test.ts` و`reports/legacy-compatibility/` وهذا التقرير.
- المصدر الأصلي وV2 والهوية والصور وSQL وworkflows وpackage/lock لا تعدَّل. لم يتغير origin ولم تحدث عملية بعيدة.
- HEAD الفعلي قبل هذه الإضافات هو الالتزام الأولي `19f3870509368d19d4d86d18786bd2ff67fcd971`، مع غالبية النظام الموجود غير متتبع. لذا أي commit جديد هنا **overlay محلي scoped لأدوات الحماية فقط** وليس استرجاع تاريخ المشروع أو snapshot بديلًا لكل التطبيق. لا `git add .` ولا reset/clean ولا محاولة force-push.
- مرجع675 ملفًا وأرشيفات recovery تبقى دون تعديل. لا تعد محاولات نقلها الفاشلة أو تعدّل حزمة النقل القديمة؛ ذلك مسار منفصل عن مهمة توافق الأصل الجديدة.
- سلّم للجلسة الأخرى عند توفر قناة نقل فعلية **هذه الملفات المضافة فقط** أو commit/patch الخاص بها، لا ملفات V2 قديمة قد تطغى على عملها. لا تدّع أن الجلستين تشاركتا ملفات تلقائيًا أو أن patch طُبق هناك.
- عندما تتاح نسخة مرشحة من V2 محليًا: قارنها بالأداة الموثوقة، صنّف drift بحسب المجموعة، ثم أضف فقط regression أصليًا يكشف الحالة المتأثرة. لا تنفذ وظائف P06–P13 أو advisor هنا.
