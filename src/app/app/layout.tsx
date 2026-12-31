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
import { NotificationBell } from "@/components/notification-bell";
import { TourGuide } from "@/components/tour-guide";
import { BrandLogo } from "@/components/brand-logo";
import { BillingBanner } from "@/components/billing-banner";

const NAV_ITEMS = [
  { href: "/app", label: "Overview" },
  { href: "/app/culture", label: "Vision & Policy" },
  { href: "/app/intelligence", label: "Intelligence" },
  { href: "/app/leaderboard", label: "Leaderboard" },
  { href: "/app/tasks", label: "Tasks" },
  { href: "/app/projects", label: "Projects" },
  { href: "/app/operations", label: "Operations" },
  { href: "/app/payroll", label: "Payroll & HR" },
  { href: "/app/workforce", label: "Workforce" },
  { href: "/app/departments", label: "Departments" },
  { href: "/app/suggestions", label: "Suggestions" },
  { href: "/app/billing", label: "Billing" },
  { href: "/app/suite", label: "Suite" },
];

 export default function AppLayout({children}:{children:React.ReactNode}){
 const [user,setUser]=useState<any>(null);const [ready,setReady]=useState(false);const [superAdmin,setSuperAdmin]=useState(false);const [tourRoute,setTourRoute]=useState("");const [,setTick]=useState(0);const router=useRouter();const pathname=usePathname();
 useEffect(()=>{if(!auth){setReady(true);return;}const unsub=onAuthStateChanged(auth,async u=>{setUser(u);if(!u){setSuperAdmin(false);setReady(true);router.replace("/login");return;}setSuperAdmin(await isCurrentUserSuperAdmin().catch(()=>false));setReady(true);});const onProfileUpdated=()=>{setUser(auth?.currentUser||null);setTick(t=>t+1);};const onTourStep=(e:Event)=>{setTourRoute((e as CustomEvent<{route?:string}>).detail?.route||"");};window.addEventListener("orfice:profile-updated",onProfileUpdated);window.addEventListener("orfice:tour-step",onTourStep);return()=>{unsub();window.removeEventListener("orfice:profile-updated",onProfileUpdated);window.removeEventListener("orfice:tour-step",onTourStep);};},[router]);
 async function logout(){await logoutUser();router.push("/login");}
 if(!ready)return <div className="container">Loading ORFFICE…</div>;
 if(!user)return null;
 return <div className="shell"><header className="topbar"><Link href="/app" style={{display:"inline-flex",alignItems:"center"}}><BrandLogo height={30} /></Link><div className="row"><WorkspaceSwitcher/><TourGuide currentPath={pathname}/><NotificationBell/>{superAdmin&&<Link href="/app/admin" className="pill" style={{textDecoration:"none"}}>Super Admin</Link>}<Avatar name={user.displayName} email={user.email} photoURL={user.photoURL} size={30}/><span className="muted" style={{fontSize:13}}>{user.displayName||user.email}</span><button className="btn secondary" onClick={logout}>Sign out</button></div></header><div className="container" style={{paddingTop:20,paddingBottom:0}}><nav className="nav">{NAV_ITEMS.map((item)=><Link key={item.href} href={item.href} className={[pathname===item.href?"active":"",tourRoute===item.href?"tour-highlight":""].filter(Boolean).join(" ")}>{item.label}</Link>)}{superAdmin&&<Link href="/app/admin" className={pathname==="/app/admin"?"active":""}>Admin Portal</Link>}</nav></div><BillingBanner/>{children}</div>;
}
