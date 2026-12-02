 "use client";
import { useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { createDepartment } from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { EmptyWorkspace } from "@/components/empty-workspace";

export default function DepartmentsPage(){
 const [orgId,setOrgId]=useState("");const [loaded,setLoaded]=useState(false);const [departments,setDepartments]=useState<any[]>([]);const [name,setName]=useState("");const [code,setCode]=useState("");const [description,setDescription]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 async function load(){if(!db||!auth?.currentUser)return;const {orgId:id}=await resolveActiveOrganization();if(!id){setLoaded(true);return;}setOrgId(id);const ds=await getDocs(collection(db,"organizations",id,"departments"));setDepartments(ds.docs.map(d=>({id:d.id,...d.data()})));setLoaded(true);}
 useEffect(()=>{load().catch(e=>setError(e.message));},[]);
 async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");setNotice("");try{await createDepartment({organizationId:orgId,name,code,description});setName("");setCode("");setDescription("");setNotice("Department created.");await load();}catch(e:any){setError(e.message||"Could not create department.");}finally{setBusy(false);}}
 return <main className="container"><div className="section-head"><div><p className="muted" style={{margin:0}}>ORGANISATION STRUCTURE</p><h1>Departments</h1><p className="muted">Create and maintain your organisation’s departments.</p></div></div>
 <EmptyWorkspace visible={loaded && !orgId} />
 <div className="grid" style={{gridTemplateColumns:"minmax(0,1fr) minmax(0,1fr)"}}><section className="panel"><h2 style={{marginTop:0}}>New department</h2><form onSubmit={submit}><div className="field"><label>Department name</label><input required value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Engineering"/></div><div className="field"><label>Department code (optional)</label><input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="ENG"/></div><div className="field"><label>Description (optional)</label><textarea value={description} onChange={e=>setDescription(e.target.value)} rows={3}/></div>{error&&<p className="error">{error}</p>}{notice&&<p className="success">{notice}</p>}<button className="btn" disabled={busy||!orgId}>{busy?"Creating…":"Create department"}</button></form></section>
 <section className="panel"><h2 style={{marginTop:0}}>Your departments</h2>{departments.map(d=><div key={d.id} style={{padding:"13px 0",borderBottom:"1px solid var(--line)"}}><strong>{d.name}</strong><div className="muted" style={{fontSize:13}}>{d.code||"No code"} {d.description?`· ${d.description}`:""}</div></div>)}{!departments.length&&<p className="muted">No departments created yet.</p>}</section></div></main>;
}
