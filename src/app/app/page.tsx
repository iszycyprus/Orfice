 "use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";

export default function Dashboard(){
 const [org,setOrg]=useState<any>(null);const [members,setMembers]=useState(0);const [departments,setDepartments]=useState(0);const [error,setError]=useState("");const [superAdmin,setSuperAdmin]=useState(false);
 useEffect(()=>{async function load(){if(!db||!auth?.currentUser)return;try{const {orgId,isSuperAdmin}=await resolveActiveOrganization();setSuperAdmin(isSuperAdmin);if(!orgId){setError(isSuperAdmin?"Super Admin mode active, but no organisations exist yet. Create your first workspace to continue.":"No organisation workspace is linked to this account yet. Complete onboarding to continue.");return;}const snap=await getDoc(doc(db,"organizations",orgId));if(snap.exists())setOrg({id:orgId,...snap.data()});const [m,d]=await Promise.all([getDocs(collection(db,"organizations",orgId,"members")),getDocs(collection(db,"organizations",orgId,"departments"))]);setMembers(m.size);setDepartments(d.size);}catch(e:any){setError(e.message||"Could not load workspace.");}}load();},[]);
 return <main className="container"><div className="section-head"><div><p className="muted" style={{margin:"0 0 6px"}}>WORKSPACE OVERVIEW</p><h1>{org?.name||"Your workspace"}</h1><p className="muted">A live view of your organisation and people.</p></div><div className="row">{superAdmin&&<Link className="btn secondary" href="/app/admin">Admin Portal</Link>}<Link className="btn" href="/app/workforce">Manage workforce</Link></div></div>
 {org?.status==="disabled"&&<p className="error">This tenant is currently <b>disabled</b>{org.disabledReason?` (${org.disabledReason})`:""}. Regular members cannot access it until re-enabled in the Admin Portal.</p>}
 {error&&<p className="error">{error} <Link href="/onboarding">Set up organisation</Link></p>}
 <div className="grid"><div className="stat"><span className="muted">People</span><strong>{members}</strong><span className="muted">Organisation members</span></div><div className="stat"><span className="muted">Departments</span><strong>{departments}</strong><span className="muted">Operating teams</span></div><div className="stat"><span className="muted">Workspace status</span><strong style={{fontSize:21}}>{org?.status==="disabled"?"Disabled":"Active"}</strong><span className="muted">Your organisation workspace</span></div></div>
 <div className="panel" style={{marginTop:22}}><h2 style={{marginTop:0}}>Build your workforce</h2><p className="muted">Create departments, invite colleagues and assign the right role to each person. Task and project execution will connect to this organisation directory.</p><div className="row" style={{justifyContent:"flex-start"}}><Link className="btn" href="/app/workforce">Open workforce</Link><Link className="btn secondary" href="/app/departments">Manage departments</Link></div></div></main>;
}
