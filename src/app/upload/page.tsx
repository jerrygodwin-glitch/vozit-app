// @ts-nocheck
'use client'
import{useState,useEffect,useRef}from'react'
import*as UpChunk from'@mux/upchunk'
import{createBrowserClient}from'@/lib/supabase'
import{NavBar}from'@/components/ui/NavBar'
import{CameraRecorder}from'@/components/camera/CameraRecorder'
import{VoiceOverRecorder}from'@/components/camera/VoiceOverRecorder'
import{BRAND}from'@/lib/logo'
import{saveDraftVideo,getDraftVideo,clearDraftVideo,saveDraftFields,getDraftFields,clearDraftFields}from'@/lib/draft-storage'
import{useAuth}from'@/hooks/useAuth'

type Step='record'|'voiceover'|'mode'|'quick'|'detailed'|'review'|'submitting'|'done'
type FiveWs={who:string;what:string;where_text:string;when_happened:string;why:string}
type AISuggestion={suggested:FiveWs;confidence:Record<string,number>;sources:Record<string,string>;summary:string;tags:string[]}

// Restored UpChunk (Mux's own chunked/resumable client) — the plain-PUT
// revert was a deliberate diagnostic step to rule UpChunk out as the cause
// of "server responded with 0," which it conclusively did: the real cause
// was the site's own Content-Security-Policy only allowing connections to
// api.mux.com, not the regional direct-uploads-*.mux.com host the actual
// video bytes go to (fixed in src/lib/security.ts) — a browser-level block
// that happened before CORS or the network were ever involved, which is
// why neither the upload library nor the connection type mattered at all.
// On a dropped connection mid-upload, UpChunk retries just the failed
// chunk instead of restarting the whole file from byte zero.
function uploadWithProgress(url:string,blob:Blob,onProgress:(pct:number)=>void):Promise<void>{
  return new Promise((resolve,reject)=>{
    // UpChunk requires an actual File, not just a Blob — a live recording's
    // MediaRecorder output is a plain Blob, which UpChunk rejects outright.
    const file=blob instanceof File?blob:new File([blob],`recording.${(blob.type.split('/')[1]||'webm').split(';')[0]}`,{type:blob.type||'video/webm'})
    const upload=UpChunk.createUpload({endpoint:url,file,chunkSize:5120})
    upload.on('progress',(e:any)=>onProgress(Math.round(e.detail)))
    upload.on('success',()=>resolve())
    upload.on('error',(e:any)=>reject(new Error(e.detail?.message||'Upload failed. Check your connection and try again.')))
  })
}

export default function UploadPage(){
const sb=createBrowserClient()
const{user:authedUser}=useAuth()
const[showContributorModal,setShowContributorModal]=useState(false)
const[acceptingAgreement,setAcceptingAgreement]=useState(false)
const[step,setStep]=useState<Step>('record')
const[title,setTitle]=useState('')
const[notes,setNotes]=useState('')
const[fiveW,setFiveW]=useState<FiveWs>({who:'',what:'',where_text:'',when_happened:'',why:''})
const[category,setCategory]=useState('other')
const[assignmentId,setAssignmentId]=useState('')
const[transcript,setTranscript]=useState('')
const[activeAssignments,setActiveAssignments]=useState<any[]>([])
const[gps,setGps]=useState<{lat:number;lng:number}|null>(null)
const[altitude,setAltitude]=useState<number|null>(null)
const[bearing,setBearing]=useState<number|null>(null)
const[tilt,setTilt]=useState<number|null>(null)
const[roll,setRoll]=useState<number|null>(null)
const[aiSuggestion,setAiSuggestion]=useState<AISuggestion|null>(null)
const[analyzing,setAnalyzing]=useState(false)
const[accepted,setAccepted]=useState<Record<string,boolean>>({who:false,what:false,where_text:false,when_happened:false,why:false})
const[reportId,setReportId]=useState('')
const[videoBlob,setVideoBlob]=useState<Blob|null>(null)
const[videoDuration,setVideoDuration]=useState(0)
const[videoSource,setVideoSource]=useState<'live'|'upload'>('live')
const[hasAudio,setHasAudio]=useState(true)
const[audioBlob,setAudioBlob]=useState<Blob|null>(null)
const[updateToReportId,setUpdateToReportId]=useState('')
const[updateToTitle,setUpdateToTitle]=useState('')
const[uploadProgress,setUploadProgress]=useState(0)
const[submitError,setSubmitError]=useState('')
const[resumeDraft,setResumeDraft]=useState<{blob:Blob,meta:any,fields:any,savedAt:number}|null>(null)
const[isOnline,setIsOnline]=useState(true)
const submittingRef=useRef(false)

// Get GPS on mount
useEffect(()=>{
  if(navigator.geolocation){
    navigator.geolocation.getCurrentPosition(p=>{
      setGps({lat:p.coords.latitude,lng:p.coords.longitude})
      // GPS altitude is often less precise than lat/lng and isn't always
      // reported at all — capture it when present, don't require it.
      if(p.coords.altitude!=null)setAltitude(Math.round(p.coords.altitude))
    },()=>{},{enableHighAccuracy:true})
  }
},[])

// Compass bearing — iOS requires an explicit permission prompt (must be
// triggered from a user gesture), Android generally doesn't. Best-effort:
// if it's unavailable or denied, we just don't capture it.
useEffect(()=>{
  function onOrientation(e:any){
    const heading=e.webkitCompassHeading??(e.alpha!=null?360-e.alpha:null)
    if(heading!=null)setBearing(Math.round(heading))
    // beta = front-back tilt (-180..180), gamma = left-right roll (-90..90) —
    // the rest of the "compass & gyroscope vector" picture alongside bearing.
    if(e.beta!=null)setTilt(Math.round(e.beta))
    if(e.gamma!=null)setRoll(Math.round(e.gamma))
  }
  const DOE:any=(window as any).DeviceOrientationEvent
  if(DOE&&typeof DOE.requestPermission==='function'){
    DOE.requestPermission().then((state:string)=>{
      if(state==='granted')window.addEventListener('deviceorientation',onOrientation)
    }).catch(()=>{})
  }else if(DOE){
    window.addEventListener('deviceorientation',onOrientation)
  }
  return()=>window.removeEventListener('deviceorientation',onOrientation)
},[])

// If we arrived via "Post an update" from an existing report, remember which one
useEffect(()=>{
  const params=new URLSearchParams(window.location.search)
  const id=params.get('update_to')
  if(id){setUpdateToReportId(id);setUpdateToTitle(params.get('update_to_title')||'')}
},[])

// Active assignments a reporter could optionally tag this report to —
// tagging never gates publishing, it's just extra metadata used later by
// the assignment's creator to decide whether this draws a fee from their pool.
useEffect(()=>{
  fetch('/api/assignments').then(r=>r.json()).then(d=>setActiveAssignments(d.assignments||[])).catch(()=>{})
},[])

// A crash, refresh, or accidental tab close mid-recording previously lost
// the video and all tagging progress with no way back. Check for a
// recoverable draft (video in IndexedDB, text fields in localStorage) and
// offer to resume it instead of silently discarding it.
useEffect(()=>{
  getDraftVideo().then(draft=>{
    if(draft)setResumeDraft({blob:draft.blob,meta:draft.meta,fields:getDraftFields()||{},savedAt:draft.savedAt})
  })
},[])

// Offline detection — mid-flow network loss should say so, not just hang.
useEffect(()=>{
  setIsOnline(navigator.onLine)
  const on=()=>setIsOnline(true),off=()=>setIsOnline(false)
  window.addEventListener('online',on);window.addEventListener('offline',off)
  return()=>{window.removeEventListener('online',on);window.removeEventListener('offline',off)}
},[])

// Persist title/notes/5Ws as the reporter fills them in
useEffect(()=>{
  if(step==='quick'||step==='detailed'||step==='review')saveDraftFields({title,notes,fiveW})
},[title,notes,fiveW,step])

function resume(){
  if(!resumeDraft)return
  setFiveW(prev=>({...prev,...(resumeDraft.fields.fiveW||{})}))
  setTitle(resumeDraft.fields.title||'')
  setNotes(resumeDraft.fields.notes||'')
  handleVideoReady(resumeDraft.blob,resumeDraft.meta,false)
  setResumeDraft(null)
}
function discardDraft(){
  clearDraftVideo();clearDraftFields();setResumeDraft(null)
}

// Video captured or chosen — decide whether to offer a voice-over pass
function handleVideoReady(blob:Blob,metadata:{duration:number;gps?:{lat:number;lng:number};hasAudio:boolean;source:'live'|'upload'},persist=true){
  setVideoBlob(blob)
  setVideoDuration(metadata.duration)
  setVideoSource(metadata.source)
  setHasAudio(metadata.hasAudio)
  if(metadata.gps)setGps(metadata.gps)
  if(persist)saveDraftVideo(blob,metadata)
  // Live recordings are already narrated via the on-screen 5W prompts.
  // Uploaded silent footage gets the option to add a voice-over pass.
  setStep(metadata.source==='upload'?'voiceover':'mode')
}

// Request AI analysis
async function requestAIAnalysis(){
  setAnalyzing(true)
  try{
    // Transcribe the reporter's own spoken narration from the local video —
    // this is what actually makes "AI analyzes your video audio" true,
    // rather than only ever reading the typed title/notes.
    let transcriptText=transcript
    if(!transcriptText&&videoBlob&&hasAudio){
      try{
        const fd=new FormData()
        fd.append('video',videoBlob,'clip.webm')
        const tr=await fetch('/api/ai-transcribe',{method:'POST',body:fd})
        const td=await tr.json()
        if(td.transcript){transcriptText=td.transcript;setTranscript(td.transcript)}
      }catch{}
    }
    const r=await fetch('/api/ai-analyze',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        report_id:reportId||undefined,
        title, notes,
        ...fiveW,
        gps, captured_at:new Date().toISOString(),
        // The server has no idea what timezone the reporter is actually
        // in — without this, "when did this happen" context built
        // server-side silently used the server's own clock (effectively
        // UTC on Vercel) while looking like a normal local time, which is
        // exactly what showed up as a timestamp hours off for the reporter.
        timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
        transcript:transcriptText,
      }),
    })
    const d=await r.json()
    if(d.ok&&d.analysis){
      setAiSuggestion(d.analysis)
      // Auto-accept high-confidence suggestions for empty fields
      const acc:Record<string,boolean>={}
      const s=d.analysis.suggested as FiveWs
      const c=d.analysis.confidence as Record<string,number>
      for(const k of Object.keys(s) as (keyof FiveWs)[]){
        acc[k]=!fiveW[k]&&(s[k] as string).length>0&&(c[k]||0)>0.5
        if(acc[k])setFiveW(prev=>({...prev,[k]:s[k]}))
      }
      setAccepted(acc)
    }
  }catch{}
  setAnalyzing(false)
  setStep('review')
}

async function submitReport(){
  if(submittingRef.current)return // guard against a double-tap firing this twice
  submittingRef.current=true
  setStep('submitting')
  setUploadProgress(0)
  setSubmitError('')
  try{
    const{data:{user}}=await sb.auth.getUser()
    if(!user){submittingRef.current=false;return}

    // Hash the raw video bytes so the server can catch an exact re-upload of
    // the same file (recycled footage passed off as a new event). This only
    // catches byte-identical duplicates, not a re-encoded/trimmed copy —
    // real perceptual/frame-fingerprint matching is a bigger future step.
    let content_hash:string|undefined
    if(videoBlob){
      try{
        const buf=await videoBlob.arrayBuffer()
        const digest=await crypto.subtle.digest('SHA-256',buf)
        content_hash=Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('')
      }catch{}
    }

    // Upload the captured video to Mux before creating the report, so the
    // report can be linked to it from the moment it's created.
    let mux_upload_id:string|undefined
    if(videoBlob){
      const upRes=await fetch('/api/reports/upload-url',{method:'POST'})
      const upData=await upRes.json()
      // Surface the real server-side reason (e.g. "Mux credentials not
      // configured") instead of a generic message that hides it — this is
      // exactly what masked the actual cause the first time this broke.
      if(!upData.uploadUrl)throw new Error(upData.error||'Could not start the video upload. Please try again.')
      await uploadWithProgress(upData.uploadUrl,videoBlob,setUploadProgress)
      mux_upload_id=upData.uploadId
    }

    const r=await fetch('/api/reports',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        title,
        ...fiveW,
        category,
        assignment_id:assignmentId||undefined,
        location_lat:gps?.lat,location_lng:gps?.lng,
        bearing_degrees:bearing??undefined,altitude_meters:altitude??undefined,
        tilt_degrees:tilt??undefined,roll_degrees:roll??undefined,
        content_hash,transcript:transcript||undefined,
        ai_enhanced:!!aiSuggestion,
        ai_tags:aiSuggestion?.tags||[],
        update_to_report_id:updateToReportId||undefined,
        mux_upload_id,
        // Device-sourced, same as the GPS/bearing/altitude/tilt fields above —
        // the watermark worker burns this report's date into the video banner,
        // and without the reporter's own timezone it was forced to use the
        // server's UTC clock, which reads as the wrong calendar day for any
        // capture within a few hours of midnight UTC (confirmed directly: a
        // real 11:34 PM Eastern capture showed up one day ahead on the burned-
        // in stamp). Already computed above for the ai-analyze call; this is
        // the one place it actually gets persisted.
        timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    })
    const d=await r.json()
    if(!r.ok)throw new Error(d.error||'Could not publish your report. Please try again.')
    if(d.report?.id){
      setReportId(d.report.id)
      if(audioBlob){
        const fd=new FormData()
        fd.append('voice_over',audioBlob,'voiceover.webm')
        fd.append('report_id',d.report.id)
        fetch('/api/reports/voice-over',{method:'POST',body:fd}).catch(()=>{})
      }
    }
    clearDraftVideo();clearDraftFields()
    submittingRef.current=false
    setStep('done')
  }catch(e:any){
    // The video blob, title, and 5Ws are all still in state (and still
    // saved as a draft) — the reporter can just hit Publish again instead
    // of losing everything and starting over from a failed upload.
    submittingRef.current=false
    setSubmitError(e.message||'Something went wrong. Please try again.')
    setStep('review')
  }
}

// Gates the first-ever report a reporter submits — every submission after
// their first skips straight to submitReport() once
// contributor_agreement_accepted_at is set. Checked from the authed
// profile (useAuth already selects the full users row), not re-fetched
// separately.
function handlePublishClick(){
  if(!authedUser?.contributor_agreement_accepted_at){setShowContributorModal(true);return}
  submitReport()
}

async function acceptContributorAgreement(){
  setAcceptingAgreement(true)
  try{
    const{data:{user}}=await sb.auth.getUser()
    if(user)await sb.from('users').update({contributor_agreement_accepted_at:new Date().toISOString()}).eq('id',user.id)
  }catch{}
  setAcceptingAgreement(false)
  setShowContributorModal(false)
  submitReport()
}

function toggleAccept(field:keyof FiveWs){
  if(!aiSuggestion)return
  const newVal=!accepted[field]
  setAccepted(a=>({...a,[field]:newVal}))
  if(newVal){
    setFiveW(prev=>({...prev,[field]:aiSuggestion.suggested[field]}))
  }else{
    // Revert to reporter's original (empty if they didn't fill it)
    setFiveW(prev=>({...prev,[field]:''}))
  }
}

const wConfig=[
  {key:'who' as const,label:'WHO',color:'#B53D0F',placeholder:'Who is involved?',icon:'👤'},
  {key:'what' as const,label:'WHAT',color:'#1565C0',placeholder:'What is happening?',icon:'📋'},
  {key:'where_text' as const,label:'WHERE',color:'#085041',placeholder:'Where is this?',icon:'📍'},
  {key:'when_happened' as const,label:'WHEN',color:'#854F0B',placeholder:'When did it happen?',icon:'🕐'},
  {key:'why' as const,label:'WHY',color:'#993556',placeholder:'Why is it happening?',icon:'❓'},
]

const confidenceLabel=(c:number)=>c>=0.8?'High':c>=0.5?'Medium':'Low'
const confidenceColor=(c:number)=>c>=0.8?'#22C55E':c>=0.5?'#EAB308':'#888'
const sourceLabel=(s:string)=>({reporter:'You said this',transcript:'From audio',gps:'From GPS',device_timestamp:'From device',ai_analysis:'AI analyzed',ai_inference:'AI suggested',title:'From title',none:'Not available'}[s]||s)

// ── RECORD STEP ──────────────────────────────────────────────
if(step==='record')return(<div style={{minHeight:'100vh',display:'flex',flexDirection:'column'}}>
{!isOnline&&<div style={{background:'#DC2626',color:'#fff',textAlign:'center',padding:'8px 12px',fontSize:12,fontWeight:600}}>⚠️ You're offline — recording still works, but you'll need a connection to publish</div>}
{resumeDraft&&<div style={{background:'#FEF3E6',border:'1px solid #FED7AA',padding:12,margin:12,borderRadius:10}}>
<div style={{fontSize:13,fontWeight:600,color:'#92400E',marginBottom:4}}>Unfinished report found</div>
<div style={{fontSize:12,color:'#92400E',marginBottom:8}}>From {new Date(resumeDraft.savedAt).toLocaleString()} — pick up where you left off?</div>
<div style={{display:'flex',gap:8}}>
<button onClick={resume} style={{flex:1,padding:8,borderRadius:8,border:'none',background:BRAND.orange,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Resume</button>
<button onClick={discardDraft} style={{padding:'8px 14px',borderRadius:8,border:'1px solid #FED7AA',background:'transparent',color:'#92400E',fontSize:12,cursor:'pointer',fontFamily:'inherit'}}>Discard</button>
</div>
</div>}
<a href="/submit-telegram" style={{display:'flex',alignItems:'center',gap:10,background:'#f0e8d8',padding:'10px 12px',margin:'0 12px 12px',borderRadius:10,textDecoration:'none',color:'#1a1a1a'}}>
<svg width="18" height="18" viewBox="0 0 24 24" fill="#26A5E4" style={{flexShrink:0}}><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>
<span style={{fontSize:12,fontWeight:600}}>In a conflict zone? Submit via Telegram @VozItReporterBot</span>
</a>
<a href="/submit-whatsapp" style={{display:'flex',alignItems:'center',gap:10,background:'#f0e8d8',padding:'10px 12px',margin:'0 12px 12px',borderRadius:10,textDecoration:'none',color:'#1a1a1a'}}>
<svg width="18" height="18" viewBox="0 0 24 24" style={{flexShrink:0}}>
<path fill="#25D366" d="M12.004 2C6.486 2 2 6.486 2 12.004c0 1.868.503 3.698 1.458 5.303L2 22l4.822-1.426A9.95 9.95 0 0 0 12.004 22C17.522 22 22 17.52 22 12.004 22 6.486 17.522 2 12.004 2zm0 18.17c-1.59 0-3.14-.428-4.49-1.238l-.322-.19-2.868.848.86-2.805-.2-.332A8.14 8.14 0 0 1 3.83 12.004c0-4.516 3.657-8.173 8.174-8.173 4.516 0 8.173 3.657 8.173 8.173 0 4.516-3.657 8.166-8.173 8.166z"/>
<path fill="#25D366" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.372-.01-.571-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
</svg>
<span style={{fontSize:12,fontWeight:600}}>Prefer WhatsApp? Message +1 814-929-4760</span>
</a>
<CameraRecorder onVideoReady={handleVideoReady} maxDuration={88} minDuration={61}/>
<NavBar/>
</div>)


// ── VOICE-OVER STEP (for uploaded videos) ────────────────
if(step==='voiceover')return(<div style={{minHeight:'100vh',background:'#111'}}>
<div style={{maxWidth:480,margin:'0 auto',padding:'24px 16px 100px'}}>
<div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16}}>
<span style={{fontSize:20}}>🎙️</span>
<div><div style={{fontSize:18,fontWeight:700,color:'#fff'}}>Add voice narration?</div>
<div style={{fontSize:12,color:'rgba(255,255,255,0.5)'}}>Record a voice track over your video using the 5W format</div></div>
</div>

{videoBlob&&<VoiceOverRecorder
  videoBlob={videoBlob}
  videoDuration={videoDuration}
  onComplete={(blob,meta)=>{
    setVideoBlob(blob)
    setHasAudio(true)
    if(meta.audioBlob)setAudioBlob(meta.audioBlob)
    setStep('mode')
  }}
  onSkip={()=>setStep('mode')}
/>}
</div>
<NavBar/>
</div>)

// ── MODE SELECTION ───────────────────────────────────────────
if(step==='mode')return(<div style={{minHeight:'100vh',background:'#fff'}}>
<div style={{maxWidth:440,margin:'0 auto',padding:'40px 16px 100px'}}>
<h2 style={{fontSize:20,fontWeight:700,color:'#1a1a1a',marginBottom:4}}>How do you want to tag?</h2>
<p style={{fontSize:13,color:'#888',marginBottom:20}}>Choose based on your situation right now.</p>

<div onClick={()=>setStep('quick')} style={{padding:20,borderRadius:14,border:'2px solid #FE3D07',background:'#FEF3E6',cursor:'pointer',marginBottom:12}}>
<div style={{display:'flex',alignItems:'center',gap:10,marginBottom:6}}>
<span style={{fontSize:24}}>⚡</span>
<div><div style={{fontSize:16,fontWeight:700,color:'#1a1a1a'}}>Quick mode</div><div style={{fontSize:12,color:BRAND.orange,fontWeight:500}}>Recommended for breaking situations</div></div>
</div>
<div style={{fontSize:13,color:'#666',lineHeight:1.5}}>Just add a title and optional notes. AI analyzes your video audio, GPS, and footage to fill in the 5Ws. You review and edit before publishing.</div>
</div>

<div onClick={()=>setStep('detailed')} style={{padding:20,borderRadius:14,border:'1px solid #eee',background:'#fff',cursor:'pointer'}}>
<div style={{display:'flex',alignItems:'center',gap:10,marginBottom:6}}>
<span style={{fontSize:24}}>📝</span>
<div><div style={{fontSize:16,fontWeight:700,color:'#1a1a1a'}}>Detailed mode</div><div style={{fontSize:12,color:'#888',fontWeight:500}}>For when you have time to write</div></div>
</div>
<div style={{fontSize:13,color:'#666',lineHeight:1.5}}>Fill in the 5Ws yourself. AI will still offer suggestions for any fields you leave empty.</div>
</div>
</div>
<NavBar/>
</div>)

// ── QUICK MODE ───────────────────────────────────────────────
if(step==='quick')return(<div style={{minHeight:'100vh',background:'#fff'}}>
<div style={{maxWidth:440,margin:'0 auto',padding:'24px 16px 100px'}}>
<div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16}}>
<span style={{fontSize:20}}>⚡</span>
<div><div style={{fontSize:18,fontWeight:700,color:'#1a1a1a'}}>Quick tag</div><div style={{fontSize:11,color:'#888'}}>AI will fill in the rest from your video</div></div>
</div>
{updateToReportId&&<div style={{padding:10,borderRadius:8,background:'#FEF3E6',border:'1px solid #FED7AA',marginBottom:14,fontSize:12,color:'#92400E'}}>🔴 Posting an update to <strong>{updateToTitle||'your report'}</strong></div>}

<div style={{marginBottom:14}}>
<label style={{fontSize:12,fontWeight:600,color:'#1a1a1a',display:'block',marginBottom:4}}>Title *</label>
<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="What are you witnessing? (e.g. 'Shelling in Saltivka district')" style={{width:'100%',padding:'12px 14px',borderRadius:10,border:'1px solid #ddd',fontSize:14,outline:'none',fontFamily:'inherit'}}/>
</div>

<div style={{marginBottom:14}}>
<label style={{fontSize:12,fontWeight:600,color:'#1a1a1a',display:'block',marginBottom:4}}>Quick notes <span style={{fontWeight:400,color:'#aaa'}}>(optional)</span></label>
<textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={3} placeholder="Anything else you want to add — context, what you saw, who was there..." style={{width:'100%',padding:'12px 14px',borderRadius:10,border:'1px solid #ddd',fontSize:13,outline:'none',fontFamily:'inherit',resize:'vertical'}}/>
</div>

{/* Previously only in detailed mode — a Quick-mode submission always
    fell through to the 'other' default with no way to change it, since
    this picker was the only thing that ever set the category. */}
<div style={{marginBottom:14}}>
<label style={{fontSize:12,fontWeight:600,color:'#1a1a1a',display:'block',marginBottom:4}}>Category</label>
<select value={category} onChange={e=>setCategory(e.target.value)} style={{width:'100%',padding:'10px 12px',borderRadius:8,border:'1px solid #ddd',fontSize:13,outline:'none',fontFamily:'inherit',background:'#fff'}}>
<option value="justice">Justice</option>
<option value="politics">Politics</option>
<option value="economy">Economy</option>
<option value="environment">Environment</option>
<option value="crisis">Conflict/Crisis</option>
<option value="entertainment">Entertainment</option>
<option value="sports">Sports</option>
<option value="other">Other</option>
</select>
</div>

{gps&&<div style={{padding:10,borderRadius:8,background:'#ECFDF5',border:'1px solid #d0f0e0',marginBottom:10,display:'flex',alignItems:'center',gap:8}}>
<span>📍</span><span style={{fontSize:12,color:'#065F46'}}>GPS location captured automatically</span>
</div>}

<div style={{padding:10,borderRadius:8,background:'#FEF3E6',border:'1px solid #FED7AA',marginBottom:14}}>
<div style={{fontSize:12,fontWeight:600,color:'#92400E',marginBottom:4}}>🎙️ VozIt tradition</div>
<div style={{fontSize:12,color:'#92400E',lineHeight:1.5}}>End your video by saying <strong>&quot;I was there&quot;</strong> followed by your name and location. Any language works!</div>
<div style={{display:'flex',flexWrap:'wrap',gap:4,marginTop:6}}>
{['I was there','Yo estuve ahí','Eu estava lá','Nilikuwa pale'].map(s=>(
<span key={s} style={{fontSize:10,padding:'2px 8px',borderRadius:10,background:'rgba(254,61,7,0.1)',color:'#B53D0F'}}>{s}</span>
))}
</div>
</div>

<button onClick={requestAIAnalysis} disabled={!title.trim()||analyzing} style={{width:'100%',padding:14,borderRadius:10,border:'none',background:BRAND.orange,color:'#fff',fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit',opacity:(!title.trim()||analyzing)?0.4:1}}>
{analyzing?'🤖 AI is analyzing your video...':'🤖 Let AI fill in the 5Ws'}
</button>

<div style={{textAlign:'center',marginTop:12}}>
<span onClick={()=>setStep('detailed')} style={{fontSize:12,color:BRAND.blue,cursor:'pointer'}}>Switch to detailed mode →</span>
</div>
</div>
<NavBar/>
</div>)

// ── DETAILED MODE ────────────────────────────────────────────
if(step==='detailed')return(<div style={{minHeight:'100vh',background:'#fff'}}>
<div style={{maxWidth:440,margin:'0 auto',padding:'24px 16px 100px'}}>
<div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16}}>
<span style={{fontSize:20}}>📝</span>
<div><div style={{fontSize:18,fontWeight:700,color:'#1a1a1a'}}>Tag your report</div><div style={{fontSize:11,color:'#888'}}>Fill in what you can — AI helps with the rest</div></div>
</div>
{updateToReportId&&<div style={{padding:10,borderRadius:8,background:'#FEF3E6',border:'1px solid #FED7AA',marginBottom:14,fontSize:12,color:'#92400E'}}>🔴 Posting an update to <strong>{updateToTitle||'your report'}</strong></div>}

<div style={{marginBottom:14}}>
<label style={{fontSize:12,fontWeight:600,color:'#1a1a1a',display:'block',marginBottom:4}}>Title *</label>
<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Headline for your report" style={{width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid #ddd',fontSize:14,outline:'none',fontFamily:'inherit'}}/>
</div>

{wConfig.map(w=>(
<div key={w.key} style={{marginBottom:12}}>
<label style={{fontSize:12,fontWeight:700,color:w.color,display:'flex',alignItems:'center',gap:4,marginBottom:4}}><span>{w.icon}</span>{w.label}</label>
<input value={fiveW[w.key]} onChange={e=>setFiveW(p=>({...p,[w.key]:e.target.value}))} placeholder={w.placeholder} style={{width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid #ddd',fontSize:13,outline:'none',fontFamily:'inherit'}}/>
</div>
))}

<button onClick={requestAIAnalysis} disabled={!title.trim()||analyzing} style={{width:'100%',padding:14,borderRadius:10,border:'none',background:BRAND.orange,color:'#fff',fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit',opacity:(!title.trim()||analyzing)?0.4:1,marginBottom:8}}>
{analyzing?'🤖 Analyzing...':'🤖 Enhance with AI & review'}
</button>

<button onClick={()=>{setStep('review');setAiSuggestion(null)}} disabled={!title.trim()} style={{width:'100%',padding:12,borderRadius:10,border:'1px solid #eee',background:'#fff',color:'#666',fontSize:13,cursor:'pointer',fontFamily:'inherit'}}>
Skip AI — submit as-is
</button>
</div>
<NavBar/>
</div>)

// ── AI REVIEW STEP ───────────────────────────────────────────
if(step==='review')return(<div style={{minHeight:'100vh',background:'#f5f5f5'}}>
<div style={{maxWidth:480,margin:'0 auto',padding:'24px 16px 100px'}}>
<h2 style={{fontSize:18,fontWeight:700,color:'#1a1a1a',marginBottom:4}}>Review your report</h2>
<p style={{fontSize:12,color:'#888',marginBottom:16}}>{aiSuggestion?'AI suggestions shown below. Accept, edit, or replace each field.':'Review your 5Ws before submitting.'}</p>

<div style={{background:'#fff',borderRadius:12,padding:16,border:'1px solid #eee',marginBottom:12}}>
<div style={{fontSize:11,color:'#888',marginBottom:4}}>Title</div>
<div style={{fontSize:16,fontWeight:600,color:'#1a1a1a'}}>{title}</div>
</div>

<div style={{background:'#fff',borderRadius:12,padding:16,border:'1px solid #eee',marginBottom:12}}>
<div style={{fontSize:11,color:'#888',marginBottom:6}}>Category</div>
<select value={category} onChange={e=>setCategory(e.target.value)} style={{width:'100%',padding:'10px 12px',borderRadius:8,border:'1px solid #ddd',fontSize:13,outline:'none',fontFamily:'inherit',background:'#fff'}}>
<option value="justice">Justice</option>
<option value="politics">Politics</option>
<option value="economy">Economy</option>
<option value="environment">Environment</option>
<option value="crisis">Conflict/Crisis</option>
<option value="entertainment">Entertainment</option>
<option value="sports">Sports</option>
<option value="other">Other</option>
</select>
</div>

{activeAssignments.length>0&&(
<div style={{background:'#fff',borderRadius:12,padding:16,border:'1px solid #eee',marginBottom:12}}>
<div style={{fontSize:11,color:'#888',marginBottom:6}}>Responding to an assignment? <span style={{fontWeight:400,color:'#aaa'}}>(optional)</span></div>
<select value={assignmentId} onChange={e=>setAssignmentId(e.target.value)} style={{width:'100%',padding:'10px 12px',borderRadius:8,border:'1px solid #ddd',fontSize:13,outline:'none',fontFamily:'inherit',background:'#fff'}}>
<option value="">Not for an assignment</option>
{activeAssignments.map(a=>(
  <option key={a.id} value={a.id}>{a.title}{Number(a.assignment_fee_pool_usd)>0?` — $${a.assignment_fee_per_report_usd}/report`:' — coverage request, no funded reward'}</option>
))}
</select>
</div>
)}

{wConfig.map(w=>{
  const hasAI=aiSuggestion&&aiSuggestion.suggested[w.key]
  const conf=aiSuggestion?.confidence[w.key]||0
  const source=aiSuggestion?.sources[w.key]||''
  const isAccepted=accepted[w.key]

  return(
  <div key={w.key} style={{background:'#fff',borderRadius:12,padding:14,border:'1px solid',borderColor:hasAI&&!fiveW[w.key]?'#FEF3E6':'#eee',marginBottom:8}}>
  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:6}}>
    <label style={{fontSize:11,fontWeight:700,color:w.color,display:'flex',alignItems:'center',gap:4}}><span>{w.icon}</span>{w.label}</label>
    {hasAI&&<div style={{display:'flex',alignItems:'center',gap:4}}>
      <span style={{fontSize:9,color:confidenceColor(conf),fontWeight:500}}>{confidenceLabel(conf)}</span>
      <span style={{fontSize:9,color:'#aaa'}}>· {sourceLabel(source)}</span>
    </div>}
  </div>

  <input value={fiveW[w.key]} onChange={e=>setFiveW(p=>({...p,[w.key]:e.target.value}))} placeholder={w.placeholder} style={{width:'100%',padding:'8px 10px',borderRadius:6,border:'1px solid #eee',fontSize:13,outline:'none',fontFamily:'inherit',marginBottom:hasAI&&!isAccepted&&aiSuggestion.suggested[w.key]!==fiveW[w.key]?6:0}}/>

  {hasAI&&!isAccepted&&aiSuggestion.suggested[w.key]&&aiSuggestion.suggested[w.key]!==fiveW[w.key]&&(
  <div onClick={()=>toggleAccept(w.key)} style={{padding:'6px 10px',borderRadius:6,background:'#FEF3E6',border:'1px solid #FED7AA',cursor:'pointer',display:'flex',alignItems:'center',gap:6}}>
    <span style={{fontSize:12}}>🤖</span>
    <span style={{fontSize:11,color:'#92400E',flex:1}}>{aiSuggestion.suggested[w.key]}</span>
    <span style={{fontSize:10,color:BRAND.orange,fontWeight:600}}>Use this</span>
  </div>
  )}
  </div>)
})}

{aiSuggestion?.tags&&aiSuggestion.tags.length>0&&(
<div style={{background:'#fff',borderRadius:12,padding:14,border:'1px solid #eee',marginBottom:12}}>
<div style={{fontSize:11,color:'#888',marginBottom:6}}>🏷️ Suggested tags</div>
<div style={{display:'flex',flexWrap:'wrap',gap:4}}>
{aiSuggestion.tags.map(t=><span key={t} style={{padding:'4px 10px',borderRadius:12,background:'#f0f0f0',fontSize:11,color:'#555'}}>#{t}</span>)}
</div>
</div>
)}

{submitError&&<div style={{background:'#FEF2F2',color:'#DC2626',padding:12,borderRadius:10,fontSize:12,marginBottom:10}}>⚠️ {submitError}</div>}
{!isOnline&&<div style={{background:'#FEF3E6',color:'#92400E',padding:10,borderRadius:10,fontSize:12,marginBottom:10}}>You're offline — reconnect to publish</div>}
<button onClick={handlePublishClick} disabled={!title.trim()||!isOnline} style={{width:'100%',padding:14,borderRadius:10,border:'none',background:'#22C55E',color:'#fff',fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit',marginTop:4,opacity:(!title.trim()||!isOnline)?0.5:1}}>
{submitError?'↻ Retry publish':'✓ Publish report'}
</button>

{showContributorModal&&(
<div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:200,padding:20}}>
<div style={{background:'#fff',borderRadius:16,padding:24,maxWidth:420,width:'100%'}}>
<h2 style={{fontSize:16,fontWeight:700,marginBottom:12}}>Before you submit your first report, please confirm:</h2>
<ul style={{paddingLeft:18,marginBottom:14,fontSize:13,color:'#333',lineHeight:1.8}}>
<li>I personally captured this footage at the time and place indicated</li>
<li>This footage is genuine, unaltered, and not AI-generated</li>
<li>I grant VozIt a license to host, distribute, watermark, and sublicense this content</li>
<li>I understand I will earn revenue at my current tier rate</li>
</ul>
<p style={{fontSize:12,marginBottom:16}}><a href="/policies/contributor-agreement" target="_blank" style={{color:'#0a8fe8'}}>Read the full Contributor Agreement</a></p>
<div style={{display:'flex',gap:10}}>
<button onClick={()=>setShowContributorModal(false)} style={{flex:1,padding:11,borderRadius:8,border:'1px solid #ddd',background:'#fff',color:'#333',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Cancel</button>
<button onClick={acceptContributorAgreement} disabled={acceptingAgreement} style={{flex:2,padding:11,borderRadius:8,border:'none',background:'#22C55E',color:'#fff',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit',opacity:acceptingAgreement?0.6:1}}>
{acceptingAgreement?'...':'I agree — submit my report'}
</button>
</div>
</div>
</div>
)}

<button onClick={()=>setStep(aiSuggestion?'quick':'detailed')} style={{width:'100%',padding:10,borderRadius:10,border:'1px solid #eee',background:'#fff',color:'#888',fontSize:12,cursor:'pointer',fontFamily:'inherit',marginTop:6}}>
← Go back and edit
</button>
</div>
<NavBar/>
</div>)

// ── SUBMITTING ───────────────────────────────────────────────
if(step==='submitting')return(<div style={{minHeight:'100vh',background:'#fff',display:'flex',alignItems:'center',justifyContent:'center'}}>
<div style={{textAlign:'center',width:220}}>
<div style={{fontSize:40,marginBottom:8}}>{videoBlob&&uploadProgress<100?'📤':'🤖'}</div>
<div style={{color:'#888',fontSize:14,marginBottom:10}}>{videoBlob&&uploadProgress<100?`Uploading video... ${uploadProgress}%`:'Publishing your report...'}</div>
{videoBlob&&<div style={{height:6,borderRadius:3,background:'#eee',overflow:'hidden'}}><div style={{height:'100%',width:`${uploadProgress}%`,background:BRAND.orange,transition:'width 0.2s'}}/></div>}
</div>
<NavBar/>
</div>)

// ── DONE ─────────────────────────────────────────────────────
return(<div style={{minHeight:'100vh',background:'#fff',display:'flex',alignItems:'center',justifyContent:'center'}}>
<div style={{textAlign:'center',padding:24}}>
<div style={{fontSize:48,marginBottom:12}}>✅</div>
<h2 style={{fontSize:20,fontWeight:700,color:'#1a1a1a',marginBottom:4}}>Report submitted!</h2>
<p style={{fontSize:13,color:'#888',marginBottom:20}}>Your video is processing. It will be reviewed and published shortly.</p>
{reportId&&<div style={{marginBottom:12}}>
<a href={`/upload?update_to=${reportId}&update_to_title=${encodeURIComponent(title)}`} style={{display:'inline-block',padding:'10px 20px',borderRadius:8,border:'1px solid #FED7AA',background:'#FEF3E6',color:'#B53D0F',fontSize:13,fontWeight:600,textDecoration:'none',fontFamily:'inherit'}}>🔴 Still unfolding? Post an update</a>
</div>}
<div style={{display:'flex',gap:8,justifyContent:'center'}}>
<button onClick={()=>{setStep('record');setTitle('');setNotes('');setFiveW({who:'',what:'',where_text:'',when_happened:'',why:''});setCategory('other');setAssignmentId('');setTranscript('');setAiSuggestion(null);setUpdateToReportId('');setUpdateToTitle('')}} style={{padding:'10px 20px',borderRadius:8,border:'none',background:BRAND.orange,color:'#fff',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Record another</button>
<a href="/feed" style={{padding:'10px 20px',borderRadius:8,border:'1px solid #eee',background:'#fff',color:'#666',fontSize:13,fontWeight:500,textDecoration:'none',fontFamily:'inherit'}}>Go to feed</a>
</div>
</div>
<NavBar/>
</div>)
}
