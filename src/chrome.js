import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { GeminiError } from './errors.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch(e) { return e.code !== 'ESRCH'; } };

async function lockProfile(cfg) {
  const lock = join(cfg.home, 'runtime.lock');
  for (let attempt=0; attempt<2; attempt++) {
    try {
      await mkdir(lock,{mode:0o700});
      await writeFile(join(lock,'owner.json'),JSON.stringify({pid:process.pid}),{mode:0o600});
      return () => rm(lock,{recursive:true,force:true});
    } catch (e) {
      if(e.code!=='EEXIST') throw e;
      const owner = await readFile(join(lock,'owner.json'),'utf8').then(JSON.parse).catch(()=>null);
      // A just-created lock without an owner is still held; never race its writer.
      if(!owner || alive(owner.pid)) throw new GeminiError('PROFILE_BUSY','Another Open Gemini process owns this profile. Use OPEN_GEMINI_URL to connect to its server, or stop that process first.',409);
      await rm(lock,{recursive:true,force:true});
    }
  }
  throw new Error('Could not acquire runtime lock');
}
async function isListening(url) {
  try { return (await fetch(url+'/json/version',{signal:AbortSignal.timeout(700)})).ok; } catch { return false; }
}
export async function openChrome(cfg, {headed=false}={}) {
  const unlock=await lockProfile(cfg);
  let child, browser, closed=false;
  const url=cfg.cdpUrl || `http://127.0.0.1:${cfg.cdpPort}`;
  try {
    if (!cfg.cdpUrl) {
      if(await isListening(url)) throw new GeminiError('PORT_IN_USE',`Debug port ${cfg.cdpPort} is already in use; choose another OPEN_GEMINI_CDP_PORT.`,409);
      await mkdir(cfg.profileDir,{recursive:true,mode:0o700});
      const args=[`--user-data-dir=${cfg.profileDir}`,`--remote-debugging-port=${cfg.cdpPort}`,'--remote-debugging-address=127.0.0.1','--no-first-run','--no-default-browser-check','--window-size=1280,900','--disable-background-timer-throttling','--disable-renderer-backgrounding'];
      if (!headed && cfg.headless) args.push('--headless=new');
      args.push(`https://gemini.google.com/u/${cfg.accountIndex}/app?hl=en`);
      let spawnError;
      child=spawn(cfg.chromePath,args,{stdio:'ignore'});
      child.on('error',e=>{spawnError=e;});
      for(let i=0;i<80;i++) {
        if(spawnError) throw new GeminiError('CHROME_NOT_FOUND','Chrome could not start. Install Chrome or set CHROME_PATH.',500);
        if(await isListening(url)) break;
        if(child.exitCode!==null) throw new GeminiError('CHROME_EXITED','Chrome exited. The profile may be open elsewhere; close that browser or choose a dedicated profile.',409);
        await sleep(250);
      }
    }
    browser=await chromium.connectOverCDP(url,{timeout:15000});
    const context=browser.contexts()[0];
    return {browser,context, async close(){
      if(closed)return;closed=true;
      if(child) {
        await browser.newBrowserCDPSession().then(s=>s.send('Browser.close')).catch(()=>{});
        for(let i=0;i<40&&child.exitCode===null;i++) await sleep(100);
        if(child.exitCode===null)child.kill('SIGTERM');
      }
      // CDP Browser.close disconnects; it doesn't close a borrowed browser.
      await browser.close().catch(()=>{});
      await unlock();
    }};
  } catch(e) { await browser?.close().catch(()=>{});child?.kill('SIGTERM');await unlock();throw e; }
}
