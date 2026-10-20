import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
for (const dir of ['src','bin','scripts','test']) for(const f of readdirSync(dir)) if(/\.m?js$/.test(f)) execFileSync(process.execPath,['--check',join(dir,f)],{stdio:'inherit'});
