import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const originalTimezone=process.env.TZ;
process.env.TZ='America/Sao_Paulo';
after(()=>{if(originalTimezone===undefined)delete process.env.TZ;else process.env.TZ=originalTimezone;});
const NOW='2028-02-15T15:00:00.000Z';
class ClockDate extends Date {constructor(...args){super(...(args.length?args:[NOW]));}static now(){return Date.parse(NOW);}}
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const initializer='if (adminInviteRequested) checkAdminInviteLink(); else if (setupRequested) checkSetupLink(); else checkSession();';
assert.ok(source.includes(initializer));
const injected=source.replace(initializer,"window.agendaTest={state,agendaDateKey,agendaLocalDate,agendaParseDay,agendaReset,agendaState,agendaTaskDay,agendaModel,renderAgenda,handleAgendaClick,handleAgendaChange};renderView=()=>{window.renderCount=(window.renderCount||0)+1;};newTaskModal=options=>{window.taskOptions=options;};");
const ids=rows=>Array.from(rows,row=>row.id).sort();
const plain=value=>JSON.parse(JSON.stringify(value));

function fixture(){
  const nodes=new Map();let document;
  class Element{constructor(){this.style={setProperty(){}};this.dataset={};this.isConnected=true;this.classList={add(){},remove(){},toggle(){},contains(){return false;}};}setAttribute(){}querySelector(){return null;}querySelectorAll(){return [];}focus(){document.activeElement=this;}getClientRects(){return[{}];}matches(){return false;}closest(){return null;}}
  document={body:new Element(),documentElement:new Element(),hidden:false,addEventListener(){},getElementById:id=>nodes.get(id)||null};document.activeElement=document.body;
  for(const id of ['app','authRoot','view','nav','bn','nums','menu','meBtn','accountLabel','scrim','sheet'])nodes.set(id,new Element());
  const window={location:{hostname:'crm.example.test',pathname:'/',hash:'',search:''},history:{replaceState(){},back(){}},addEventListener(){},matchMedia:()=>({matches:false})};
  vm.runInNewContext(injected,{window,document,URLSearchParams,URL,Intl,Date:ClockDate,setInterval:()=>1,setTimeout:()=>1,clearInterval(){},clearTimeout(){},requestAnimationFrame:()=>1},{filename:'app.js'});
  const api=window.agendaTest,state=api.state,master={id:'master',name:'Master',role:'admin',active:true,approvalStatus:'approved'},alice={id:'alice',name:'Alice <Equipe>',role:'manager',active:true,approvalStatus:'approved'},bob={id:'bob',name:'Bob privado',role:'manager',active:true,approvalStatus:'approved'};
  Object.assign(state,{user:master,view:'agenda',users:[master,alice,bob],tasks:[
    {id:'a-overdue',managerId:'alice',title:'Alice atrasada',dueAt:'2028-02-15T13:00:00.000Z',completedAt:null},
    {id:'a-later',managerId:'alice',title:'Alice mais tarde',dueAt:'2028-02-15T17:00:00.000Z',completedAt:null},
    {id:'a-done',managerId:'alice',title:'Alice concluída',dueAt:'2028-02-15T12:00:00.000Z',completedAt:'2028-02-15T12:10:00.000Z'},
    {id:'a-local-leap',managerId:'alice',title:'Alice no dia bissexto local',dueAt:'2028-03-01T01:30:00.000Z',completedAt:null},
    {id:'a-old',managerId:'alice',title:'Alice pendência de janeiro',dueAt:'2028-01-01T12:00:00.000Z',completedAt:null},
    {id:'b-private',managerId:'bob',title:'Tarefa privada de Bob',dueAt:'2028-02-15T14:00:00.000Z',completedAt:null},
  ]});
  return {api,state,window,master,alice,bob};
}

test('the monthly calendar uses local days, validates leap dates and lays out complete Monday–Sunday weeks',()=>{
  const f=fixture(),model=f.api.agendaModel();
  assert.equal(model.agenda.selectedDay,'2028-02-15');assert.equal(model.agenda.month,1);assert.equal(model.agenda.year,2028);
  assert.equal(model.cells.length,42);assert.equal(model.cells[0].date.getDay(),1);assert.equal(model.cells.at(-1).date.getDay(),0);
  assert.equal(model.cells.filter(day=>day.inMonth).length,29);
  assert.equal(f.api.agendaDateKey(f.api.agendaParseDay('2028-02-29')),'2028-02-29');
  for(const invalid of ['2027-02-29','2028-02-30','2028-13-01','2028-2-01','0000-01-01','garbage'])assert.equal(f.api.agendaParseDay(invalid),null);
  assert.equal(f.api.agendaTaskDay(f.state.tasks.find(task=>task.id==='a-local-leap')),'2028-02-29','UTC March 1 is still February 29 in the local calendar');
  assert.equal(model.cells.find(day=>day.key==='2028-02-29').total,1);
});

test('previous/next month clamp selected dates and preserve December–January and non-leap boundaries',()=>{
  const f=fixture();
  assert.equal(f.api.handleAgendaClick({agendaAction:'day',agendaDay:'2028-01-31'}),true);
  f.api.handleAgendaClick({agendaAction:'next'});assert.equal(f.state.agenda.selectedDay,'2028-02-29');
  f.api.handleAgendaClick({agendaAction:'day',agendaDay:'2027-01-31'});f.api.handleAgendaClick({agendaAction:'next'});assert.equal(f.state.agenda.selectedDay,'2027-02-28');
  f.api.handleAgendaClick({agendaAction:'day',agendaDay:'2028-12-31'});f.api.handleAgendaClick({agendaAction:'next'});assert.equal(f.state.agenda.selectedDay,'2029-01-31');
  f.api.handleAgendaClick({agendaAction:'prev'});assert.equal(f.state.agenda.selectedDay,'2028-12-31');
  f.api.handleAgendaClick({agendaAction:'today'});assert.equal(f.state.agenda.selectedDay,'2028-02-15');assert.equal(f.state.agenda.mode,'day');
});

test('managers are always self-scoped even when an expanded payload or tampered responsible filter is supplied',()=>{
  const f=fixture();f.state.user=f.alice;
  f.api.agendaState().responsibleId='bob';
  const model=f.api.agendaModel();assert.equal(model.agenda.responsibleId,'alice');
  assert.deepEqual(ids(model.tasks),['a-done','a-later','a-local-leap','a-old','a-overdue']);
  assert.equal(model.pending.length,4);assert.equal(model.overdue.length,2);assert.equal(model.completed.length,1);
  assert.equal(model.cells.find(day=>day.key==='2028-02-15').total,3);
  const view={};f.api.renderAgenda(view);assert.doesNotMatch(view.innerHTML,/Bob privado|Tarefa privada de Bob|agendaResponsible/);assert.match(view.innerHTML,/Alice &lt;Equipe&gt;/);
  f.api.handleAgendaChange({id:'agendaResponsible',value:'bob'});assert.equal(f.state.agenda.responsibleId,'alice');
});

test('the master responsible filter applies to the calendar, lists and real all-date counters',()=>{
  const f=fixture();let model=f.api.agendaModel();assert.equal(model.tasks.length,6);assert.equal(model.pending.length,5);assert.equal(model.overdue.length,3);assert.equal(model.completed.length,1);
  assert.equal(f.api.handleAgendaChange({id:'agendaResponsible',value:'bob'}),true);
  model=f.api.agendaModel();assert.deepEqual(ids(model.tasks),['b-private']);assert.equal(model.cells.find(day=>day.key==='2028-02-15').total,1);assert.equal(model.cells.find(day=>day.key==='2028-02-29').total,0);
  const view={};f.api.renderAgenda(view);assert.match(view.innerHTML,/Tarefa privada de Bob/);assert.doesNotMatch(view.innerHTML,/Alice atrasada|Alice concluída/);
  f.api.handleAgendaChange({id:'agendaResponsible',value:'missing'});assert.equal(f.state.agenda.responsibleId,'all');
});

test('Pending keeps overdue and other-month tasks visible while the selected-day list retains complete/reopen actions',()=>{
  const f=fixture();f.state.user=f.alice;const view={};
  f.api.renderAgenda(view);assert.match(view.innerHTML,/Alice atrasada|Alice mais tarde/);assert.match(view.innerHTML,/data-task="a-done" data-completed="false">Reabrir/);assert.match(view.innerHTML,/data-task="a-overdue" data-completed="true">Concluir/);assert.doesNotMatch(view.innerHTML,/Alice pendência de janeiro|Alice no dia bissexto local/);
  f.api.handleAgendaClick({agendaAction:'mode',agendaMode:'pending'});f.api.renderAgenda(view);
  assert.match(view.innerHTML,/Todas as pendências/);assert.match(view.innerHTML,/Alice pendência de janeiro/);assert.match(view.innerHTML,/Alice no dia bissexto local/);assert.doesNotMatch(view.innerHTML,/Alice concluída/);
  assert.equal(f.api.agendaModel().agenda.selectedDay,'2028-02-15');
});

test('calendar controls identify the selected day, today and real counts',()=>{
  const f=fixture(),view={};f.api.renderAgenda(view);
  assert.doesNotMatch(view.innerHTML,/Fuso:|America\/Sao_Paulo/);assert.match(view.innerHTML,/aria-label="Mês anterior"/);assert.match(view.innerHTML,/aria-label="Próximo mês"/);
  assert.match(view.innerHTML,/data-agenda-day="2028-02-15" aria-pressed="true" aria-current="date"/);
  assert.match(view.innerHTML,/4 tarefas, 3 pendentes, 2 atrasadas; hoje; dia selecionado/);
  assert.match(view.innerHTML,/scope="col" aria-label="Segunda-feira"/);
});

test('refresh preserves month/day/mode/filter and account changes or reset clear the previous agenda state',()=>{
  const f=fixture();f.api.handleAgendaClick({agendaAction:'day',agendaDay:'2028-04-20'});f.api.handleAgendaChange({id:'agendaResponsible',value:'alice'});f.api.handleAgendaClick({agendaAction:'mode',agendaMode:'pending'});
  const before=plain(f.state.agenda);f.api.renderAgenda({});f.state.tasks.push({id:'new-task',managerId:'alice',title:'Nova',dueAt:'2028-04-20T12:00:00Z',completedAt:null});f.api.renderAgenda({});assert.deepEqual(plain(f.state.agenda),before);
  f.state.user=f.bob;const next=f.api.agendaState();assert.equal(next.selectedDay,'2028-02-15');assert.equal(next.mode,'day');assert.equal(next.responsibleId,'bob');
  f.api.agendaReset();assert.equal(f.state.agenda,null);f.state.user=null;assert.equal(f.api.agendaModel(),null);assert.equal(f.state.agenda,null);
});

test('new-task day hooks pass a local date/owner and unrelated or invalid controls are not consumed',()=>{
  const f=fixture();f.api.handleAgendaChange({id:'agendaResponsible',value:'alice'});
  assert.equal(f.api.handleAgendaClick({agendaAction:'new-task',agendaDay:'2028-02-29'}),true);
  assert.deepEqual(plain(f.window.taskOptions),{date:'2028-02-29',managerId:'alice'});
  f.api.handleAgendaChange({id:'agendaResponsible',value:'all'});f.api.handleAgendaClick({agendaAction:'new-task'});assert.deepEqual(plain(f.window.taskOptions),{date:'2028-02-15',managerId:null});
  for(const dataset of [{action:'new-task'},{agendaAction:'unknown'},{agendaAction:'day',agendaDay:'2028-02-30'},{agendaAction:'mode',agendaMode:'all'},{agendaAction:'new-task',agendaDay:'not-date'}])assert.equal(f.api.handleAgendaClick(dataset),false);
  assert.equal(f.api.handleAgendaChange({id:'unrelated',value:'bob'}),false);
  f.state.view='inbox';assert.equal(f.api.handleAgendaClick({agendaAction:'today'}),false);assert.equal(f.api.handleAgendaChange({id:'agendaResponsible',value:'bob'}),false);
});
