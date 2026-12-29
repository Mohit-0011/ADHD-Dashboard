/* Adaptive dashboard. The existing workspace, ledger, timer and calendar are
 * authoritative. Only preferences and optional task metadata are added. */
(() => {
  'use strict';
  const A = window.Adaptive, E = window.LifeEngine;
  const root = document.getElementById('todayApp'), dialog = document.getElementById('dayDialog');
  const preview = () => window.LifeOSAuth?.isDemoMode() && new URLSearchParams(location.search).get('preview') === '1';
  let app, view = 'Today', filter = 'Plan', sync = '', lastMinute, snapshot;
  const state = () => app.getState(), esc = v => app.escapeHtml(String(v ?? ''));
  const dateKey = d => app.getTodayKey(d);
  const shift = (n, day = dateKey()) => E.shiftDateKey(day, n);
  const fmt = n => app.fmtDur(n);
  const local = key => new Date(key + 'T12:00:00');
  const dayLabel = k => local(k).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
  const clock = mins => String(Math.floor(mins/60)%24).padStart(2,'0')+':'+String(mins%60).padStart(2,'0')+(mins>=1440?' +1':'');
  const paths = {
    stack:'m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
    pause:'M8 5v14m8-14v14',
    Today:'M3 12h18M6 16h12M9 20h6M6 12a6 6 0 0 1 12 0M12 2v2M3 5l2 2m16-2-2 2',
    Week:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2',
    Journey:'M2 19 10 5l5 9 3-5 5 10H2ZM7 11l3 2 3-2',
    Tools:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    add:'M12 5v14M5 12h14', right:'M5 12h14M13 6l6 6-6 6',
    time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
    adjust:'M4 7h8m4 0h4M4 17h3m4 0h9M12 4v6m-5 4v6',
    done:'m5 12 5 5 9-10', close:'m6 6 12 12M18 6 6 18',
    play:'M7 4l13 8-13 8z', bolt:'M14 2 4 14h7l-1 8 10-12h-7z',
    spark:'m10 4 2.2 6L18 12l-5.8 2-2.2 6-2-6-6-2 6-2zM19 2v6m-3-3h6',
    pencil:'M5 16 17 4l3 3L8 19l-5 2zM14 7l3 3'
  };
  const icon = id => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="${id==='play'?'currentColor':'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
  const btn = (action, content, cls='', extra='') => `<button type="button" class="${cls}" data-do="${action}" ${extra}>${content}</button>`;
  const card = (title,extra,content) => `<section class="td-card"><div class="td-line"><h2>${title}</h2>${extra}</div>${content}</section>`;
  const status = () => preview() ? 'Sample · resets on reload' :
    sync==='error' || sync==='offline' ? 'Save failed · check connection' : sync==='saving' ? 'Saving…' :
    window.LifeOSAuth?.isDemoMode() || location.protocol==='file:' ? 'On this browser' : sync==='saved' ? 'Saved' : 'Connected';

  function seed(s) {
    s.userName='Maya';
    s.tasks = [
      ['Sketch the product roadmap',30,'steady','high'],
      ['Take a walk outside',15,'low','normal'],
      ['Review the team brief',25,'steady','normal'],
      ['Read a chapter',20,'low','normal'],
      ['Outline the next case study',50,'high','normal']
    ].map(([title,mins,effort,priority],i) => ({id:'demo-'+i,title,mins,approxMins:mins,effort,priority,quadrant:i?'q2':'q1',done:false}));
    const now = new Date();
    [25,45,0,55,30,65,15].forEach((m,i) => {
      const d = new Date(now); d.setDate(now.getDate()+i-6);
      s.pomoHeatmap[window.PlannerApp.getTodayKey(d)] = m;
    });
  }

  function model(settings = state().daySettings || {}, until = state().busyUntil) {
    const now = new Date(), today = dateKey(now), start = now.getHours()*60+now.getMinutes();
    const minutes = [15,30,60,90,120,180,240].includes(+settings.minutes) ? +settings.minutes : 90;
    const energy = Object.hasOwn(A.modes,settings.energy) ? settings.energy : 'steady';
    const busy = [];
    for (const b of [...state().blocks,...app.getCalendar()]) {
      if (b.done || b.allDay) continue;
      const offset = [shift(-1,today),today,shift(1,today)].indexOf(b.date || today)-1;
      if (offset < -1) continue;
      const at = offset*1440 + Math.floor(Number(b.start)*60);
      const end = offset*1440 + Math.ceil((Number(b.start)+Number(b.dur))*60);
      if (at < start+minutes && end > start) busy.push({title:b.title,start:at,end});
    }
    const buffer = Math.ceil(until/60000) - Math.floor(now.getTime()/60000);
    if (buffer>0 && Number.isFinite(buffer)) busy.push({title:'Protected time',start,end:start+buffer});
    return {today, start, energy, minutes, busy, protected:buffer>0, ...A.plan({tasks:state().tasks,today,start,minutes,energy,busy})};
  }

  function nav() {
    const name = String(state().userName || 'Friend');
    return `<header class="td-top"><div class="td-wrap td-line">
      ${btn('Today','<span class="td-emblem">'+icon('Journey')+'</span>Life OS','td-brand')}
      <nav aria-label="Workspace">${['Today','Week','Journey','Tools'].map(v=>btn(v,icon(v)+v,'',view===v?'aria-current="page"':'')).join('')}</nav>
      <div class="td-flex"><small id="tdSync" role="status">${status()}</small>
      ${preview()?'<a class="td-create" href="./auth.html?mode=register">Create workspace</a>':''}
      ${btn('account',esc(name[0].toUpperCase()),'td-avatar','aria-label="Workspace menu"')}</div>
    </div></header>`;
  }

  function hero(m) {
    const first = m.scheduled[0], active = app.timerRunning() || paused();
    const title = active ? state().tasks.find(t=>t.id === state().workingOnId)?.title || 'Focus session' :
      first?.task.title || (m.later.length ? 'Give yourself more room' : m.review.length ? 'Time to check in' : 'What matters today?');
    const details = active ? 'Your timer is '+(app.timerRunning()?'running':'paused') :
      first ? fmt(first.length)+' · '+first.reason+(first.partial?' · First step':'') :
      m.later.length ? 'No free slot fits. Try a longer window.' : m.review.length ? 'Confirm what you finished or add more time.' : 'Add one task and choose how much time you have.';
    const action = active ? 'resume' : first ? 'start' : m.later.length ? 'pace' : m.review.length ? 'review' : 'add';
    const label = active ? 'Open timer' : first ? (first.at > m.start ? 'Start early' : 'Start focus') :
      m.later.length ? 'Adjust time' : m.review.length ? 'Review tasks' : 'Add a task';
    return `<section class="td-hero"><div>
      <span class="td-kicker">${icon('spark')} ${active?'In focus':first?'Up next  ·  '+clock(first.at):'Your next step'}</span>
      <h1>${esc(title)}</h1><p>${details}</p>
      <div class="td-flex">${btn(action,icon(active||first?'play':action==='add'?'add':'adjust')+label,'td-primary')}
      ${!active && first?.at===m.start && first.length>5 ? btn('starter',icon('bolt')+'Just 5 min','td-glass') : ''}</div>
    </div></section>`;
  }
  function paused() {
    return state().pomoCustomMins && state().timerRemaining > 0 && state().timerRemaining < state().pomoCustomMins*60;
  }

  function row(t, subtitle, tag, tone='') {
    const data = 'data-id="'+esc(t.id)+'"';
    const late = !t.done && t.dueDate && new Date(t.dueDate) < new Date();
    const due = !t.done && t.dueDate ? ' · '+(late?'Overdue':'Due')+' '+dayLabel(t.dueDate.slice(0,10)) : '';
    return `<div class="td-row ${t.done?'td-complete':''}">
      ${btn('toggle',t.done?icon('done'):'','td-check',data+' aria-label="'+(t.done?'Reopen ':'Complete ')+esc(t.title)+'"')}
      ${btn('edit','<b>'+esc(t.title)+'</b><small>'+esc(subtitle)+'<span class="'+(late?'td-warn':'')+'">'+esc(due)+'</span></small>','td-entry',data)}
      <span class="td-tag ${tone}">${esc(tag)}</span>
      ${btn('edit',icon('pencil'),'td-mini',data+' aria-label="Edit '+esc(t.title)+'"')}
    </div>`;
  }
  const completed = day => state().tasks.filter(t=>t.done && t.completedAt && dateKey(new Date(t.completedAt))===day);
  function list(m) {
    const groups = {Plan:m.scheduled.length+m.review.length, Later:m.later.length+m.future.length, Done:completed(m.today).length};
    const tabs = Object.entries(groups).map(([k,n])=>btn('filter',k+' <span>'+n+'</span>','',`data-id="${k}" aria-pressed="${filter===k}"`)).join('');
    let rows = '';
    if (filter === 'Plan') {
      rows = m.review.map(t=>row(t,'Estimate reached · confirm or edit','Review','amber')).join('');
      const line = m.scheduled.map(s=>({at:s.at,html:row(s.task,clock(s.at)+' – '+clock(s.at+s.length)+' · '+fmt(s.length),s.partial?'Partial':s.task.priority==='high'?'Priority':A.modes[s.task.effort]?.label||'Flexible',s.task.priority==='high'?'amber':'')} ));
      for (const b of m.busy) line.push({at:b.start,html:`<div class="td-row td-event">${icon('Week')}<div>${esc(b.title)}<small>${b.start<0?'Yesterday':clock(b.start)} – ${clock(b.end)} · Busy</small></div></div>`});
      rows += line.sort((a,b)=>a.at-b.at).map(i=>i.html).join('');
      if (m.later.length) rows += btn('later',m.later.length+' outside this window · Review '+icon('right'),'td-note');
    } else if (filter === 'Later') {
      rows = [...m.later,...m.future].map(t=>row(t,t.planDate>m.today?'Planned '+dayLabel(t.planDate):'No room in this window',fmt(A.remaining(t)))).join('');
    } else {
      rows = completed(m.today).map(t=>row(t,'Completed today','Done')).join('');
    }
    const empty = filter==='Plan'?'Your schedule is clear. Add a task when you’re ready.':filter==='Done'?'Tasks you finish today will appear here.':'Nothing waiting. All open tasks fit.';
    const batch = state().carryBatch;
    const canUndo = batch?.today === m.today && batch.entries?.some(entry =>
      state().tasks.some(t=>t.id===entry.id && !t.done && t.planDate===batch.tomorrow));
    const controls = (filter==='Plan' && (m.scheduled.length || m.later.length || m.review.length)
      ? btn('carry',icon('Week')+'Move tasks to tomorrow','td-link') : '') +
      (canUndo ? btn('undoCarry','Undo last move','td-link') : '');
    return card('My plan','<div class="td-flex td-actions">'+btn('capture',icon('stack')+'Bulk add','td-link','aria-keyshortcuts="Control+k Meta+k" title="Paste a list (Ctrl or Cmd + K)"')+btn('add',icon('add')+'Add task','td-primary')+'</div>',`<div class="td-tabs">${tabs}</div>${rows||'<p class="td-empty">'+empty+'</p>'}${controls?'<div class="td-footer">'+controls+'</div>':''}`);
  }

  function pace(m) {
    const segments=A.timeline(m).map(b=>'<i class="'+b.kind+'" style="flex:'+(b.end-b.start)+'"></i>').join('');
    const busy=m.minutes-m.free;
    return card('My pace',btn('pace',icon('adjust')+'Replan','td-link'),`
      <p class="td-label">Energy right now</p><div class="td-choice">${Object.entries(A.modes).map(([k,v])=>btn('energy','<i class="td-energy '+k+'"></i>'+v.label,'',`data-id="${k}" aria-pressed="${m.energy===k}"`)).join('')}</div>
      ${btn('timelineDetail','<span class="td-line"><b>Next '+fmt(m.minutes)+'</b><span>'+clock(m.start)+' – '+clock(m.end)+'</span></span>'+
        '<span class="td-strip" aria-hidden="true">'+segments+'</span><small>'+fmt(m.planned)+' focus · '+fmt(busy)+' busy · '+fmt(m.free-m.planned)+' free</small>','td-schedule')}
      ${m.protected ? btn('clearBuffer','Free up protected time','td-link td-protect') :
        btn('buffer',icon('pause')+'Protect time','td-link td-protect')}`);
  }

  function week(full) {
    const days = Array.from({length:7},(_,i)=>shift(i-6));
    const values = days.map(day=>Number(state().pomoHeatmap[day])||0);
    const total = values.reduce((a,b)=>a+b,0), max = Math.max(...values,1);
    const bars = days.map((day,i)=>`<div title="${dayLabel(day)} · ${values[i]} min"><small>${values[i]||'–'}</small><div style="height:${Math.max(3,values[i]*60/max)}px"></div><small>${local(day).toLocaleDateString('en',{weekday:'short'})}</small></div>`).join('');
    const chart = card('Focus time',full?'Last 7 days':btn('Week',icon('right'),'td-mini','aria-label="Open week"'),`<p class="td-total">${fmt(total)} <small>over 7 days</small></p><div class="td-bars" aria-label="Focus minutes by day">${bars}</div>`);
    if (!full) return chart;
    const rows = days.reverse().map(day=>`<div class="td-stat"><b>${dayLabel(day)}</b><span>${completed(day).length} finished</span><span>${fmt(+state().pomoHeatmap[day]||0)}</span></div>`).join('');
    const tomorrow = state().tasks.filter(t=>!t.done && t.planDate>dateKey()).sort((a,b)=>a.planDate.localeCompare(b.planDate));
    return `<div class="td-columns"><div>${card('Daily review','Tasks & focus',rows)}${card('Coming up',btn('add',icon('add')+'Add task','td-link'),tomorrow.map(t=>row(t,dayLabel(t.planDate),fmt(A.remaining(t)))).join('')||'<p>No tasks scheduled ahead.</p>')}</div><div>${chart}${card('Weekly reflection','',`<p>What helped you focus this week?</p><p>${esc(state().reflections?.[shift(-app.getTodayWeekdayIdx())]||'')}</p>${btn('reflect','Write a reflection','td-link')}` )}</div></div>`;
  }

  function journey() {
    const tree = state().lifeTree;
    const sectors = E.getChildren(tree,E.ROOT_ID).map(n=>{
      const stat = E.computeNodeMetrics(tree,n.id);
      const cells = E.buildHeatmap(tree,n.id,28).map(c=>`<i title="${c.dateKey} · ${c.count} events" class="${c.net<0?'minus':c.net>0?'plus':''}"></i>`).join('');
      return btn('node',`<div class="td-line"><h2>${esc(n.title)}</h2>${icon('right')}</div><p>${E.getChildren(tree,n.id).length} goals · ${Math.round(stat.score)} / 100</p><div class="td-heat">${cells}</div>`,'td-card','data-id="'+esc(n.id)+'"');
    }).join('');
    return `<div class="td-line td-overview"><p>28 days of activity · Green shows gains, orange shows setbacks.</p>${btn('tree','Full map '+icon('right'),'td-link')}</div><div class="td-grid">${sectors}${btn('sector',icon('add')+'Add life area','td-card td-link')}</div>`;
  }
  function tools() {
    return '<div class="td-grid">'+[
      ['classic','Task matrix','Organize priorities and open the full dashboard.'],
      ['timeline','Calendar','Manage time blocks and linked calendars.'],
      ['deadlines','Deadlines','Review upcoming dates and reminders.'],
      ['journal','Journal','Record a win or write about your day.'],
      ['tree','Life map','Edit goals, habits and trackers.'],
      ['backup','Your data','Export a snapshot or restore a backup.']
    ].map(([k,t,d])=>btn(k,'<div class="td-line"><h2>'+t+'</h2>'+icon('right')+'</div><p>'+d+'</p>','td-card')).join('')+'</div>';
  }
  function render() {
    if (!app || !document.body.classList.contains('is-today')) return;
    const m = snapshot = model(), now = new Date();
    const title = view==='Today' ? 'Good '+(now.getHours()<12?'morning':now.getHours()<17?'afternoon':'evening')+', '+esc((state().userName||'Friend').split(' ')[0])+'.' : view==='Week'?'Your week':view==='Journey'?'Life areas':'Workspace tools';
    const body = view==='Today' ? '<div class="td-columns td-today">'+hero(m)+pace(m)+list(m)+week(false)+'</div>' : view==='Week'?week(true):view==='Journey'?journey():tools();
    const score = E.computeNodeMetrics(state().lifeTree,E.ROOT_ID).lifeScore;
    const focus = root.contains(document.activeElement) ? document.activeElement : null;
    root.innerHTML = nav()+`<main class="td-wrap"><div class="td-line td-intro"><div><small>${now.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'})}</small><h2>${title}</h2></div>
      ${btn('score','<i class="td-ring" style="--score:'+score/10+'%"></i><span>Life score<b>'+score+' / 1,000</b></span>','td-score')}</div>${body}</main>`;
    if (focus?.dataset.do) {
      const match = [...root.querySelectorAll('[data-do]')].find(el =>
        el.dataset.do===focus.dataset.do && el.dataset.id===focus.dataset.id && el.className===focus.className);
      match?.focus({preventScroll:true});
    }
    lastMinute = Math.floor(Date.now()/60000);
  }

  function show(title,html,save) {
    dialog.innerHTML = `<div class="td-line"><h2 id="dayDialogTitle">${title}</h2>${btn('close',icon('close'),'td-mini','aria-label="Close"')}</div>
      <form>${html}${save?'<button class="td-primary" type="submit">Save changes</button>':''}</form>`;
    dialog.querySelector('form').onsubmit = e=>{
      e.preventDefault();
      if (save) save(Object.fromEntries(new FormData(e.target)));
    };
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    dialog.querySelector('input,select,textarea')?.focus();
  }
  function persist(text) {
    dialog.close();
    app.saveAndLog('task','plan',text);
    app.renderAll();
  }
  function edit(t) {
    const choices = (opts, selected) => Object.entries(opts).map(([key,label])=>`<option value="${key}" ${key===String(selected)?'selected':''}>${label}</option>`).join('');
    show(t?'Edit task':'Add a task',`
      <label>What needs doing?<input name="title" required maxlength="180" pattern=".*\\S.*" placeholder="e.g. Write the introduction" value="${esc(t?.title)}"></label>
      <div class="td-pair"><label>Estimate in minutes<input name="mins" type="number" min="1" max="1440" required value="${t?A.duration(t):25}"></label>
      <label>Effort<select name="effort">${choices({low:'Light',steady:'Steady',high:'Deep'},t?.effort||'steady')}</select></label></div>
      <label>Priority<select name="priority">${choices({normal:'Normal',high:'High',low:'Low'},t?.priority||'normal')}</select></label>
      <label>Plan from<input name="planDate" type="date" required value="${esc(t?.planDate||dateKey())}"></label>
      <label>Deadline (optional)<input name="dueDate" type="datetime-local" value="${esc(t?.dueDate?.slice(0,16))}"></label>
      <small>Planning dates control when tasks enter the queue. Deadlines stay separate.</small>
      ${t?'<div class="td-line"><small>'+fmt(+t.focusSpent||0)+' logged</small>'+btn('delete','Delete task','td-warn','data-id="'+esc(t.id)+'"')+'</div>':''}`,data=>{
      const task = t || {id:'t_'+Date.now(),done:false,cat:'Work'};
      const quadrant = t && t.priority===data.priority ? t.quadrant : data.priority==='high'?'q1':data.priority==='low'?'q4':'q2';
      Object.assign(task,{...data,title:data.title.trim(),mins:+data.mins,approxMins:+data.mins,quadrant,starred:quadrant==='q1'});
      if (!t) state().tasks.unshift(task);
      filter = task.done?'Done':task.planDate>dateKey()||model().later.includes(task)?'Later':'Plan';
      persist(t?'Updated task':'Added task');
    });
  }
  function replan() {
    const m = model();
    show('Replan your day',`
      <label>Time from now<select name="minutes">${[15,30,60,90,120,180,240].map(n=>`<option value="${n}" ${n===m.minutes?'selected':''}>${fmt(n)}</option>`).join('')}</select></label>
      <label>Current energy<select name="energy">${Object.entries(A.modes).map(([k,v])=>`<option value="${k}" ${m.energy===k?'selected':''}>${v.label} · up to ${v.limit} min per task</option>`).join('')}</select></label>
      <div id="tdPreview" aria-live="polite"></div>
      <small>One session per task, with 5-minute breaks in each gap. The window moves with the clock. Busy times stay protected and deadlines never move.</small>`,d=>{
        state().daySettings = {minutes:+d.minutes,energy:d.energy};
        filter='Plan'; persist('Adjusted time and energy');
      });
    const form = dialog.querySelector('form');
    form.onchange=()=>{
      const p = model(Object.fromEntries(new FormData(form)));
      form.querySelector('#tdPreview').innerHTML =
        '<b>'+fmt(p.planned)+' focus · '+p.later.length+' outside this window</b>'+
        p.scheduled.map(s=>'<p>'+clock(s.at)+' · '+esc(s.task.title)+' · '+fmt(s.length)+'</p>').join('')+
        (p.later.length?'<p class="td-warn">Later · '+p.later.map(t=>esc(t.title)).join(', ')+'</p>':'');
    };
    form.onchange();
  }
  function bulkAdd() {
    show('Turn a list into tasks',`
      <label>One task per line<textarea name="lines" rows="5" maxlength="8000" required placeholder="Draft proposal 30m !high&#10;Take a walk 10m #light&#10;Research venues 1h tomorrow"></textarea></label>
      <small>Add optional tags at the end. Use 20m or 1h, !high or !low, #light or #deep, and tomorrow. Defaults to 25 min today.</small>
      <div id="tdPreview" aria-live="polite"></div>`,()=>{
        const tasks=parse();
        if (!tasks.length) return;
        const key=Date.now();
        tasks.forEach((t,i)=>t.id='t_'+key+'_'+i);
        state().tasks.unshift(...tasks);
        view='Today'; filter=model().scheduled.some(s=>tasks.includes(s.task))?'Plan':'Later';
        persist('Added '+tasks.length+' tasks');
        app.showToast('Tasks added',tasks.length+' added to your workspace','✓');
      });
    const form=dialog.querySelector('form'), submit=form.querySelector('[type="submit"]');
    const out=form.querySelector('#tdPreview');
    function parse() {
      let tasks=[];
      try {
        const today=dateKey();
        tasks=A.capture(form.elements.lines.value,today,shift(1,today));
        out.innerHTML=tasks.length ? '<b>'+tasks.length+' tasks · '+fmt(tasks.reduce((n,t)=>n+t.mins,0))+'</b>'+
          tasks.map(t=>'<p>'+esc(t.title)+'<small>'+fmt(t.mins)+' · '+(t.planDate===today?'Today':'Tomorrow')+' · '+A.modes[t.effort].label+' · '+t.priority+' priority</small></p>').join('') :
          'Preview up to 30 tasks here.';
      } catch (error) { out.textContent=error.message; }
      submit.disabled=!tasks.length;
      submit.textContent=tasks.length===1?'Add 1 task':'Add tasks';
      return tasks;
    }
    form.oninput=parse;
    parse();
  }

  function protect() {
    if (app.timerRunning() || paused()) {
      return show('Focus in progress','<p>Reset your current timer before protecting time.</p>'+btn('resume','Open timer','td-primary'));
    }
    const until=n=>(Math.floor(Date.now()/60000)+Number(n))*60000;
    show('Protect time now',`
      <label>How long will you be busy?<select name="duration">${[5,10,15,20,30,45,60,90,120].map(n=>'<option value="'+n+'" '+(n===15?'selected':'')+'>'+fmt(n)+'</option>').join('')}</select></label>
      <div id="tdPreview" aria-live="polite"></div>
      <small>Reserves time in Today only. Your calendar and deadlines stay unchanged. Release it early from My pace.</small>`,d=>{
        state().busyUntil=until(d.duration);
        filter='Plan'; persist('Protected time');
      });
    const form=dialog.querySelector('form');
    form.onchange=()=>{
      const n=Number(form.elements.duration.value), m=model(undefined,until(n)), next=m.scheduled[0];
      form.querySelector('#tdPreview').innerHTML='<b>Busy until '+clock(m.start+n)+'</b><p>'+
        (next?'Next at '+clock(next.at)+' · '+esc(next.task.title):'No tasks fit in this window.')+'</p><small>'+
        fmt(m.planned)+' focus · '+m.later.length+' in Later</small>';
      form.querySelector('[type="submit"]').textContent='Protect '+fmt(n);
    };
    form.onchange();
  }

  function carryDialog() {
    const today = dateKey(), tomorrow = shift(1,today);
    const tasks = state().tasks.filter(t=>!t.done && !(t.planDate>today));
    const choices = tasks.map(t=>{
      const due = t.dueDate && t.dueDate.slice(0,10)<=today;
      const active = (app.timerRunning() || paused()) && t.id===state().workingOnId;
      return `<label class="td-carry"><input type="checkbox" name="task" value="${esc(t.id)}" ${active?'disabled':''}>
        <span>${esc(t.title)}<small class="${due?'td-warn':''}">${active?'In focus':due?'Due today or overdue':fmt(A.remaining(t))+' left'}</small></span></label>`;
    }).join('');
    show('Move to '+dayLabel(tomorrow),`
      <p>Select what can wait. The original deadlines will stay in place.</p>
      <div>${choices}</div><small id="carrySummary" aria-live="polite"></small>`,()=>{
      if (today!==dateKey()) { dialog.close(); render(); return; }
      const ids = new FormData(dialog.querySelector('form')).getAll('task');
      if (!ids.length) return;
      state().carryBatch=A.carry(state().tasks,ids,today,tomorrow);
      filter='Plan'; persist('Moved selected tasks to tomorrow');
    });
    const form = dialog.querySelector('form');
    form.onchange = ()=>{
      const ids = new FormData(form).getAll('task');
      const minutes = tasks.filter(t=>ids.includes(String(t.id))).reduce((sum,t)=>sum+A.remaining(t),0);
      form.querySelector('#carrySummary').textContent=ids.length+' selected · '+fmt(minutes)+' moved';
      const button = form.querySelector('[type="submit"]');
      button.disabled=!ids.length;
      button.textContent='Move to tomorrow';
    };
    form.onchange();
  }
  function click(e) {
    const el = e.target.closest('[data-do]');
    if (!el) return;
    const {do:action,id} = el.dataset;
    const t = state().tasks.find(item=>String(item.id)===id);
    if (['Today','Week','Journey','Tools'].includes(action)) {
      document.body.classList.remove('lo-home-mode');
      document.body.classList.add('is-today');
      view=action; filter='Plan'; render(); window.scrollTo(0,0); return;
    }
    switch (action) {
      case 'capture': return bulkAdd();
      case 'buffer': return protect();
      case 'clearBuffer':
        delete state().busyUntil; filter='Plan'; return persist('Released protected time');
      case 'timelineDetail': {
        const m=model();
        return show('Next '+fmt(m.minutes),A.timeline(m).map(b=>
          '<div class="td-slot '+b.kind+'"><small>'+clock(b.start)+' – '+clock(b.end)+' · '+fmt(b.end-b.start)+'</small><b>'+esc(b.title)+'</b></div>').join('')+btn('pace','Replan','td-primary'));
      }
      case 'carry': return carryDialog();
      case 'undoCarry':
        if (state().carryBatch?.today === dateKey()) A.undoCarry(state().tasks,state().carryBatch);
        delete state().carryBatch; filter='Plan'; return persist('Undid last move');
      case 'add': return edit();
      case 'edit': if (t) edit(t); return;
      case 'delete':
        if (!t) return;
        show('Delete this task?', '<p>'+esc(t.title)+'</p><small>Past focus sessions and earned points will stay in your history.</small>'+btn('confirmDelete','Delete','td-danger','data-id="'+esc(t.id)+'"'));
        return;
      case 'confirmDelete':
        if (!t) return;
        state().tasks=state().tasks.filter(x=>x!==t); persist('Removed task'); return;
      case 'toggle':
        if (!t) return;
        app.setTaskDone(t,!t.done);
        app.saveAndLog('task',t.done?'complete':'reopen',t.title); app.renderAll();
        app.showToast(t.done?'Task complete':'Task reopened',t.done?'See Done to undo':'Plan updated','✓');
        return;
      case 'starter':
      case 'start': {
        const m = model(), item=m.scheduled[0];
        if (!item || item.task.id!==snapshot.scheduled[0]?.task.id || app.timerRunning()) return render();
        if (action==='starter') {
          if (item.at!==m.start || item.length<5 || paused()) return render();
          app.startPomodoroForTask(item.task.id,5); render(); return;
        }
        if (item.at>m.start) {
          show('Your next free slot',`<p>${esc(item.task.title)} fits at ${clock(item.at)}. Starting now would change the suggested schedule.</p>${btn('early','Start now anyway','td-primary')}`);
          return;
        }
        app.startPomodoroForTask(item.task.id,item.length); render(); return;
      }
      case 'early': {
        const next=model().scheduled[0]; dialog.close();
        if (next && !app.timerRunning()) app.startPomodoroForTask(next.task.id,next.length);
        return render();
      }
      case 'resume': dialog.close(); return app.openFocusOverlay();
      case 'review': return edit(model().review[0]);
      case 'later': filter='Later'; return render();
      case 'filter': filter=id; return render();
      case 'pace': return replan();
      case 'energy':
        state().daySettings={minutes:model().minutes,energy:id}; filter='Plan';
        return app.saveAndLog('task','energy','Changed pace');
      case 'reflect': {
        const key=shift(-app.getTodayWeekdayIdx());
        return show('Weekly reflection','<label>What helped? What would you change?<textarea rows="6" name="text" maxlength="2000">'+esc(state().reflections?.[key])+'</textarea></label>',data=>{
          state().reflections=state().reflections||{}; state().reflections[key]=data.text.trim(); persist('Saved weekly reflection');
        });
      }
      case 'score': return window.LifeUI.openDetailModal(E.ROOT_ID);
      case 'node': return window.LifeUI.openDetailModal(id);
      case 'sector': return window.LifeUI.openQuickAddModal(E.ROOT_ID,'sector');
      case 'tree': return app.setView('lifeos');
      case 'classic': return app.setView('home');
      case 'timeline': case 'deadlines': case 'journal': return app.setView(action);
      case 'backup': document.querySelector('#openDataBtn').click(); return;
      case 'close': return dialog.close();
      case 'account': return show('Your workspace','<p>'+esc(state().userName)+' · '+status()+'</p>'+
        (preview()?'<a href="./auth.html">Leave sample day →</a>':
        '<a href="./profile.html">Account settings →</a>'+btn('logout','Sign out','td-primary')));
      case 'logout': window.LifeOSAuth.logout(); return;
    }
  }
  function init(api) {
    app=api;
    document.addEventListener('keydown',e=>{
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase()!=='k' || dialog.open ||
          !document.body.classList.contains('is-today') ||
          document.querySelector('#focusOverlay:not(.hidden),#modalBackdrop:not(.hidden),dialog[open]')) return;
      e.preventDefault(); bulkAdd();
    });
    root.addEventListener('click',click);
    dialog.addEventListener('click',click);
    const back=document.getElementById('backToday');
    back.dataset.do='Today'; back.addEventListener('click',click);
    window.LifeOSAuth?.onSyncStatus(s=>{
      sync=s; const out=root.querySelector('#tdSync'); if (out) out.textContent=status();
    });
    setInterval(()=>{
      if (lastMinute!==Math.floor(Date.now()/60000) && !dialog.open && view==='Today') render();
    },5000);
    render();
  }
  window.Today={init,seed,preview,refresh:()=>queueMicrotask(render),add:()=>edit()};
})();
