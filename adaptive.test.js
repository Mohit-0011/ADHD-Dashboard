const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, gaps } = require('./assets/adaptive');
const today = '2026-12-31';
const make = (tasks, params={}) => plan({today, start:600, minutes:60, tasks, ...params});
const task = (id,mins=25,extra={})=>({id,mins,...extra});

test('carry-over preserves deadlines, skips completed work and undoes only unchanged dates',()=>{
  const {carry,undoCarry}=require('./assets/adaptive');
  const tasks=[task(1,15,{dueDate:today}),task(2,20,{planDate:today}),task(3,30,{done:true}),task(4)];
  const batch=carry(tasks,['1','2','3','4'],today,'2027-01-01');
  assert.equal(batch.entries.length,3);
  assert.equal(tasks[0].dueDate,today);
  assert.equal(tasks[0].planDate,'2027-01-01');
  assert.equal(tasks[2].planDate,undefined);
  tasks[3].planDate='2027-01-05';
  undoCarry(tasks,JSON.parse(JSON.stringify(batch)));
  assert.equal(tasks[0].planDate,undefined);
  assert.equal(tasks[1].planDate,today);
  assert.equal(tasks[3].planDate,'2027-01-05');
});

test('overlapping events, adjacent events and a meeting already in progress',()=>{
  assert.deepEqual(gaps(600,680,[{start:620,end:640},{start:590,end:630},{start:640,end:645},{start:655,end:700}]),[[645,655]]);
});
test('a full calendar defers every task without moving its deadline',()=>{
  const t=Object.freeze(task(1,25,{dueDate:today+'T12:00'}));
  const p=make([t],{busy:[{start:600,end:660}]});
  assert.deepEqual(p.later,[t]);
  assert.equal(p.free,0);
  assert.equal(p.planned,0);
});
test('deadlines outrank preferences and explicit future tasks stay separate',()=>{
  const p=make([task(1,10,{effort:'low'}),task(2,10,{dueDate:today}),task(3,10,{planDate:'2027-01-01'}),task(4,10,{done:true})],{energy:'low'});
  assert.deepEqual(p.scheduled.map(s=>s.task.id),[2,1]);
  assert.deepEqual(p.future.map(t=>t.id),[3]);
});
test('short sessions respect energy and preserve the full estimate',()=>{
  const t=task(1,50);
  assert.equal(make([t],{energy:'low'}).planned,15);
  assert.equal(make([t],{energy:'steady'}).planned,30);
  assert.equal(make([t],{energy:'high'}).planned,50);
  assert.equal(t.mins,50);
});
test('completed sessions count toward estimates, never auto-complete a task',()=>{
  const p=make([task(1,25,{focusSpent:20}),task(2,25,{focusSpent:30})]);
  assert.equal(p.planned,5);
  assert.equal(p.review[0].id,2);
});
test('a focus window can cross midnight while respecting tomorrow’s events',()=>{
  const p=make([task(1,20),task(2,20)],{start:1420,busy:[{start:1440,end:1455}]});
  assert.deepEqual(p.scheduled.map(s=>s.at),[1420,1455]);
});
test('no time overlap, lost work, repeated work or budget overflow across busy days',()=>{
  for (let minutes=15;minutes<=240;minutes+=5) {
    const busy=[{start:623,end:640},{start:681,end:695}];
    const tasks=Array.from({length:12},(_,i)=>task(i,1+(i*13)%47));
    const p=make(tasks,{busy,minutes});
    const ids=[...p.scheduled.map(s=>s.task),...p.later].map(t=>t.id);
    assert.equal(new Set(ids).size,tasks.length);
    assert.equal(ids.length,tasks.length);
    assert.ok(p.planned<=p.free);
    let end=600;
    for (const s of p.scheduled) {
      assert.ok(s.at>=end && s.at+s.length<=600+minutes);
      end=s.at+s.length;
      assert.ok(!busy.some(b=>b.start<end && b.end>s.at));
    }
  }
});
