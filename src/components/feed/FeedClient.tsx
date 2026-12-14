// @ts-nocheck
'use client'
import{useState}from'react'
import Link from'next/link'
const TC:Record<string,{c:string,bg:string,l:string}>={starter:{c:'#22C55E',bg:'#ECFDF5',l:'Starter'},silver:{c:'#94A3B8',bg:'#F0F4F8',l:'Silver'},gold:{c:'#EAB308',bg:'#FFF8E6',l:'Gold'},platinum:{c:'#8B5CF6',bg:'#F5F0FF',l:'Platinum'}}
// Same relative-time format the homepage card uses — this card is being
// brought in line with that one, so the two reporter identity/credibility
// stats should read on the feed exactly how they already do there.
function timeAgo(iso:string){if(!iso)return'';const mins=Math.floor((Date.now()-new Date(iso).getTime())/60000);if(mins<1)return'just now';if(mins<60)return`${mins}m ago`;const hrs=Math.floor(mins/60);if(hrs<24)return`${hrs}h ago`;return`${Math.floor(hrs/24)}d ago`}
// 48200 -> "48.2K", same compact style used on the report detail page.
function formatViewCount(n:number){if(n>=1000000)return(n/1000000).toFixed(1).replace(/\.0$/,'')+'M';if(n>=1000)return(n/1000).toFixed(1).replace(/\.0$/,'')+'K';return String(n)}
const REGIONS=['America','Europe','Middle East','Asia','Africa','Oceania']
// Matching only the literal region name missed almost everything, since
// location text is normally "City, State, Country" (e.g. "Rockville,
// Maryland, United States"), which never spells out the continent itself.
// Not an exhaustive country list — covers the common/major ones per
// region, same "good enough default, not exhaustive" bar as other
// location-based lists this session (e.g. the crisis-resource countries).
const REGION_KEYWORDS:Record<string,string[]>={
  America:['america','united states','usa','u.s.','dc','washington dc','washington, dc','washington, d.c.','district of columbia','canada','mexico','brazil','argentina','colombia','chile','peru','venezuela','ecuador','cuba','jamaica','guatemala','belize','el salvador','honduras','nicaragua','costa rica','panama','haiti','dominican republic','puerto rico','bahamas','trinidad','barbados','saint lucia','grenada','antigua','dominica','bolivia','paraguay','uruguay','guyana','suriname','bermuda','greenland','aruba','curacao'],
  // "georgia" (the country) deliberately left out — indistinguishable by
  // plain text match from the US state, see LandingClient.tsx's note.
  Europe:['europe','ukraine','russia','germany','france','united kingdom','uk','italy','spain','poland','portugal','netherlands','belgium','sweden','norway','greece','romania','finland','denmark','switzerland','austria','ireland','iceland','czech republic','slovakia','hungary','bulgaria','serbia','croatia','bosnia','albania','slovenia','lithuania','latvia','estonia','luxembourg','malta','cyprus','moldova','belarus','montenegro','macedonia','kosovo','monaco','liechtenstein','san marino','vatican','andorra'],
  'Middle East':['middle east','israel','palestine','iran','iraq','syria','saudi arabia','yemen','lebanon','jordan','turkey','qatar','kuwait','uae','united arab emirates','oman','bahrain'],
  Asia:['asia','china','japan','india','korea','vietnam','philippines','indonesia','pakistan','afghanistan','thailand','malaysia','bangladesh','sri lanka','nepal','bhutan','myanmar','cambodia','laos','mongolia','taiwan','hong kong','singapore','brunei','kazakhstan','uzbekistan','turkmenistan','kyrgyzstan','tajikistan','maldives','timor-leste'],
  Africa:['africa','nigeria','egypt','kenya','south africa','ethiopia','sudan','congo','somalia','ghana','morocco','uganda','algeria','tunisia','libya','mali','niger','chad','senegal','ivory coast',"cote d'ivoire",'cameroon','angola','mozambique','zimbabwe','zambia','tanzania','rwanda','burundi','botswana','namibia','gabon','guinea','sierra leone','liberia','benin','togo','burkina faso','malawi','madagascar','eritrea','djibouti','gambia','mauritania','lesotho','eswatini','swaziland','central african republic'],
  Oceania:['oceania','australia','new zealand','fiji','papua new guinea','samoa','tonga','vanuatu','solomon islands','palau','micronesia','marshall islands','kiribati','tuvalu','nauru','cook islands','french polynesia','new caledonia','guam'],
}
// Plain .includes() false-positives whenever a short keyword is itself a
// substring of an unrelated word ("mali" inside "Malibu", "uk" inside
// "Duke's Ferry") — a real risk once these lists got long enough to
// include short, common-letter-sequence country names. Requires a
// non-letter (or start/end of string) on both sides of the match instead.
const escapeRegExp=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
const keywordRegexCache:Record<string,RegExp>={}
function matchesKeyword(text:string,keyword:string):boolean{
  if(!keywordRegexCache[keyword])keywordRegexCache[keyword]=new RegExp(`(?:^|[^a-z])${escapeRegExp(keyword)}(?:$|[^a-z])`)
  return keywordRegexCache[keyword].test(text)
}
export function FeedClient({reports:initialReports,pageSize=30}:{reports:any[],pageSize?:number}){
  const[reports,setReports]=useState(initialReports)
  const[loading,setLoading]=useState(false)
  const[hasMore,setHasMore]=useState(initialReports.length>=pageSize)

  async function loadMore(){
    if(loading)return
    setLoading(true)
    try{
      const res=await fetch(`/api/reports?limit=${pageSize}&offset=${reports.length}`)
      const data=await res.json()
      const more=data.reports||[]
      // New pages aren't run through the series-collapsing pass the initial
      // server-rendered page does, so a multi-part story past the first
      // page may show its individual updates instead of one collapsed card.
      setReports(prev=>[...prev,...more])
      if(more.length<pageSize)setHasMore(false)
    }catch{setHasMore(false)}
    setLoading(false)
  }

  // Anything that still doesn't match any keyword falls into a catch-all
  // instead of silently disappearing from the feed.
  const grouped=REGIONS.reduce((acc,r)=>{const name=(l:string)=>(l||'').toLowerCase();acc[r]=reports.filter(rp=>REGION_KEYWORDS[r].some(k=>matchesKeyword(name(rp.location_name),k)));return acc},{} as Record<string,any[]>)
  const matchedIds=new Set(Object.values(grouped).flat().map((r:any)=>r.id))
  const other=reports.filter(r=>!matchedIds.has(r.id))
  const sections=other.length?[...REGIONS,'Other']:REGIONS
  const allGrouped={...grouped,Other:other}
  return(<div style={{padding:'8px 0 60px',maxWidth:600,margin:'0 auto',width:'100%'}}>
    {sections.map(region=>{const items=allGrouped[region]||[];return(<div key={region}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'0 8px 0 12px',margin:'6px 10px 4px',background:'#FE3D07',borderRadius:6,height:30}}>
        <span style={{fontSize:14,fontWeight:700,color:'#fff'}}>{region}</span>
        <Link href="/upload" style={{backgroundColor:'#fff',color:'#0a8fe8',border:'none',padding:'3px 12px',borderRadius:4,fontSize:10,fontWeight:700,cursor:'pointer',fontFamily:'inherit',lineHeight:'1.5',boxShadow:'0 1px 2px rgba(0,0,0,0.1)',textDecoration:'none',display:'inline-block'}}>Contribute</Link>
      </div>
      {items.length?items.map(r=>{const t=TC[r.user?.tier||'starter']||TC.starter;return(
        <Link key={r.id} href={'/report/'+r.id} style={{display:'flex',borderBottom:'1px solid #f0f0f0',textDecoration:'none'}}>
          <div style={{width:130,minHeight:80,background:'linear-gradient(135deg,#5a6a7a,#3a4a5a)',position:'relative',flexShrink:0}}>
            {r.thumbnail_url&&<img src={r.thumbnail_url} alt='' style={{width:'100%',height:'100%',objectFit:'cover'}}/>}
            <div style={{position:'absolute',top:'50%',left:'50%',transform:'translate(-50%,-50%)',width:32,height:32,borderRadius:16,background:'rgba(0,0,0,0.3)',display:'flex',alignItems:'center',justifyContent:'center'}}><div style={{width:0,height:0,borderLeft:'10px solid #fff',borderTop:'6px solid transparent',borderBottom:'6px solid transparent',marginLeft:2}}/></div>
          </div>
          <div style={{flex:1,padding:'3px 10px 4px',minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:'#1a1a1a',lineHeight:1.3,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{r.update_count>1&&<span style={{color:'#FE3D07',marginRight:4}}>{'\u{1F534}'} {r.update_count} updates {'·'} </span>}{r.title}</div>
            <div style={{fontSize:11,color:'#0a8fe8',lineHeight:1.3,marginTop:2,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{r.location_name}{r.location_name&&' \u00b7 '}{timeAgo(r.created_at)}{r.view_count>0&&` \u00b7 ${formatViewCount(r.view_count)} views`}</div>
            <div style={{display:'flex',alignItems:'center',gap:8,marginTop:3}}>
              <span style={{fontSize:11,color:'#16A34A',fontWeight:600}}>{'\u25b2'} {r.upvotes||0}</span>
              <span style={{fontSize:11,color:'#666'}}>{r.credibility_pct}% credibility</span>
              <span style={{fontSize:9,fontWeight:600,padding:'1px 6px',borderRadius:8,background:t.bg,color:t.c,marginLeft:'auto'}}>{'\u2605'} {t.l}</span>
            </div>
            <div style={{fontSize:11,color:'#666',marginTop:2}}>by <span style={{fontWeight:600}}>@{r.user?.username}</span></div>
          </div>
        </Link>
      )}):<div style={{padding:'16px 12px',fontSize:13,color:'#999',textAlign:'center'}}>No reports yet from this region</div>}
    </div>)})}
    {hasMore&&<div style={{textAlign:'center',padding:'16px 12px'}}>
      <button onClick={loadMore} disabled={loading} style={{padding:'10px 24px',borderRadius:8,border:'1px solid #eee',background:'#fff',color:'#333',fontSize:13,fontWeight:600,cursor:loading?'default':'pointer',fontFamily:'inherit',opacity:loading?0.5:1}}>
        {loading?'Loading...':'Load more'}
      </button>
    </div>}
  </div>)
}
