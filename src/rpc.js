import { GeminiError } from './errors.js';
import { decodeRpc } from './protocol.js';
// Observed from Gemini's own requests on 2026-10-21. No credentials are stored here.
export const RPC = Object.freeze({history:'MaZiqc', memory:'ZKcapf'});
export async function rpc(page, id, params, timeoutMs=30000) {
  const result=await page.evaluate(async ({id,params,timeoutMs})=>{
    const w=window.WIZ_global_data || {};
    if (!w.SNlM0e || !w.oPEP7c) return {status:401};
    const q=new URLSearchParams({rpcids:id,'source-path':location.pathname,bl:w.cfb2h||'','f.sid':w.FdrFJe||'',hl:'en',rt:'c',_reqid:String(Math.floor(Math.random()*900000)+100000)});
    const account=location.pathname.match(/^\/u\/(\d+)/)?.[1]; if(account) q.set('authuser',account);
    const body=new URLSearchParams({'f.req':JSON.stringify([[[id,JSON.stringify(params),null,'generic']]]),at:w.SNlM0e});
    const r=await fetch('/_/BardChatUi/data/batchexecute?'+q,{method:'POST',credentials:'include',headers:{'content-type':'application/x-www-form-urlencoded;charset=UTF-8','x-same-domain':'1'},body,signal:AbortSignal.timeout(timeoutMs)});
    return {status:r.status,text:await r.text()};
  },{id,params,timeoutMs});
  if(result.status===401||result.status===403) throw new GeminiError('LOGIN_REQUIRED','Gemini needs a fresh login. Run open-gemini login.',401);
  if(result.status===429) throw new GeminiError('QUOTA_EXCEEDED','Gemini account usage limit reached. Check usage; requests are not automatically retried.',429);
  if(result.status!==200) throw new GeminiError('UPSTREAM_ERROR',`Gemini RPC returned HTTP ${result.status}.`,502);
  return decodeRpc(id,result.text);
}
