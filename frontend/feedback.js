'use strict';

const feedbackStorageKey=STORAGE_KEY+'-feedback';

function readLocalFeedback(){
  const entries=JSON.parse(localStorage.getItem(feedbackStorageKey)??'[]');
  if(!Array.isArray(entries)||!entries.every(entry=>entry&&
    ['improvement','bug'].includes(entry.kind)&&typeof entry.summary==='string'&&typeof entry.details==='string')){
    throw new Error('Invalid saved feedback');
  }
  return entries;
}

function feedbackKey(){
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  return feedbackUuid(bytes);
}
function feedbackUuid(bytes){
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function publishReport(entry,key){
  const response=await fetch('/api/feedback',{
    method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(entry)
  });
  if(response.status===429)throw new Error('Too many submissions. Try again in ten minutes.');
  if(!response.ok)throw new Error('The shared board could not save this report.');
}

async function feedbackArchive(){
  const result=[];
  let before='';
  do{
    const response=await fetch('/api/feedback?all=1'+(before?'&before='+before:''));
    if(!response.ok)throw new Error();
    const page=await response.json();
    if(!Array.isArray(page.entries))throw new Error();
    result.push(...page.entries);
    if(page.complete===true||(page.complete===undefined&&page.entries.length<50))return result;
    if(!page.entries.length||!/^\d+$/.test(page.nextBefore)||before&&BigInt(page.nextBefore)>=BigInt(before))throw new Error();
    before=String(page.nextBefore);
  }while(before);
}

function setupFeedbackImport(panel,refresh){
  const preview=panel.querySelector('[data-import-preview]');
  const publish=panel.querySelector('[data-publish]');
  const status=panel.querySelector('[role="status"]');
  const file=panel.querySelector('[type="file"]');
  const local=panel.querySelector('[data-read-local]');
  let staged=[],position=0,version=0;
  const stage=async read=>{
    const attempt=++version;
    staged=[];position=0;publish.disabled=true;preview.replaceChildren();status.textContent='';
    try{
      const entries=await read();
      if(!Array.isArray(entries)||entries.length>10000)throw new Error('Choose a browser feedback archive of at most 10,000 entries.');
      const occurrences=new Map();
      const pending=[];
      for(const record of entries){
        if(!record||record.id!==undefined||!['improvement','bug'].includes(record.kind)||
          typeof record.summary!=='string'||!record.summary.trim()||record.summary.length>120||
          typeof record.details!=='string'||!record.details.trim()||record.details.length>2000)
          throw new Error('Choose a JSON export of browser-local feedback.');
        const entry={kind:record.kind,summary:record.summary.trim(),details:record.details.trim()};
        if(record.createdAt){
          if(!Number.isFinite(Date.parse(record.createdAt)))throw new Error('Invalid report date.');
          entry.originalDate=new Date(record.createdAt).toISOString();
        }
        const content=JSON.stringify(entry);
        const index=occurrences.get(content)||0;occurrences.set(content,index+1);
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content+'#'+index));
        pending.push({entry,key:feedbackUuid(new Uint8Array(digest))});
      }
      if(attempt!==version)return;
      staged=pending;
      preview.innerHTML=staged.slice(0,20).map(({entry})=>`<li><strong>${esc(entry.kind)} · ${esc(entry.summary)}</strong><p>${esc(entry.details)}</p></li>`).join('');
      status.textContent=`${staged.length} reports ready to add to this computer’s feedback board.`+(staged.length>20?' Showing the first 20.':'');
      publish.disabled=!staged.length;
    }catch(error){if(attempt===version)status.textContent=error.message;}
  };
  local.onclick=()=>stage(readLocalFeedback);
  file.onchange=()=>{const source=file.files[0];if(source)stage(async()=>{
    if(source.size>5*1024*1024)throw new Error('Choose a file smaller than 5 MB.');
    return JSON.parse(await source.text());
  });};
  publish.onclick=async()=>{
    publish.disabled=file.disabled=local.disabled=true;
    try{
      while(position<staged.length){
        const {entry,key}=staged[position];
        await publishReport(entry,key);
        position++;
      }
      status.textContent=`Shared ${position} reports.`;
    }catch(error){status.textContent=`${position} of ${staged.length} shared. ${error.message} Retry to continue.`;}
    finally{
      file.disabled=local.disabled=false;publish.disabled=position===staged.length;
      await refresh();
    }
  };
}

function feedbackPage(){
  main.innerHTML=heading('Improvements and bugs','Suggest a change, report a bug, or read recent feedback from other testers.')+
    `<section class="panel">
        <div class="section-heading"><h2>Feedback</h2><button type="button" id="download-feedback" disabled>Download all feedback (JSON)</button></div>
        <div class="panel-content">
          <form id="feedback-form">
            <p id="feedback-visibility">Checking feedback availability…</p>
            <div class="form-grid">
              <label>Type<select name="kind"><option value="improvement">Improvement</option><option value="bug">Bug</option></select></label>
              <label>Summary<input name="summary" required maxlength="120"></label>
              <div class="feedback-details">
                <label>Details<textarea name="details" rows="4" required maxlength="2000" aria-describedby="feedback-details-note"></textarea></label>
                <small id="feedback-details-note">Describe the change and which scheduling task it would help.</small>
              </div>
            </div>
            <div class="dialog-actions"><button type="submit" class="primary" aria-describedby="feedback-visibility" disabled>Submit feedback</button></div>
            <p id="feedback-status" role="status"></p>
          </form>
          <details id="feedback-import" hidden><summary>Import browser feedback</summary>
            <p>Review reports from this browser or choose a feedback JSON export. Adding them to the board lets other planners on this installation read and download them.</p>
            <button type="button" data-read-local>Preview this browser’s reports</button>
            <label>Browser feedback JSON<input type="file" accept=".json,application/json"></label>
            <ul class="feedback-entries" data-import-preview></ul><p role="status"></p>
            <button type="button" data-publish disabled>Publish reviewed reports</button>
          </details>
          <p>Room conflicts and capacity warnings appear in <a class="text-link" href="#issues">Schedule checks</a>.</p>
        </div>
    </section>
    <div class="dashboard-columns" id="feedback-board">
      <section class="panel"><div class="section-heading"><h2>Recent improvements</h2></div><div class="panel-content" id="feedback-improvements">Loading…</div></section>
      <section class="panel"><div class="section-heading"><h2>Recent bug reports</h2></div><div class="panel-content" id="feedback-bugs">Loading…</div></section>
    </div>`;
  const form=main.querySelector('#feedback-form');
  const status=main.querySelector('#feedback-status');
  const submit=form.querySelector('button[type="submit"]');
  const download=main.querySelector('#download-feedback');
  const visibility=main.querySelector('#feedback-visibility');
  const improvements=main.querySelector('#feedback-improvements');
  const bugs=main.querySelector('#feedback-bugs');
  const kind=form.elements.kind;
  const detailsNote=main.querySelector('#feedback-details-note');
  kind.addEventListener('change',()=>{
    detailsNote.textContent=kind.value==='bug'
      ?'Include the page, steps, and what you expected to happen.'
      :'Describe the change and which scheduling task it would help.';
  });
  const entriesMarkup=(records,empty)=>records.length
    ? `<ul class="feedback-entries">${records.map(record=>`<li><h3>${esc(record.summary)}</h3><p>${esc(record.details)}</p></li>`).join('')}</ul>`
    : `<p class="empty">${empty}</p>`;
  const showBoard=entries=>{
    improvements.innerHTML=entriesMarkup(entries.filter(record=>record.kind==='improvement'),'No improvements submitted yet.');
    bugs.innerHTML=entriesMarkup(entries.filter(record=>record.kind==='bug'),'No bugs reported yet.');
  };
  const localFeedback=location.protocol==='file:'||location.hostname.endsWith('.github.io')||
    new URLSearchParams(location.search).get('storage')==='local';
  const importPanel=main.querySelector('#feedback-import');
  const draftKey=feedbackStorageKey+'-draft';
  let submissionKey=feedbackKey();
  if(!localFeedback){
    try{
      const draft=JSON.parse(sessionStorage.getItem(draftKey));
      if(draft){kind.value=draft.kind;form.elements.summary.value=draft.summary;form.elements.details.value=draft.details;
        submissionKey=draft.key;kind.dispatchEvent(new Event('change'));}
    }catch{}
    form.oninput=()=>{
      submissionKey=feedbackKey();
      try{sessionStorage.setItem(draftKey,JSON.stringify({key:submissionKey,kind:kind.value,
        summary:form.elements.summary.value,details:form.elements.details.value}));}catch{}
    };
  }
  let loadVersion=0;
  const refreshBoard=async()=>{
    const version=++loadVersion;
    try{
      if(!localFeedback){
        const response=await fetch('/api/feedback');
        if(version!==loadVersion)return;
        if(!response.ok)throw new Error();
        const {entries}=await response.json();
        if(version!==loadVersion)return;
        showBoard(entries);
        importPanel.hidden=false;
      }
      if(localFeedback)showBoard(readLocalFeedback());
      visibility.textContent=localFeedback
        ?'Reports are saved in this browser. Download them to share with others.'
        :'Planners using this local installation can read and download your report’s type, summary, details, and date.';
      submit.textContent=localFeedback?'Save in this browser':'Submit feedback';
      download.disabled=false;
    }catch{
      if(version!==loadVersion)return;
      visibility.textContent=improvements.textContent=bugs.textContent='Feedback could not be loaded. Retry when the shared service is available.';
    }finally{
      if(version===loadVersion)submit.disabled=false;
    }
  };
  download.onclick=async()=>{
    download.disabled=true;
    status.textContent='Preparing download…';
    try{
      let entries;
      if(localFeedback){
        entries=readLocalFeedback();
      }else{
        entries=await feedbackArchive();
      }
      downloadJson('defterdar-feedback.json',entries);
      status.textContent=`Downloaded ${entries.length} feedback entries.`;
    }catch{
      status.textContent='The complete feedback list could not be downloaded.';
    }finally{
      download.disabled=false;
    }
  };
  setupFeedbackImport(importPanel,refreshBoard);
  refreshBoard();
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const summary=form.elements.summary.value.trim();
    const details=form.elements.details.value.trim();
    if(!summary||!details){
      status.textContent='Enter a summary and details before saving.';
      form.elements[summary?'details':'summary'].focus();
      return;
    }
    submit.disabled=kind.disabled=form.elements.summary.disabled=form.elements.details.disabled=true;
    status.textContent='Submitting feedback…';
    try{
      const entry={kind:kind.value,summary,details};
      if(localFeedback){
        const entries=[{...entry,createdAt:new Date().toISOString()},...readLocalFeedback()];
        localStorage.setItem(feedbackStorageKey,JSON.stringify(entries));
        showBoard(entries);
      }else{
        await publishReport(entry,submissionKey);
        submissionKey=feedbackKey();
        try{sessionStorage.removeItem(draftKey);}catch{}
        await refreshBoard();
      }
      form.reset();
      kind.dispatchEvent(new Event('change'));
      status.textContent=localFeedback?'Feedback saved in this browser.':'Feedback submitted.';
    }catch(error){
      status.textContent=(error.message||'Feedback could not be submitted.')+' Your text is still in the form.';
    }finally{
      submit.disabled=kind.disabled=form.elements.summary.disabled=form.elements.details.disabled=false;
    }
  });
}
