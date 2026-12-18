import { STORAGE_KEY } from './app.ts';
import { expose } from './expose.ts';

/** A report: an improvement or a bug, with when it was made where the board keeps that. */
export interface FeedbackEntry {
  kind: 'improvement' | 'bug';
  summary: string;
  details: string;
  createdAt?: string;
  originalDate?: string;
}
/** What is typed in the form, kept for this tab with the key it is submitted under. */
export interface FeedbackDraft extends FeedbackEntry {
  key: string;
}
/** A report from a browser's archive, checked and keyed for the shared board. */
export interface StagedReport {
  entry: FeedbackEntry;
  key: string;
}

const feedbackStorageKey=STORAGE_KEY+'-feedback';

function readLocalFeedback(): FeedbackEntry[]{
  const entries: unknown=JSON.parse(localStorage.getItem(feedbackStorageKey)??'[]');
  if(!Array.isArray(entries)||!entries.every((entry: FeedbackEntry)=>entry&&
    ['improvement','bug'].includes(entry.kind)&&typeof entry.summary==='string'&&typeof entry.details==='string')){
    throw new Error('Invalid saved feedback');
  }
  return entries;
}

function feedbackKey(): string{
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  return feedbackUuid(bytes);
}
function feedbackUuid(bytes: Uint8Array): string{
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function publishReport(entry: FeedbackEntry, key: string): Promise<void>{
  const response=await fetch('/api/feedback',{
    method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(entry)
  });
  if(response.status===429)throw new Error('Too many submissions. Try again in ten minutes.');
  if(!response.ok)throw new Error('The shared board could not save this report.');
}

async function feedbackArchive(): Promise<FeedbackEntry[]>{
  const result: FeedbackEntry[]=[];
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
  return result;
}

// Reports are kept in this browser when the page is opened from a file, from GitHub Pages, or with
// ?storage=local; otherwise they go to this installation's shared board (/api/feedback).
function feedbackIsLocal(){
  return location.protocol==='file:'||location.hostname.endsWith('.github.io')||
    new URLSearchParams(location.search).get('storage')==='local';
}
const feedbackDraftKey=feedbackStorageKey+'-draft';
function readFeedbackDraft(): FeedbackDraft | null{
  try{return JSON.parse(sessionStorage.getItem(feedbackDraftKey) as string);}catch{return null;}
}
function saveFeedbackDraft(draft: FeedbackDraft){try{sessionStorage.setItem(feedbackDraftKey,JSON.stringify(draft));}catch{}}
function clearFeedbackDraft(){try{sessionStorage.removeItem(feedbackDraftKey);}catch{}}
// Saves a report in this browser; returns every report kept here, newest first.
function saveLocalFeedback(entry: FeedbackEntry): FeedbackEntry[]{
  const entries=[{...entry,createdAt:new Date().toISOString()},...readLocalFeedback()];
  localStorage.setItem(feedbackStorageKey,JSON.stringify(entries));
  return entries;
}

// Checks a browser feedback archive before it is added to the shared board. Each report gets a key
// from its content (and its position among equal reports), so publishing twice adds it once.
async function stageFeedbackArchive(entries: unknown): Promise<StagedReport[]>{
  if(!Array.isArray(entries)||entries.length>10000)throw new Error('Choose a browser feedback archive of at most 10,000 entries.');
  const occurrences=new Map<string, number>();
  const pending: StagedReport[]=[];
  for(const record of entries as Record<string, any>[]){
    if(!record||record.id!==undefined||!['improvement','bug'].includes(record.kind)||
      typeof record.summary!=='string'||!record.summary.trim()||record.summary.length>120||
      typeof record.details!=='string'||!record.details.trim()||record.details.length>2000)
      throw new Error('Choose a JSON export of browser-local feedback.');
    const entry: FeedbackEntry={kind:record.kind,summary:record.summary.trim(),details:record.details.trim()};
    if(record.createdAt){
      if(!Number.isFinite(Date.parse(record.createdAt)))throw new Error('Invalid report date.');
      entry.originalDate=new Date(record.createdAt).toISOString();
    }
    const content=JSON.stringify(entry);
    const index=occurrences.get(content)||0;occurrences.set(content,index+1);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content+'#'+index));
    pending.push({entry,key:feedbackUuid(new Uint8Array(digest))});
  }
  return pending;
}
async function readFeedbackFile(file: File): Promise<unknown>{
  if(file.size>5*1024*1024)throw new Error('Choose a file smaller than 5 MB.');
  return JSON.parse(await file.text());
}



export { feedbackStorageKey, readLocalFeedback, feedbackKey, feedbackUuid, publishReport, feedbackArchive, feedbackIsLocal, feedbackDraftKey, readFeedbackDraft, saveFeedbackDraft, clearFeedbackDraft, saveLocalFeedback, stageFeedbackArchive, readFeedbackFile };
// For the scripts and checks that still read these as globals.
expose({ feedbackStorageKey, readLocalFeedback, feedbackKey, feedbackUuid, publishReport, feedbackArchive, feedbackIsLocal, feedbackDraftKey, readFeedbackDraft, saveFeedbackDraft, clearFeedbackDraft, saveLocalFeedback, stageFeedbackArchive, readFeedbackFile });
