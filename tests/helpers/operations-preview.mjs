// LOCAL UI FIXTURE ONLY. Never import from src or deploy this harness.
import { build } from "esbuild";
import { readFileSync } from "node:fs";

export async function buildOperationsPreview() {
  const bundle = await build({
    stdin: {
      contents: `import React,{useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import OperationsWorkspace from './src/components/operations-workspace';
import Forms from './src/components/forms';
import {Brand} from './src/components/ui';
import {createSalesFixture} from './tests/fixtures/sales';
const data=createSalesFixture();
data.orders.forEach((order,index)=>order.createdAt=new Date(Date.UTC(2026,10,28-index,10)).toISOString());
data.payments.forEach(payment=>payment.createdAt=data.orders.find(order=>order.id===payment.orderId)?.createdAt||'2026-11-28T10:00:00Z');
window.__opsCalls=[]; window.__opsLoads=[];
function App(){
 const [scenario,setScenario]=useState('disconnected'),[modal,setModal]=useState(null),[message,setMessage]=useState('');
 const port=useMemo(()=>scenario==='disconnected'?undefined:{
   async load(orderId,section,signal,query){
     window.__opsLoads.push({orderId,section,query});
     await new Promise(resolve=>setTimeout(resolve,100));
     if(scenario==='load-error')throw Error('fixture read failure');
     return {orderId,section,revision:'fixture-revision-1',title:'سجل تجريبي — '+section,summary:query?.question?'سؤال تجريبي: '+query.question:'بيانات توضيحية لا تمثل عمليات حقيقية أو اتصالاً بالمحرك الخاص.',facts:[{label:'مصدر البيانات',value:'مثال محلي فقط'}],records:[{id:'fixture-record',title:'سجل مراجعة تجريبي',status:'بانتظار المراجعة',detail:'تظهر السجلات المصرح بها من المحرك في هذا الموضع بعد الربط.'}],actions:scenario==='read-only'?[]:[{id:'fixture-review',label:'مراجعة السجل التجريبي',explanation:'تجربة نافذة المراجعة فقط. لا تنفذ شحنة أو شراء أو رد مالي.',confirmation:'أفهم أن هذه تجربة واجهة وليست عملية حقيقية.',fields:[{id:'reason',label:'ملاحظة المراجعة',kind:'textarea',required:true},{id:'decision',label:'قرار المراجعة',kind:'select',required:true,options:[{value:'review',label:'إعادة للمراجعة'},{value:'accept',label:'موافقة تجريبية'}]}]},{id:'blocked',label:'إجراء غير مسموح',explanation:'',confirmation:'',fields:[],disabledReason:'الصلاحية غير متاحة في هذا المثال.'}]};
   },
   async execute(input){
     window.__opsCalls.push(input);
     await new Promise(resolve=>setTimeout(resolve,350));
     if(scenario==='save-retry' && window.__opsCalls.length===1)throw Error('fixture missing confirmation');
     return {confirmed:true,message:'تأكيد تجريبي من المحاكي المحلي فقط — لا توجد عملية حقيقية.'};
   }
 },[scenario]);
 const profile=scenario==='read-only'?{...data.profiles[1],permissions:{add:false,payment:false,delete:false,profit:false}}:data.profiles[0];
 const props={data,profile,currency:'SAR',setCurrency:()=>{},open:m=>{document.getElementById('preview-opened').textContent=m.type+':'+(m.order?.id||m.id||'new');setModal(m)},navigate:()=>{},mutate:async()=>{throw Error('معاينة فقط: الحفظ الحقيقي غير متصل، ولم تُحفظ البيانات.')},notify:setMessage,search:''};
 return <><div className='preview-notice'><strong>معاينة محلية ببيانات تجريبية — ليست بيئة الإنتاج</strong><label>وضع المعاينة <select aria-label='وضع المعاينة' value={scenario} onChange={e=>{setScenario(e.target.value);window.__opsCalls=[];setModal(null)}}><option value='disconnected'>بدون ربط محركات</option><option value='connected'>استجابة محرك توضيحية</option><option value='load-error'>تجربة خطأ التحميل</option><option value='save-retry'>تجربة إعادة المحاولة</option><option value='read-only'>صلاحية قراءة فقط</option></select></label><output id='preview-opened'/></div><div className='app-shell'><aside className='sidebar'><div className='sidebar-brand'><Brand/></div><span className='nav-caption'>القائمة الرئيسية</span><nav>{['لوحة التحكم','الطلبات','العملاء','المدفوعات','الدفعات والشحنات','التقارير والإحصائيات','مركز التشغيل'].map(label=><button key={label} disabled={label!=='مركز التشغيل'} className={label==='مركز التشغيل'?'active':''}><span>{label}</span></button>)}</nav><p className='preview-sidebar-note'>القائمة للتوضيح البصري. مركز التشغيل هو مساحة هذه المعاينة.</p></aside><div className='main-shell'><header className='topbar'><Brand small/><strong>مركز التشغيل</strong></header><main className='main-content'><OperationsWorkspace key={scenario} {...props} port={port}/></main></div></div>{message&&<p role='status'>{message}</p>}{modal&&<Forms {...props} modal={modal} onClose={()=>setModal(null)}/>}</>;
}
createRoot(document.getElementById('root')).render(<App/>);`,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_SUPABASE_URL": '""',
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": '""',
    },
  });
  const styles = [
    "src/app/globals.css",
    "src/app/brand-theme.css",
    "src/app/responsive.css",
    "src/app/operations.css",
  ]
    .map((path) =>
      readFileSync(path, "utf8").replace('@import "tailwindcss";', ""),
    )
    .join("\n");
  return {
    javascript: bundle.outputFiles[0].text,
    html: `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ASOOM WORLDS — معاينة مركز التشغيل</title><style>@font-face{font-family:Tajawal;src:url('/preview-font.woff2')} ${styles}\n.preview-notice{position:relative;z-index:10;padding:14px 22px;display:flex;flex-wrap:wrap;gap:15px;align-items:center;background:var(--brand-surface);border-bottom:1px solid var(--border)}.preview-notice label{display:flex;gap:10px;align-items:center}.preview-notice select{max-width:220px;border:1px solid var(--border);padding:8px;border-radius:8px;background:var(--brand-surface)}.preview-notice output{font-size:11px}.preview-sidebar-note{padding:24px;line-height:1.9;color:var(--muted)}.app-shell>.sidebar{top:80px}.ops-order-list{max-height:720px}@media(max-width:760px){.preview-notice{padding:12px}.preview-notice label{width:100%}.topbar .brand{max-width:180px}}</style><div id="root"></div><script src="/preview.js"></script></html>`,
  };
}
