const $ = id => document.getElementById(id);
const state = { user:null, csrfToken:null, thread:localStorage.getItem('splitmate-demo-thread')||'weekend-crew', threads:[], messages:[], busy:false, prevSignature:'' };
const confirming = new Set();
let settlementsSignature = '';
let refreshId = 0;
let appliedRefreshId = 0;
const api = async (url,init={})=>{
  const response=await fetch(url,{...init,headers:{'Content-Type':'application/json',...(state.csrfToken?{'X-CSRF-Token':state.csrfToken}:{}),...(init.headers||{})},cache:'no-store'});
  const body=await response.json().catch(()=>({}));
  if(response.status===401){document.body.classList.add('session-loading');location.replace('/login');}
  if(!response.ok) throw new Error(body.error||`Request failed (${response.status})`);
  return body;
};
const money = n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const thread = ()=>state.threads.find(t=>t.id===state.thread)||state.threads[0];
function node(tag,cls,text){const el=document.createElement(tag); if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;}
function toast(text){$('toast').textContent=text;$('toast').classList.add('show');clearTimeout(toast._timer);toast._timer=setTimeout(()=>$('toast').classList.remove('show'),3200);}
function time(ms){return new Date(ms).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});}
function empty(el){el.replaceChildren();}
function setThread(id,open=true){
  state.thread=id;
  state.messages=[];
  state.prevSignature='';
  settlementsSignature='';
  appliedRefreshId=++refreshId;
  $('messages').replaceChildren(node('div','loading-chat','Loading your conversation…'));
  for(const target of ['summaryContent','mobileSummaryContent']){
    $(target).replaceChildren(node('p','','Loading settlements…'));
  }
  $('settlementsDialog').close();
  $('editSplitDialog').close();
  $('renameSplitDialog').close();
  localStorage.setItem('splitmate-demo-thread',id);
  const t=thread();
  $('headerTitle').textContent=t.name;
  $('detailTitle').textContent=t.name;
  $('headerAvatar').textContent=t.emoji;
  $('detailAvatar').textContent=t.emoji;
  $('headerSub').textContent=t.subtitle;
  renderMembers();
  $('composer').placeholder=`Message ${t.name}...`;
  if(open)$('shell').classList.add('chat-open');
  renderThreads();
  refresh(true).catch(err=>toast(err.message));
}
function renderThreads(){empty($('threadList'));for(const t of state.threads){const btn=node('button',`thread ${state.thread===t.id?'selected':''}`);btn.type='button';btn.setAttribute('aria-label',`Open ${t.name}`);const ava=node('div','thread-ava',t.emoji);ava.style.background=t.color;const copy=node('div','thread-copy');copy.append(node('strong','',t.name),node('p','',t.subtitle));btn.append(ava,copy,node('span','thread-time','›'));btn.onclick=()=>setThread(t.id);$('threadList').append(btn);}}
function renderMembers(){
  const target=$('groupMembers');empty(target);
  const people=thread().members;$('memberCount').textContent=people.length;
  for(const person of people){
    const row=node('div','member');const info=node('div','');
    info.append(node('strong','',person.name),node('small','',person.id===state.user.id?'Signed in':'Group member'));
    row.append(node('div',`member-ava ${person.username}`,person.avatar),info);target.append(row);
  }
}
async function verifySession(){
  const session=await api('/api/auth/session');
  if(!session.user || (state.user && session.user.id!==state.user.id)){
    document.body.classList.add('session-loading');location.replace('/login');throw new Error('Your account session changed.');
  }
  state.csrfToken=session.csrfToken;
  return session;
}
function renderExpenseDraft(message,container){
  const e=message.expense;if(!e)return;
  const box=node('div','expense-inner');box.append(node('div','expense-topline','SPLIT PROPOSAL'),node('div','expense-title',e.description),node('div','expense-total',money(e.totalCents)));
  e.names.forEach((person,index)=>{
    const line=node('div','expense-person');
    line.append(node('span','',index===0?`${person} (paid upfront)`:person));
    if(e.amountsCents)line.append(node('b','',money(e.amountsCents[index])));
    box.append(line);
  });
  box.append(node('div','expense-info',e.status==='draft'?'Review this split first. No requests have been sent.':'This proposal is no longer editable.'));
  if(e.status==='draft'){
    const canConfirm=state.user.id===e.organizerId && Boolean(e.amountsCents);
    const button=node('button','card-action',state.user.id===e.organizerId?'Confirm & create requests':`Only ${e.organizer} can confirm`);
    button.disabled=!canConfirm||confirming.has(e.id);
    button.onclick=async()=>{
      button.disabled=true;
      try{await confirmExpense(e.id,e.amountsCents);}
      catch(error){toast(error.message);button.disabled=false;}
    };
    box.append(button);
    if(canConfirm){
      const edit=node('button','card-secondary edit-split','Edit amounts');
      edit.disabled=confirming.has(e.id);
      edit.onclick=()=>openSplitEditor(e);
      box.append(edit);
    }
  }
  if(e.status!=='confirmed')appendSplitManagement(e,box);
  container.append(box);
}
function appendSplitManagement(expense,container){
  if(state.user.id!==expense.organizerId)return;
  const actions=node('div','split-management');
  if(expense.status!=='cancelled'){
    const rename=node('button','card-secondary','Rename split');
    rename.onclick=()=>openRenameSplit(expense);
    actions.append(rename);
  }
  const remove=node('button','card-secondary delete-split','Delete split');
  remove.onclick=async()=>{
    const confirmation=expense.shares.some(share=>share.status==='paid')
      ? `Delete “${expense.description}” for everyone? Completed payments stay on record and are not refunded.`
      : `Delete “${expense.description}” for everyone? Its payment links will stop working.`;
    if(!window.confirm(confirmation))return;
    remove.disabled=true;
    try{
      await api(`/api/expenses/${encodeURIComponent(expense.id)}`,{method:'DELETE'});
      if($('settlementDetail').dataset.expenseId===expense.id)showSettlements();
      toast('Split deleted.');
      await refresh(true).catch(()=>{});
    }catch(error){toast(error.message);remove.disabled=false;}
  };
  actions.append(remove);
  container.append(actions);
}
function openRenameSplit(expense){
  const dialog=$('renameSplitDialog'), input=$('splitTitle'), error=$('renameSplitError');
  const save=$('saveSplitTitle'), cancel=$('cancelRenameSplit');
  input.value=expense.description;
  error.textContent='';
  input.disabled=save.disabled=cancel.disabled=false;
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(save.disabled)event.preventDefault();};
  $('renameSplitForm').onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const title=input.value.trim();
    if(!title){error.textContent='Enter a title.';return;}
    input.disabled=save.disabled=cancel.disabled=true;
    try{
      await api(`/api/expenses/${encodeURIComponent(expense.id)}`,{method:'PATCH',body:JSON.stringify({title})});
      dialog.close();
      toast('Split title updated.');
      await refresh(true).catch(()=>{});
    }catch(err){
      error.textContent=err.message;
      input.disabled=save.disabled=cancel.disabled=false;
    }
  };
  dialog.showModal();
  input.select();
}
async function confirmExpense(id,amountsCents){
  if(confirming.has(id))throw new Error('This split is already being confirmed.');
  confirming.add(id);
  try{
    const result=await api(`/api/expenses/${encodeURIComponent(id)}/confirm`,{
      method:'POST',body:JSON.stringify({amountsCents})
    });
    toast(result.shares.length?'Split confirmed! Payment requests created.':'Split confirmed. No payment requests needed.');
    await refresh(true).catch(()=>{});
  }finally{confirming.delete(id);}
}
function parseShare(value){
  if(!/^\d{1,5}(?:\.\d{1,2})?$/.test(value.trim()))return null;
  const [whole,fraction='']=value.trim().split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}
function openSplitEditor(expense){
  if(confirming.has(expense.id))return;
  const dialog=$('editSplitDialog'), fields=$('editSplitFields'), balance=$('editSplitBalance');
  const submit=$('confirmEditedSplit'), cancel=$('cancelEditSplit');
  $('editSplitTotal').textContent=`${expense.description} · ${money(expense.totalCents)} total (USD)`;
  empty(fields);
  const inputs=expense.names.map((name,index)=>{
    const label=node('label','split-input-row');
    const input=node('input','split-amount');
    input.type='text';
    input.inputMode='decimal';
    input.maxLength=8;
    input.value=(expense.amountsCents[index]/100).toFixed(2);
    label.append(node('span','',index===0?`${name} (paid upfront)`:name),input);
    fields.append(label);
    return input;
  });
  function updateBalance(){
    const amounts=inputs.map(input=>parseShare(input.value));
    const invalid=amounts.some(amount=>amount===null || amount>expense.totalCents);
    const difference=expense.totalCents-amounts.reduce((sum,amount)=>sum+(amount??0),0);
    balance.textContent=invalid?'Enter a valid amount for each person, with up to two decimal places.'
      :difference>0?`${money(difference)} left to allocate.`
      :difference<0?`${money(-difference)} over the total.`:'Amounts match the expense total.';
    submit.disabled=invalid||difference!==0;
    return submit.disabled?null:amounts;
  }
  fields.oninput=updateBalance;
  cancel.disabled=false;
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(cancel.disabled)event.preventDefault();};
  $('editSplitForm').onsubmit=async event=>{
    event.preventDefault();
    if(cancel.disabled)return;
    const amounts=updateBalance();
    if(!amounts)return;
    submit.disabled=cancel.disabled=true;
    inputs.forEach(input=>{input.disabled=true;});
    try{await confirmExpense(expense.id,amounts);dialog.close();}
    catch(error){
      inputs.forEach(input=>{input.disabled=false;});
      cancel.disabled=submit.disabled=false;
      balance.textContent=error.message;
    }
  };
  updateBalance();
  dialog.showModal();
}
async function copyLink(token){const url=new URL(`/pay/${encodeURIComponent(token)}`,location.origin).href;try{await navigator.clipboard.writeText(url);toast('Payment link copied!');}catch{window.prompt('Copy this payment URL:',url);}}
function renderConfirmed(message,container){
  const e=message.expense;if(!e)return;
  const box=node('div','expense-inner');box.append(node('div','expense-topline','PAYMENT REQUESTS READY'),node('div','expense-title',e.description),node('div','expense-total',money(e.totalCents)));
  const note=node('div','expense-info',e.shares.length
    ? 'Each share has its own PayPal Sandbox checkout. Only the named participant can pay. Test funds go to the configured merchant.'
    : 'No payment requests are needed for this split.');box.append(note);container.append(box);
  appendSplitManagement(e,box);
  const shares=node('div','confirmed-shares');
  e.shares.forEach(s=>{
    const line=node('div','share-line');const person=node('div','');person.append(node('div','share-name',s.person),node('div','share-amount',money(s.amountCents)));
    const actions=node('div','share-actions');
    if(s.status==='paid'){actions.append(node('span','status-pill paid','✓ Paid'));}
    else {
      actions.append(node('span','status-pill','Unpaid'));
      if(state.user.id===s.personId||state.user.id===e.organizerId){const go=node('button','card-secondary',state.user.id===s.personId?'Pay now':'Open');go.onclick=()=>{location.href=`/pay/${encodeURIComponent(s.token)}`;};actions.append(go);}
      if(s.token){const copy=node('button','card-secondary','↗');copy.title=`Copy ${s.person}'s payment link`;copy.setAttribute('aria-label',`Copy ${s.person}'s payment link`);copy.onclick=()=>copyLink(s.token);actions.append(copy);}
    }
    line.append(person,actions);shares.append(line);
  });
  container.append(shares);
}
function renderMessages(){
  const messages=$('messages'),previousScroll=messages.scrollTop;
  const nearBottom=messages.scrollHeight-previousScroll-messages.clientHeight<140;
  empty(messages);
  const date=node('div','date-divider','GROUP CONVERSATION');messages.append(date);
  for(const msg of state.messages){
    const row=node('div',`message-row ${msg.senderId===state.user.id?'mine':''} ${msg.sender==='SplitMate'?'bot':''}`);
    if(msg.kind==='expense_confirmed' && msg.expense){
      row.id=`expense-${msg.expense.id}`;
      row.tabIndex=-1;
    }
    if(msg.senderId!==state.user.id)row.append(node('div','sender-name',msg.sender));
    const bubble=node('div','message-bubble');
    if(msg.sender==='SplitMate'){
      const label=node('div','bot-label');label.append(node('span','bot-mark','✦'),node('span','','SplitMate assistant'));bubble.append(label);
      if(msg.text)bubble.append(node('div','bot-body',msg.text));
      if(msg.kind==='expense_draft')renderExpenseDraft(msg,bubble);
      if(msg.kind==='expense_confirmed')renderConfirmed(msg,bubble);
    } else bubble.textContent=msg.text;
    row.append(bubble,node('div','chat-timestamp',time(msg.createdAt)));messages.append(row);
  }
  if(nearBottom || !state.prevSignature)messages.scrollTop=messages.scrollHeight;
  else messages.scrollTop=previousScroll;
}
function renderSettlements(target,settlements){
  empty(target);
  for(const [direction,title] of [['pay','I owe'],['collect','Owed to me']]){
    const entries=settlements.filter(entry=>entry.direction===direction);
    const total=entries.reduce((sum,entry)=>sum+entry.amountCents,0);
    const section=node('section','summary-card settlement-section');
    section.append(node('h3','summary-title',title),node('div','summary-big',money(total)));
    if(!entries.length)section.append(node('p','','No pending payments in this group.'));
    for(const entry of entries){
      const button=node('button','settlement-row');
      button.type='button';
      const labels=node('span','');
      labels.append(node('strong','',entry.description),node('small','',direction==='pay'?`Organized by ${entry.organizer}`:`From ${entry.person}`));
      button.append(labels,node('b','',money(entry.amountCents)));
      button.onclick=()=>openSettlement(entry.expenseId).catch(error=>toast(error.message));
      section.append(button);
    }
    target.append(section);
  }
}
function showSettlements(){
  const detail=$('settlementDetail');
  detail.hidden=true;
  delete detail.dataset.expenseId;
  $('mobileSummaryContent').hidden=false;
  const dialog=$('settlementsDialog');
  if(!dialog.open)dialog.showModal();
}
async function openSettlement(id){
  const dialog=$('settlementsDialog');
  const card=$(`expense-${id}`);
  if(card){
    dialog.close();
    card.focus({preventScroll:true});
    card.scrollIntoView({block:'center'});
    return;
  }
  const active=state.thread;
  const {expense}=await api(`/api/expenses/${encodeURIComponent(id)}`);
  if(active!==state.thread)return;
  showSettlements();
  $('mobileSummaryContent').hidden=true;
  const detail=$('settlementDetail');
  const back=node('button','card-secondary','Back to pending settlements');
  back.onclick=showSettlements;
  detail.replaceChildren(back);
  renderConfirmed({expense},detail);
  detail.dataset.expenseId=expense.id;
  detail.hidden=false;
  back.focus();
}
async function refresh(force=false){
  const active=state.thread;
  const requestId=++refreshId;
  await verifySession();
  const data=await api(`/api/chats/${encodeURIComponent(active)}/messages`);
  if(active!==state.thread || requestId<appliedRefreshId)return;
  appliedRefreshId=requestId;
  const signature=JSON.stringify(data.messages);
  if(force||signature!==state.prevSignature){state.messages=data.messages;renderMessages();state.prevSignature=signature;}
  const nextSettlements=JSON.stringify(data.settlements);
  if(nextSettlements!==settlementsSignature){
    for(const target of ['summaryContent','mobileSummaryContent'])renderSettlements($(target),data.settlements);
    const detail=$('settlementDetail');
    if($('settlementsDialog').open && !detail.hidden){
      const entry=data.settlements.find(row=>row.expenseId===detail.dataset.expenseId);
      if(entry)detail.querySelector('.expense-title').textContent=entry.description;
      else showSettlements();
    }
    settlementsSignature=nextSettlements;
  }
}
async function send(event){
  event.preventDefault();if(state.busy)return;
  const text=$('composer').value.trim();if(!text)return;
  state.busy=true;$('sendBtn').disabled=true;$('composer').value='';
  try{await api(`/api/chats/${encodeURIComponent(state.thread)}/messages`,{method:'POST',body:JSON.stringify({text})});await refresh(true);}catch(err){$('composer').value=text;toast(err.message);}finally{state.busy=false;$('sendBtn').disabled=false;renderMessages();$('composer').focus();}
}
async function init(){
  const session=await verifySession();state.user=session.user;
  localStorage.removeItem('splitmate-demo-person');
  const meta=await api('/api/chats');state.threads=meta.threads;
  if(!state.threads.length)throw new Error('This account has no groups.');
  if(!state.threads.some(t=>t.id===state.thread))state.thread=state.threads[0].id;
  $('accountName').textContent=state.user.name;
  $('personAvatar').textContent=state.user.avatar;
  $('headerUserAvatar').textContent=state.user.avatar;
  $('headerUserName').textContent=state.user.name;
  $('logoutBtn').onclick=async()=>{
    $('logoutBtn').disabled=true;
    try{await api('/api/auth/logout',{method:'POST',body:'{}'});document.body.classList.add('session-loading');
      localStorage.setItem('splitmate-auth-change',String(Date.now()));location.replace('/login');
    }catch(error){toast(error.message);$('logoutBtn').disabled=false;}
  };
  document.body.classList.remove('session-loading');
  $('composeForm').onsubmit=send;
  $('composer').onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();$('composeForm').requestSubmit();}};
  $('exampleBtn').onclick=()=>{
    const peers=thread().members.filter(person=>person.id!==state.user.id).map(person=>person.name);
    $('composer').value=`@SplitMate I paid $96 for dinner with ${peers.join(' and ')}. Split equally.`;
    $('composer').focus();
  };
  $('backBtn').onclick=()=>$('shell').classList.remove('chat-open');
  $('settlementsBtn').onclick=showSettlements;
  $('closeSettlements').onclick=()=>$('settlementsDialog').close();
  const dialog=$('infoDialog');$('infoBtn').onclick=()=>dialog.showModal();$('closeInfo').onclick=()=>dialog.close();$('gotIt').onclick=()=>dialog.close();
  try {const config=await api('/api/config');$('modeLabel').textContent=config.aiEnabled?'✦ Gemini enabled.':'Rule-based demo · add API key for AI';}catch{}
  setThread(state.thread,false);
  setInterval(()=>{if(document.visibilityState==='visible')refresh().catch(()=>{});},2500);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/service-worker.js').catch(()=>{});
}
init().catch(error=>{console.error(error);toast(`Could not load app: ${error.message}`);});

window.addEventListener('storage',event=>{if(event.key==='splitmate-auth-change'){document.body.classList.add('session-loading');location.replace('/login');}});
window.addEventListener('pageshow',event=>{if(event.persisted){document.body.classList.add('session-loading');location.reload();}});
