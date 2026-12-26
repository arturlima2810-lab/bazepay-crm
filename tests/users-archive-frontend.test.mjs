import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace('if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();','window.archiveTest={state,canArchiveUser,userWorkCounts,archiveReplacements,archiveUserModal,submitArchiveUser,restoreUser,renderAdminTeam,renderAccessRequests,adminSummary,inboxResponsibleUsers,userOptions};');
const ids=rows=>Array.from(rows,row=>row.id).sort();
function fixture() {
  const nodes=new Map(),requests=[];let document;
  class Element {
    constructor(){this.style={setProperty(){}};this.dataset={};this.value='';this.isConnected=true;this.scrollTop=0;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}
    set innerHTML(value){this._html=value;for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes.set(id,new Element());}get innerHTML(){return this._html || '';}
    setAttribute(){}querySelector(selector){return selector==='span'?this.span ||= new Element():null;}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}matches(){return false;}closest(){return null;}contains(){return false;}
  }
  document={body:new Element(),documentElement:new Element(),hidden:false,getElementById:id=>nodes.get(id)||null,addEventListener(){}};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet','title','sub','connection','syncBanner','syncError','toast'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},matchMedia:()=>({matches:false}),addEventListener(){},confirm(){assert.fail('Removal must use the reviewable modal');}};
  let state;
  const fetch=async(url,options={})=>{const body=options.body?JSON.parse(options.body):null;requests.push({url,method:options.method || 'GET',body});let data;
    if(url==='/api/bootstrap')data={user:state.user,users:state.users,channels:state.channels,contacts:[],conversations:state.conversations,tasks:state.tasks,activity:[],tickets:state.tickets};
    else {const [,id,operation]=/^\/api\/users\/([^/]+)\/(archive|restore)$/.exec(url),user=state.users.find(person=>person.id===decodeURIComponent(id));
      if(operation==='archive'){user.archivedAt='2026-12-24T12:00:00Z';user.active=false;for(const c of state.conversations)if(c.assigneeId===user.id)c.assigneeId=body.replacementId;for(const c of state.channels)if(c.managerId===user.id)c.managerId=body.replacementId;for(const task of state.tasks)if(task.managerId===user.id && !task.completedAt)task.managerId=body.replacementId;}
      else {user.archivedAt=null;user.active=user.approvalStatus==='approved';}data={user:{...user},transferred:{conversations:0,tasks:0,channels:0,tickets:0}};}
    return{ok:true,status:200,headers:{get:()=> 'application/json'},async json(){return data;}};};
  vm.runInNewContext(source,{window,document,fetch,URLSearchParams,URL,Intl,Date,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.archiveTest;state=api.state;
  const master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'},manager={id:'manager',name:'Gerente <Equipe>',role:'manager',active:true,approvalStatus:'approved'},second={id:'second-master',name:'Segundo master',role:'admin',active:true,approvalStatus:'approved'},archived={id:'archived',name:'Removido',role:'manager',active:false,approvalStatus:'approved',archivedAt:'2026-12-23T12:00:00Z'},pending={id:'pending',name:'Pendente',role:'manager',active:false,approvalStatus:'pending'};
  Object.assign(state,{user:master,users:[master,manager,second,archived,pending,{id:'paused',name:'Pausado',role:'manager',active:false,approvalStatus:'approved'}],channels:[{id:'number',managerId:'manager',status:'connected'}],conversations:[{id:'conversation',assigneeId:'manager'}],tasks:[{id:'pending-task',managerId:'manager',completedAt:null},{id:'completed-task',managerId:'manager',completedAt:'2026-12-23T12:00:00Z'}]});
  return{api,state,nodes,requests,master,manager,second,archived,pending,form(id='manager'){return{dataset:{userId:id}};}};
}

test('removed people stay outside active lists, requests, recipients and conversation selectors',()=>{
  const f=fixture();f.state.users.push({...f.archived,id:'archived-pending',approvalStatus:'pending'});
  assert.doesNotMatch(f.api.renderAccessRequests(),/archived-pending/);assert.equal(f.api.adminSummary().approved.some(user=>user.id==='archived'),false);assert.equal(f.api.inboxResponsibleUsers().some(user=>user.id==='archived'),false);assert.doesNotMatch(f.api.userOptions(''),/value="archived"/);
  f.state.adminTeamSection='people';const view={};f.api.renderAdminTeam(view);assert.doesNotMatch(view.innerHTML,/data-restore-user="archived"/);f.state.adminPeopleFilter='archived';f.api.renderAdminTeam(view);assert.match(view.innerHTML,/data-restore-user="archived"/);assert.doesNotMatch(view.innerHTML,/data-user="archived"|data-inbox-responsible="archived"/);
});

test('self and last active master cannot be removed, and manager has no removal action',async()=>{
  const f=fixture();assert.equal(f.api.canArchiveUser(f.master),false);assert.equal(f.api.canArchiveUser(f.second),true);
  f.state.users=f.state.users.filter(user=>user.id!=='master');f.state.user={id:'other-actor',role:'admin'};assert.equal(f.api.canArchiveUser(f.second),false);
  f.state.user=f.manager;f.api.archiveUserModal('second-master');assert.equal(f.state.modal,null);await assert.rejects(f.api.submitArchiveUser(f.form('second-master'),new Map()),/não pode ser removido/);await f.api.restoreUser('archived');assert.equal(f.requests.length,0);
});

test('confirmation shows real work counts, excludes invalid replacements and never performs a request on opening',()=>{
  const f=fixture();f.api.archiveUserModal('manager');const html=f.nodes.get('sheet').innerHTML;
  assert.match(html,/Gerente &lt;Equipe&gt;/);assert.match(html,/histórico e os dados serão preservados/);assert.match(html,/Conversas atribuídas<\/dt><dd>1/);assert.match(html,/Tarefas pendentes<\/dt><dd>1/);assert.match(html,/Números WhatsApp<\/dt><dd>1/);assert.match(html,/name="replacementId" required/);
  assert.deepEqual(ids(f.api.archiveReplacements('manager')),['master','second-master']);assert.doesNotMatch(html,/<option value="(?:manager|pending|archived|paused)"/);assert.equal(f.requests.length,0);
});

test('transfer choice is required for operational work and submission sends only the selected replacement',async()=>{
  const f=fixture();f.api.archiveUserModal('manager');await assert.rejects(f.api.submitArchiveUser(f.form(),new Map()),/Escolha um responsável/);assert.equal(f.requests.length,0);
  await assert.rejects(f.api.submitArchiveUser(f.form(),new Map([['replacementId','archived']])),/ativa e aprovada/);
  await f.api.submitArchiveUser(f.form(),new Map([['replacementId','second-master']]));const post=f.requests.find(request=>request.method==='POST');assert.equal(post.url,'/api/users/manager/archive');assert.deepEqual(post.body,{replacementId:'second-master'});
  assert.equal(f.manager.archivedAt,'2026-12-24T12:00:00Z');assert.equal(f.state.channels[0].status,'connected');assert.equal(f.state.channels[0].managerId,'second-master');assert.equal(f.state.adminPeopleFilter,'archived');assert.equal(f.state.modal,null);assert.equal(f.requests.some(request=>/disconnect|connect$/.test(request.url)),false);
});

test('ticket responsibility alone does not require a replacement and restoring pending access does not approve it',async()=>{
  const f=fixture();f.state.tickets=[{id:'ticket',createdById:'manager',assignedToId:'second-master'}];f.api.archiveUserModal('second-master');assert.doesNotMatch(f.nodes.get('sheet').innerHTML,/name="replacementId" required/);
  await f.api.submitArchiveUser(f.form('second-master'),new Map());assert.deepEqual(f.requests.find(request=>request.url.endsWith('/archive')).body,{});
  f.pending.archivedAt='2026-12-24T12:00:00Z';await f.api.restoreUser('pending');assert.equal(f.pending.active,false);assert.equal(f.pending.approvalStatus,'pending');assert.equal(f.state.adminTeamSection,'access');assert.equal(f.requests.some(request=>request.url.endsWith('/approve')),false);
});
