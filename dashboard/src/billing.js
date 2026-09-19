import React, { useState } from "react";
import htm from "htm";
import { CATALOG } from "./catalog.js";
import { COLORS } from "./derive.js";
import { logoFor } from "../vendor/logos/manifest.mjs";

const html = htm.bind(React.createElement);

function ToolIcon({ tool, size=26 }){
  const [broken, setBroken] = useState(false);
  const file = logoFor(tool);
  if (file && !broken)
    return html`<img src=${`./vendor/logos/${file}`} alt=${tool} title=${tool} width=${size} height=${size}
      onError=${()=>setBroken(true)}
      style=${{width:size,height:size,objectFit:"contain",flex:"0 0 auto",display:"block"}}/>`;
  const mono = tool.split(" ")[0].slice(0,2).toUpperCase();
  return html`<span title=${tool} style=${{position:"relative",width:size,height:size,borderRadius:6,background:"rgba(255,255,255,0.1)",border:`1px solid rgba(255,255,255,0.2)`,display:"inline-flex",alignItems:"center",justifyContent:"center",overflow:"hidden",flex:"0 0 auto"}}>
    <span style=${{color:"#fff",fontSize:10,fontWeight:700}}>${mono}</span>
  </span>`;
}

export function BillingEntryModal({ onClose, settings, onSave }) {
  const [selectedTool, setSelectedTool] = useState(Object.keys(CATALOG)[0]);
  const [plan, setPlan] = useState("");
  
  const toolKeys = Object.keys(CATALOG);
  const currentPlans = CATALOG[selectedTool]?.plans || [];
  
  return html`<div class="fixed inset-0 z-[100] flex items-center justify-center bg-obsidian/90 backdrop-blur-md p-4">
    <!-- Glowing backdrop effect -->
    <div class="absolute inset-0 bg-gradient-to-br from-ignite/10 to-conserve/5 pointer-events-none"></div>
    
    <div class="w-full max-w-sm flex flex-col relative" style=${{
        background: "rgba(18, 20, 30, 0.6)",
        backdropFilter: "blur(24px)",
        WebkitBackdropFilter: "blur(24px)",
        borderRadius: "24px",
        border: "1px solid rgba(0, 229, 255, 0.2)",
        boxShadow: "0 0 40px rgba(0, 229, 255, 0.1), inset 0 0 20px rgba(255, 255, 255, 0.05)"
    }}>
      
      <!-- Header -->
      <div class="flex items-center justify-between p-6 pb-2">
        <div class="flex items-center gap-3">
          <${ToolIcon} tool=${selectedTool} size=${32} />
          <h2 class="text-xl font-medium tracking-wide text-white">Manage Billing</h2>
        </div>
        <button onClick=${onClose} class="w-8 h-8 flex items-center justify-center rounded-full bg-line/20 text-faint hover:text-white hover:bg-line/40 transition-colors">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>
      
      <!-- Body -->
      <div class="flex flex-col gap-5 p-6 pt-4">
        
        <div class="flex flex-col gap-2">
           <div class="text-xl text-white mb-2">${selectedTool}</div>
        </div>

        <div class="flex flex-col gap-1.5 relative">
          <label class="text-[13px] text-faint">Plan</label>
          <select value=${plan} onChange=${e=>setPlan(e.target.value)} 
             style=${{
                 background: "rgba(0, 229, 255, 0.05)",
                 border: "2px solid rgba(0, 229, 255, 0.5)",
                 boxShadow: "0 0 10px rgba(0, 229, 255, 0.2), inset 0 0 10px rgba(0, 229, 255, 0.1)"
             }}
             class="appearance-none rounded-lg p-3.5 text-sm text-white outline-none w-full transition-all">
            <option value="" class="bg-obsidian">Select Plan...</option>
            ${currentPlans.map(p => html`<option key=${p.label} value=${p.label} class="bg-obsidian">${p.label}</option>`)}
          </select>
          <div class="absolute right-4 top-[38px] pointer-events-none text-ignite">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </div>
        </div>
        
        <div class="flex flex-col gap-1.5">
          <label class="text-[13px] text-faint">Start Date</label>
          <input type="text" value="01 Jun 2024" 
             style=${{
                 background: "rgba(255, 255, 255, 0.02)",
                 border: "1px solid rgba(255, 255, 255, 0.1)",
             }}
             class="rounded-lg p-3.5 text-sm text-white outline-none w-full transition-all focus:border-ignite focus:bg-ignite/5"/>
        </div>
        
      </div>
      
      <!-- Footer Actions -->
      <div class="flex items-center justify-end gap-3 p-6 pt-2">
         <button onClick=${onClose} 
            style=${{ background: "rgba(255, 255, 255, 0.05)", border: "1px solid rgba(255, 255, 255, 0.1)" }}
            class="px-6 py-2.5 rounded-lg text-[13px] text-faint hover:text-white transition-colors">Cancel</button>
         <button onClick=${() => {
           if (onSave) onSave({ tool: selectedTool, plan });
           onClose();
         }} 
            style=${{
                background: COLORS.ignite,
                color: "#000",
                boxShadow: `0 0 20px ${COLORS.ignite}`
            }}
            class="px-5 py-2.5 rounded-lg text-[13px] font-bold tracking-wide hover:opacity-90 transition-all flex items-center gap-2">
            Save Changes
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
         </button>
      </div>
      
    </div>
  </div>`;
}
