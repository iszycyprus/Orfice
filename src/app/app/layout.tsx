 "use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import { logoutUser } from "@/lib/firebase/auth";
import { isCurrentUserSuperAdmin } from "@/lib/firebase/workspace";
import { usePathname, useRouter } from "next/navigation";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { Avatar } from "@/components/avatar";

 export default function AppLayout({children}:{children:React.ReactNode}){
 const [user,setUser]=useState<any>(null);const [ready,setReady]=useState(false);const [superAdmin,setSuperAdmin]=useState(false);const [,setTick]=useState(0);const router=useRouter();const pathname=usePathname();
 useEffect(()=>{if(!auth){setReady(true);return;}const unsub=onAuthStateChanged(auth,async u=>{setUser(u);if(!u){setSuperAdmin(false);setReady(true);router.replace("/login");return;}setSuperAdmin(await isCurrentUserSuperAdmin().catch(()=>false));setReady(true);});const onProfileUpdated=()=>{setUser(auth?.currentUser||null);setTick(t=>t+1);};window.addEventListener("orfice:profile-updated",onProfileUpdated);return()=>{unsub();window.removeEventListener("orfice:profile-updated",onProfileUpdated);};},[router]);
 async function logout(){await logoutUser();router.push("/login");}
 if(!ready)return <div className="container">Loading ORFFICE…</div>;
 if(!user)return null;
 return <div className="shell"><header className="topbar"><Link href="/app" className="brand">ORF<span>F</span>ICE</Link><div className="row"><WorkspaceSwitcher/>{superAdmin&&<Link href="/app/admin" className="pill" style={{textDecoration:"none"}}>Super Admin</Link>}<Avatar name={user.displayName} email={user.email} photoURL={user.photoURL} size={30}/><span className="muted" style={{fontSize:13}}>{user.displayName||user.email}</span><button className="btn secondary" onClick={logout}>Sign out</button></div></header><div className="container" style={{paddingTop:20,paddingBottom:0}}><nav className="nav"><Link href="/app" className={pathname==="/app"?"active":""}>Overview</Link><Link href="/app/intelligence" className={pathname==="/app/intelligence"?"active":""}>Intelligence</Link><Link href="/app/tasks" className={pathname==="/app/tasks"?"active":""}>Tasks</Link><Link href="/app/projects" className={pathname==="/app/projects"?"active":""}>Projects</Link><Link href="/app/operations" className={pathname==="/app/operations"?"active":""}>Operations</Link><Link href="/app/workforce" className={pathname==="/app/workforce"?"active":""}>Workforce</Link><Link href="/app/departments" className={pathname==="/app/departments"?"active":""}>Departments</Link><Link href="/app/suite" className={pathname==="/app/suite"?"active":""}>Suite</Link>{superAdmin&&<Link href="/app/admin" className={pathname==="/app/admin"?"active":""}>Admin Portal</Link>}</nav></div>{children}</div>;
}
