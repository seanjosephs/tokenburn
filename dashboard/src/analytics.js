import React, { useMemo, useState } from "react";
import htm from "htm";
import { COLORS, brandOf, STATE_META, toolForSlug, dollarPerActiveDay, subscriptionsOf, activityBySubscription, tokenUsageBySubscription } from "./derive.js";
import { logoFor } from "../vendor/logos/manifest.mjs";

const html = htm.bind(React.createElement);

function ToolIcon({ tool, size=26 }){
  const [broken, setBroken] = useState(false);
  const brand = brandOf(tool);
  const file = logoFor(tool);
  if (file && !broken)
    return html`<img src=${`./vendor/logos/${file}`} alt=${tool} title=${tool} width=${size} height=${size}
      onError=${()=>setBroken(true)}
      style=${{width:size,height:size,objectFit:"contain",flex:"0 0 auto",display:"block"}}/>`;
  const mono = tool.split(" ")[0].slice(0,2).toUpperCase();
  return html`<span title=${tool} style=${{position:"relative",width:size,height:size,borderRadius:6,background:brand+"22",border:`1px solid ${brand}55`,display:"inline-flex",alignItems:"center",justifyContent:"center",overflow:"hidden",flex:"0 0 auto"}}>
    <span style=${{color:brand,fontSize:10,fontWeight:700}}>${mono}</span>
  </span>`;
}

// We need to read the same subCosts localStorage that ValueReport uses.
const SUBCOST_KEY = "tokentool.subCost";

function readSubCosts() {
  try {
    const data = JSON.parse(localStorage.getItem(SUBCOST_KEY)||"{}")||{};
    for (const key in data) {
      if (typeof data[key] === "number") data[key] = { price: data[key] };
    }
    return data;
  } catch { return {}; }
}

const keyByName = (settings, tools) => Object.fromEntries((tools||[]).map(t=>[t.name, (settings||[]).find(s=>s.tool_id===t.id)||{}]));

export function AnalyticsView({ tools, rollups, settings, burn, activity, tokenUsage, now }) {
  // Reconstruct the real data identical to ValueReport
  const settingsByName = keyByName(settings, tools);
  
  const engagement = useMemo(() => {
    if (activity && activity.length) {
      const byTool = {};
      for (const row of activity) {
        const t = toolForSlug(row.tool_slug, rollups);
        if (!t) continue;
        const e = byTool[t.tool] ?? (byTool[t.tool] = { activeDays: new Set() });
        if (row.active_minutes > 0 || row.turns > 0) e.activeDays.add(row.day);
      }
      return Object.fromEntries(Object.entries(byTool).map(([k, v]) => [k, { activeDays: v.activeDays.size }]));
    }
    if (burn == null) return {};
    const toolByBucket = {};
    rollups.forEach(r => (r.buckets || []).forEach(b => { if (b.bucket_id) toolByBucket[b.bucket_id] = r.tool; }));
    const rows = burn.map(x => ({ ...x, tool_name: toolByBucket[x.bucket_id] })).filter(x => x.tool_name);
    return dollarPerActiveDay(settingsByName, rows, now.getTime(), { days: 30 });
  }, [activity, burn, rollups, settings]);

  const subCosts = useMemo(() => readSubCosts(), []);
  const seedFor = (toolNames) => { let m=null; for (const t of toolNames){ const c=settingsByName[t]?.monthly_cost; if(c!=null) m=Math.max(m??0,+c);} return m; };
  
  const engagementReliable = !!(activity && activity.length);
  const raw = subscriptionsOf(rollups, { engagement, engagementReliable, burn });
  const costs = {};
  raw.forEach(s => { costs[s.key] = (s.key in subCosts) ? subCosts[s.key] : seedFor(s.tools); });
  const subs = subscriptionsOf(rollups, { costs, engagement, engagementReliable, burn });

  const actBySub = useMemo(() => activity && activity.length ? activityBySubscription(activity, rollups, now.getTime(), { days:30 }) : null, [activity, rollups]);
  const tokBySub = useMemo(() => tokenUsage && tokenUsage.length ? tokenUsageBySubscription(tokenUsage, rollups, now.getTime(), { days:30 }) : null, [tokenUsage, rollups]);

  const realRows = subs.map(s => {
    const a = actBySub?.[s.key] ?? null;
    const tv = tokBySub?.[s.key]?.totals ?? null;
    const days30 = a ? a.totals.activeDays : s.activeDays;
    const hours = a ? +(a.totals.minutes / 60).toFixed(1) : null;
    const convos = a ? a.totals.sessions : null;
    const projects = a ? a.totals.projects : null;
    const perDay = s.cost != null && days30 > 0 ? +(s.cost / days30).toFixed(2) : null;
    const perHr = s.cost != null && hours > 0 ? +(s.cost / hours).toFixed(2) : null;
    return { ...s, days30, hours, convos, projects, perDay, perHr, bars: a?.days ?? null, act: a, tokenUsage: tv };
  });

  // Calculate Spend Donut Data
  const totalMonthlySpend = realRows.reduce((acc, r) => acc + (r.cost || 0), 0);
  const apiSpend = realRows.filter(r => r.plan && String(r.plan).toLowerCase().includes("api")).reduce((acc, r) => acc + (r.cost || 0), 0);
  const subSpend = totalMonthlySpend - apiSpend;
  
  let currentOffset = 0;
  const donutSegments = realRows.filter(r => r.cost > 0).sort((a, b) => b.cost - a.cost).map(r => {
    const pct = r.cost / totalMonthlySpend;
    return { ...r, pct, brandColor: brandOf(r.tools?.[0]) || COLORS.wallet };
  });

  return html`<div class="w-full flex flex-col gap-6 text-white p-6" style=${{ maxWidth: 1920, minHeight: 720, background: "#0b0c10" }}>
    
    <svg width="0" height="0" class="absolute">
       <defs>
          <filter id="neonGlow" x="-20%" y="-20%" width="140%" height="140%">
             <feGaussianBlur stdDeviation="4" result="blur" />
             <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
             </feMerge>
          </filter>
          <filter id="neonGlowIntense" x="-50%" y="-50%" width="200%" height="200%">
             <feGaussianBlur stdDeviation="8" result="blur" />
             <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
             </feMerge>
          </filter>
       </defs>
    </svg>

    <div class="flex gap-6 w-full h-full">
      <div class="flex flex-col gap-6 flex-[2]">
        
        <div class="bg-panel rounded-xl p-8 flex flex-col gap-8 relative overflow-hidden" style=${{
            background: "linear-gradient(180deg, rgba(30,32,45,0.7) 0%, rgba(18,20,30,0.8) 100%)",
            border: "1px solid rgba(255,255,255,0.05)",
            boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
        }}>
          <div class="absolute inset-0 pointer-events-none opacity-20" style=${{
             backgroundImage: "linear-gradient(to right, rgba(255,255,255,0.1) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.1) 1px, transparent 1px)",
             backgroundSize: "100px 40px",
             transform: "perspective(500px) rotateX(60deg) scale(2)",
             transformOrigin: "top"
          }}></div>

          <div class="flex justify-between items-center relative z-10">
            <h2 class="text-xl font-bold tracking-wide text-white">AI Subscription & Credit Timeline</h2>
          </div>
          
          <div class="relative w-full h-[400px] mt-4 z-10">
             <div class="absolute top-0 left-0 w-full flex justify-between text-xs font-mono text-faint border-b border-line/20 pb-2">
                <span>Oct 25</span>
                <span>Nov 15</span>
                <span class="text-white">Dec 1</span>
                <span>Dec 15</span>
                <span>Jan 1</span>
             </div>
             
             <div class="absolute inset-y-0 left-0 w-full flex justify-between pointer-events-none mt-6">
                <div class="w-px h-full bg-line/10"></div>
                <div class="w-px h-full bg-line/10"></div>
                <div class="w-px h-full bg-white/20"></div>
                <div class="w-px h-full bg-line/10"></div>
                <div class="w-px h-full bg-line/10"></div>
             </div>

             ${rollups.map((r, i) => {
                const brandColor = brandOf(r.tool) || COLORS.ignite;
                const top = 40 + i * 70;
                const leftPct = (i * 15) + 10;
                const widthPct = 25;
                
                return html`<div key=${r.tool} class="absolute" style=${{ top: `${top}px`, left: `${leftPct}%`, width: `${widthPct}%` }}>
                   <div class="relative flex flex-col p-3 rounded-lg bg-obsidian/80 backdrop-blur-sm z-20" style=${{
                       border: `1px solid ${brandColor}`,
                       boxShadow: `0 0 15px ${brandColor}40, inset 0 0 10px ${brandColor}20`
                   }}>
                      <div class="text-[13px] font-bold text-white tracking-wide truncate">${r.tool}</div>
                      <div class="text-[12px] font-mono text-dim">$${(r.cost||0).toFixed(0)}/mo</div>
                      <div class="text-[12px] text-faint mt-1 uppercase tracking-widest">Renews Dec 15</div>
                   </div>
                   
                   <div class="absolute w-[2px] z-10" style=${{
                       background: `linear-gradient(180deg, ${brandColor} 0%, transparent 100%)`,
                       left: '50%',
                       top: '100%',
                       height: '80px',
                       boxShadow: `0 0 8px ${brandColor}`
                   }}></div>
                   
                   <div class="absolute w-2 h-2 rotate-45 z-10" style=${{
                       borderBottom: `2px solid ${brandColor}`,
                       borderRight: `2px solid ${brandColor}`,
                       left: 'calc(50% - 3px)',
                       top: 'calc(100% + 75px)',
                       boxShadow: `2px 2px 4px ${brandColor}`
                   }}></div>
                </div>`;
             })}
          </div>
        </div>

      </div>
      
      <div class="flex-1 flex flex-col gap-6 h-full min-w-[420px]">
        <div class="bg-panel rounded-xl p-8 flex flex-col gap-8 h-full relative" style=${{
            background: "linear-gradient(180deg, rgba(30,32,45,0.7) 0%, rgba(18,20,30,0.8) 100%)",
            border: "1px solid rgba(255,255,255,0.05)",
            boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
        }}>
          
          <div>
            <h2 class="text-xl font-bold tracking-wide text-white">AI Spend Overview</h2>
            <div class="text-xs text-faint mt-1 tracking-widest uppercase">Daily Burn Rate (USD)</div>
          </div>
          
          <div class="relative w-full h-[180px] border-b border-line/20 mb-4">
             <svg width="100%" height="100%" viewBox="0 0 400 150" preserveAspectRatio="none">
               <defs>
                 <linearGradient id="lineGrad" x1="0" y1="0" x2="0" y2="1">
                   <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.8"/>
                   <stop offset="100%" stop-color="#00E5FF" stop-opacity="0.0"/>
                 </linearGradient>
               </defs>
               
               <line x1="0" y1="30" x2="400" y2="30" stroke="rgba(255,255,255,0.05)" stroke-width="1"/>
               <line x1="0" y1="75" x2="400" y2="75" stroke="rgba(255,255,255,0.05)" stroke-width="1"/>
               <line x1="0" y1="120" x2="400" y2="120" stroke="rgba(255,255,255,0.05)" stroke-width="1"/>
               
               <path d="M0,150 L0,120 Q40,60 80,100 T160,80 T240,40 T320,90 T400,20 L400,150 Z" fill="url(#lineGrad)"/>
               
               <path d="M0,120 Q40,60 80,100 T160,80 T240,40 T320,90 T400,20" fill="none" stroke="#00E5FF" stroke-width="3" filter="url(#neonGlow)"/>
               
               <circle cx="80" cy="100" r="4" fill="#fff" stroke="#00E5FF" stroke-width="2" filter="url(#neonGlow)"/>
               <circle cx="160" cy="80" r="4" fill="#fff" stroke="#00E5FF" stroke-width="2" filter="url(#neonGlow)"/>
               <circle cx="240" cy="40" r="4" fill="#fff" stroke="#00E5FF" stroke-width="2" filter="url(#neonGlow)"/>
               <circle cx="320" cy="90" r="4" fill="#fff" stroke="#00E5FF" stroke-width="2" filter="url(#neonGlow)"/>
               <circle cx="400" cy="20" r="4" fill="#fff" stroke="#00E5FF" stroke-width="2" filter="url(#neonGlow)"/>
             </svg>
          </div>
          
          <h3 class="text-sm tracking-widest text-faint uppercase font-bold mt-2">Spend Breakdown</h3>
          
          <div class="flex items-center gap-8 mt-2">
            
            <div class="relative w-40 h-40 flex-shrink-0">
               <svg viewBox="0 0 100 100" class="w-full h-full -rotate-90">
                 ${donutSegments.slice(0,4).map((s, i) => {
                    const radius = 45 - (i * 9);
                    const circumference = 2 * Math.PI * radius;
                    const strokeDasharray = `${(s.pct || 0.25) * circumference} ${circumference}`;
                    return html`
                      <circle cx="50" cy="50" r=${radius} fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="6"/>
                      <circle key=${s.key} cx="50" cy="50" r=${radius} fill="none"
                        stroke=${s.brandColor}
                        stroke-width="6"
                        stroke-dasharray=${strokeDasharray}
                        stroke-linecap="round"
                        filter="url(#neonGlow)"
                      />
                    `;
                 })}
               </svg>
            </div>
            
            <div class="flex flex-col gap-4 w-full">
               ${donutSegments.slice(0,4).map((s) => html`
                 <div key=${s.key} class="flex items-center justify-between pb-3 border-b border-line/10 last:border-0 last:pb-0">
                   <div class="flex items-center gap-3">
                     <div class="w-2.5 h-2.5 rounded-full" style=${{
                         backgroundColor: s.brandColor,
                         boxShadow: `0 0 10px ${s.brandColor}`
                     }}></div>
                     <div class="flex items-center gap-2">
                       <${ToolIcon} tool=${s.tools?.[0]} size=${18} />
                       <span class="text-[13px] tracking-wide text-white">${s.plan || s.provider}</span>
                     </div>
                   </div>
                   <div class="flex items-center gap-4">
                     <span class="text-[13px] font-mono text-white">$${(s.cost||0).toFixed(0)}</span>
                     <span class="text-[12px] font-bold text-green-400">+${Math.round((s.pct||0)*100)}%</span>
                   </div>
                 </div>
               `)}
            </div>
            
          </div>

        </div>
      </div>
      
    </div>
  </div>`;
}
