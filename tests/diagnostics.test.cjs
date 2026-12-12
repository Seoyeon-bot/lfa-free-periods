// Offline diagnostics tests: no credentials, email or real Google operations.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root,'src/Code.gs'),'utf8');
let time = Date.parse('2026-12-12T18:00:00.000Z'), email='teacher@lfanet.org', active=email, uuid=0, broken=false;
class Clock extends Date {constructor(...args){super(...(args.length?args:[time]));}static now(){return time;}}
const personal={}, shared={};
const store = target => ({getProperty:k=>target[k]||null,setProperty(k,v){if(broken)throw Error('storage unavailable');target[k]=v;return this;},deleteProperty(k){delete target[k];},getProperties:()=>({...target})});
const triggers=[];
const ctx=vm.createContext({Date:Clock, Utilities:{getUuid:()=> 'run-'+(++uuid),formatDate:()=> '2026-12-12'},
 Session:{getEffectiveUser:()=>({getEmail:()=>email}),getActiveUser:()=>({getEmail:()=>active})},
 PropertiesService:{getUserProperties:()=>store(personal),getScriptProperties:()=>store(shared)},
 ScriptApp:{getProjectTriggers:()=>triggers,getService:()=>({getUrl:()=> 'https://example.test/exec'})}
});
vm.runInContext(source,ctx);
const call = code=>vm.runInContext(code,ctx);
const record=()=>JSON.parse(shared['MONITOR_V1_'+email]);
let checks=0;
function test(name,fn){fn();checks++;console.log('PASS '+name);}
const fault=()=>{const e=new Error('PRIVATE_MEETING owner@private.test webcal://secret');e.stack='Error: PRIVATE_MEETING\n at installTriggers_ (Code:757:21)\n at syncFreePeriods (Code.gs:245:5)\n at PRIVATE_MEETING (/private/path:44:9)\n at secret (Code:99:1)';return e;};
personal.ENABLED='yes';
test('Capture only approved code frames; never save raw error text or paths',()=>{
 const tech=ctx.diagnosticTechnical_(fault());
 assert.equal(tech.frames.length,2);assert.equal(tech.frames[0].line,757);
 assert.equal(tech.frames[0].functionName,'installTriggers_');
 assert.ok(!JSON.stringify(tech).includes('PRIVATE'));assert.ok(!JSON.stringify(tech).includes('private.test'));
});
test('Missing stack or unknown frames produce an empty location rather than an invented line',()=>{
 assert.equal(ctx.diagnosticTechnical_({message:'server error'}).frames.length,0);
 assert.equal(ctx.diagnosticTechnical_({stack:'at Unknown (External.js:10:1)'}).frames.length,0);
});
test('Apps Script stack without a space before the file location is supported',()=>{
 const technical=ctx.diagnosticTechnical_({stack:'Error: private\n    at installTriggers_(Code:757:21)'});
 assert.equal(technical.frames.length,1);assert.equal(technical.frames[0].line,757);
});
test('Activate failure preserves the exact operation and rethrows the original error',()=>{
 ctx.ensureSchoolSubscribed_=()=>{throw fault();};
 assert.throws(()=>ctx.activate(email),/PRIVATE_MEETING/);
 const r=record();assert.equal(r.stage,'Checking school-calendar access');
 assert.equal(r.lastIssue.stage,'Checking school-calendar access');
 assert.ok(r.diagnostic.startedAt);assert.ok(r.diagnostic.finishedAt);
 assert.equal(r.diagnostic.consecutiveFailures,1);
 assert.ok(!JSON.stringify(r).includes('PRIVATE_MEETING'));
});
test('Google generic server message gets a safe service category without changing retry behavior',()=>{
 ctx.diagnosticBegin_('syncFreePeriods');ctx.monitor_('error','Preparing calendars',new Error("We're sorry, a server error occurred. PRIVATE"));
 assert.equal(record().lastIssue.category,'temporary_service');assert.ok(!JSON.stringify(record()).includes('PRIVATE'));
 assert.equal(personal.NEXT_SYNC_AFTER,undefined);
});
test('Trigger installation failure is recorded and original error is preserved',()=>{
 ctx.diagnosticBegin_('activate');const e=fault();
 assert.throws(()=>ctx.diagnosticStep_('Installing automatic triggers',()=>{throw e;}),actual=>actual===e);
 ctx.monitor_('error','Activation / initial update',e);
 const r=record();assert.equal(r.lastIssue.stage,'Installing automatic triggers');
 assert.equal(r.diagnostic.triggers.status,'installation_failed');
 assert.equal(r.diagnostic.lastIssue,undefined);
});
test('Nested catches do not count one failing run twice',()=>{
 const r=record(), before=r.diagnostic.consecutiveFailures;
 ctx.monitor_('error','Activation / initial update',fault());
 assert.equal(record().diagnostic.consecutiveFailures,before);
});
test('Trigger verification records only clock IDs and watch count, no calendar source IDs',()=>{
 triggers.push({getHandlerFunction:()=> 'syncFreePeriods',getUniqueId:()=> '123456'});
 triggers.push({getHandlerFunction:()=> 'calendarChanged',getUniqueId:()=> '789',getTriggerSourceId:()=> 'PRIVATE_CALENDAR'});
 ctx.diagnosticVerifyTriggers_();ctx.monitor_('running','Preparing calendars');
 const t=record().diagnostic.triggers;assert.equal(t.status,'verified_installed');
 assert.equal(t.clockIds[0],'123456');assert.equal(t.watchCount,1);
 assert.ok(!JSON.stringify(record()).includes('PRIVATE_CALENDAR'));
});
test('Later successful check shows recovered while unfinished setup stays unfinished',()=>{
 time+=60000;ctx.diagnosticBegin_('syncFreePeriods',{triggerUid:'123456'});
 personal.LAST_SYNC=new Clock().toISOString();ctx.monitor_('idle','Finished current date range');
 email=active='seoyeon.choi@lfanet.org';
 const row=ctx.getAdminStatus().users.find(u=>u.email==='teacher@lfanet.org');
 assert.equal(row.health,'Recovered after error');assert.equal(row.setupCompleted,false);
 assert.equal(row.diagnostic.consecutiveFailures,0);assert.equal(row.diagnostic.triggerId,'123456');
 assert.ok(row.lastIssue);assert.match(row.nextAction,/unfinished/);
 email=active='teacher@lfanet.org';
});
test('Another failure after recovery becomes needs attention again',()=>{
 time+=60000;ctx.diagnosticBegin_('syncFreePeriods');ctx.monitor_('error','Reading letter-day calendar',fault());
 email=active='seoyeon.choi@lfanet.org';const row=ctx.getAdminStatus().users[0];
 assert.equal(row.health,'Needs attention');assert.equal(row.recoveredAt,null);assert.equal(row.attention,true);
 email=active='teacher@lfanet.org';
});
test('Stale run is flagged without claiming a timeout or exact cause',()=>{
 ctx.diagnosticBegin_('syncFreePeriods');ctx.monitor_('running','Reading letter-day calendar');time+=11*60000;
 email=active='seoyeon.choi@lfanet.org';const row=ctx.getAdminStatus().users[0];
 assert.equal(row.displayState,'No recent heartbeat');assert.match(row.nextAction,/does not establish/);
 email=active='teacher@lfanet.org';
});
test('Legacy and malicious reports cannot inject private diagnostic fields',()=>{
 const r=ctx.safeMonitorRecord_({diagnostic:{build:'SECRET',runId:'https://secret',functionName:'PRIVATE',triggers:{status:'verified_installed',clockIds:['private@example.com'],sourceIds:['SECRET']}},lastIssue:{category:'update_failure',technical:{build:'SECRET',frames:[{functionName:'PRIVATE',file:'Code.gs',line:7},{functionName:'syncFreePeriods',file:'/SECRET',line:8}]}}});
 const text=JSON.stringify(r);assert.ok(!text.includes('SECRET'));assert.ok(!text.includes('PRIVATE'));
 assert.equal(r.diagnostic.runId,null);assert.equal(r.lastIssue.technical.frames.length,0);
});
test('Non-admin and mismatched identity cannot read technical diagnostics',()=>{
 assert.throws(()=>ctx.getAdminStatus(),/administrator/);
 email='seoyeon.choi@lfanet.org';active='other@lfanet.org';assert.throws(()=>ctx.getAdminStatus(),/Deployment/);
 email=active='teacher@lfanet.org';
});
test('Reporting failure cannot prevent the underlying operation or replace its error',()=>{
 broken=true;let called=false;
 assert.equal(ctx.diagnosticStep_('Checking availability',()=>{called=true;return 42;}),42);assert.ok(called);
 const e=fault();assert.throws(()=>ctx.diagnosticStep_('Installing automatic triggers',()=>{throw e;}),actual=>actual===e);
 broken=false;
});
test('Finish timestamp uses the same run ID and bounded shared record',()=>{
 time+=60000;const run=ctx.diagnosticBegin_('syncFreePeriods');ctx.monitor_('running','Preparing calendars');
 const id=record().diagnostic.runId;time+=5000;ctx.diagnosticFinish_(run);
 assert.equal(record().diagnostic.runId,id);assert.equal(Date.parse(record().diagnostic.finishedAt)-Date.parse(record().diagnostic.startedAt),5000);
 assert.ok(shared['MONITOR_V1_'+email].length<6500);
});
test('Retry explanation never claims a retry when the trigger is not verified',()=>{
 const row={state:'retrying',enabled:true,retryAt:time+60000,lastIssue:{category:'temporary_service'},diagnostic:{triggers:{status:'not_verified'}}};
 assert.match(ctx.diagnosticNextAction_(row),/not confirmed/);
 row.diagnostic.triggers.status='verified_installed';assert.match(ctx.diagnosticNextAction_(row),/retry delay is recorded/);
});
test('Admin page renders text safely and includes technical details and missing-count fallback',()=>{
 const html=fs.readFileSync(path.join(root,'src/Admin.html'),'utf8');
 assert.ok(html.includes('node.textContent = text'));assert.ok(!html.includes('innerHTML'));
 assert.ok(html.includes('Code location unavailable'));assert.ok(html.includes('Not available yet'));
});
// Keep comparison against the immediate baseline as well as the old 50-teacher
// regression suite. Only instrumentation and reporting may differ.
test('Underlying activation, trigger management and sync body match the supplied baseline',()=>{
 const acorn=require('./vendor/acorn.cjs');const strip=require('./helpers/strip-diagnostics.cjs');
 const old=acorn.parse(fs.readFileSync(path.join(__dirname,'fixtures/pre-diagnostics-Code.gs.txt'),'utf8'),{ecmaVersion:2022});
 const next=acorn.parse(source,{ecmaVersion:2022});
 const clean=node=>JSON.parse(JSON.stringify(node,(k,v)=>['start','end','raw'].includes(k)?undefined:v));
 for(const name of ['activate','activate_','syncFreePeriods','installTriggers_']){
  const a=old.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);
  const b=next.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);
  assert.deepEqual(clean(strip(b)),clean(a),name+' changed outside diagnostic instrumentation');
 }
});
console.log('PASS '+checks+' detailed diagnostics checks. Simulated Google services only.');
