 "use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { loginUser, resetPassword } from "@/lib/firebase/auth";
import { configured } from "@/lib/firebase/client";
import { PasswordInput } from "@/components/password-input";
import { BrandLogo } from "@/components/brand-logo";

export default function LoginPage(){
 const router=useRouter(); const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [error,setError]=useState(""); const [busy,setBusy]=useState(false); const [notice,setNotice]=useState(""); const [resetMode,setResetMode]=useState(false);
 async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");setNotice("");try{await loginUser(email,password);router.push("/app");}catch(err:any){setError(err.message||"Unable to sign in.");}finally{setBusy(false);}}
 async function reset(e?:React.FormEvent){if(e)e.preventDefault();setError("");setNotice("");if(!email.trim()){setResetMode(true);setError("Enter your email address below to receive a password reset link.");return;}setBusy(true);try{await resetPassword(email);setNotice(`Password reset email sent to ${email.trim().toLowerCase()}. Check your inbox and spam folder.`);setResetMode(false);}catch(err:any){setError(err.message||"Could not send reset email.");}finally{setBusy(false);}}
 return <main className="shell"><div className="auth-card"><Link href="/" style={{display:"inline-flex",alignItems:"center"}}><BrandLogo height={34} /></Link><h1>{resetMode?"Reset your password":"Welcome back"}</h1><p className="muted">{resetMode?"Enter your account email and we'll send a Firebase password reset link.":"Sign in to continue to your workspace."}</p>
 {!configured&&<div className="error">Firebase is not configured. Add your Firebase web app settings to .env.local before signing in.</div>}
 {resetMode?(
  <form onSubmit={reset}>
   <div className="field"><label>Email address</label><input type="email" required value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" placeholder="you@company.com"/></div>
   {error&&<p className="error">{error}</p>}{notice&&<p className="success">{notice}</p>}
   <button className="btn" disabled={busy||!configured} style={{width:"100%"}}>{busy?"Sending reset link…":"Send password reset email"}</button>
   <button type="button" className="btn secondary" onClick={()=>{setResetMode(false);setError("");}} style={{width:"100%",marginTop:10}}>Back to sign in</button>
  </form>
 ):(
  <form onSubmit={submit}>
   <div className="field"><label>Email address</label><input type="email" required value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/></div>
   <div className="field">
    <div className="row" style={{marginBottom:0}}>
     <label style={{margin:0}}>Password</label>
     <button type="button" onClick={()=>{setResetMode(true);setError("");setNotice("");}} style={{background:"transparent",border:0,padding:0,color:"var(--blue)",fontSize:13,fontWeight:600}}>Forgot password?</button>
    </div>
    <PasswordInput required value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password"/>
   </div>
   {error&&<p className="error">{error}</p>}{notice&&<p className="success">{notice}</p>}
   <button className="btn" disabled={busy||!configured} style={{width:"100%"}}>{busy?"Signing in…":"Sign in"}</button>
  </form>
 )}
 <p className="muted" style={{marginTop:22,fontSize:14}}>New to ORFFICE? <Link href="/register">Create an account</Link> · <Link href="/accept-invitation">Have an invite?</Link></p></div></main>;
}
