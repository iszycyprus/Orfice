"use client";
import {useEffect,useState} from "react";
import {resolveActiveOrganization, type WorkspaceOption} from "@/lib/firebase/workspace";
export function WorkspaceSwitcher(){
 const [items,setItems]=useState<WorkspaceOption[]>([]); const [active,setActive]=useState(""); const [isSuperAdmin,setIsSuperAdmin]=useState(false);
 useEffect(()=>{resolveActiveOrganization().then(({orgId,organizations,isSuperAdmin:sa})=>{setItems(organizations);setActive(orgId);setIsSuperAdmin(sa);}).catch(()=>{});},[]);
 if(!isSuperAdmin&&items.length<2)return null;
 if(!items.length)return null;
 return <select aria-label="Switch organisation" value={active} onChange={e=>{setActive(e.target.value);localStorage.setItem("orfice.activeOrgId",e.target.value);window.location.assign("/app");}} style={{maxWidth:230,border:"1px solid var(--line)",borderRadius:9,padding:8,background:"white"}}>{items.map(x=><option key={x.id} value={x.id}>{x.name}{x.status==="disabled"?" (Disabled)":""}</option>)}</select>;
}
