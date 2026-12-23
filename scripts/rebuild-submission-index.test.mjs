import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildEntries, rebuild } from './rebuild-submission-index.mjs';

function fixture(f) {
  const p = mkdtempSync(join(tmpdir(),'mn-index-'));
  try {
    execFileSync('git',['init','-q'],{cwd:p});
    mkdirSync(join(p,'submissions','202612'),{recursive:true});
    f(p);
  } finally { rmSync(p,{recursive:true,force:true}); }
}
const rec=(id,date='2026-12-23T00:00:00Z')=>({id,submitted_at:date,skill:{name:id},sentinel:{trust_score_100:0},merge:{eligible:false}});
const add=(p,name,v)=>{writeFileSync(join(p,'submissions','202612',name+'.json'),JSON.stringify(v));execFileSync('git',['add','--','submissions/202612/'+name+'.json'],{cwd:p})};
test('cap 499 and stable tie order; preserve zero and false',()=>{
  const paths=Array.from({length:501},(_,i)=>'submissions/202612/'+String(i).padStart(3,'0')+'.json').reverse();
  const r=buildEntries(paths,p=>rec(p));
  assert.equal(r.count,501);assert.equal(r.entries.length,499);assert.match(r.entries[0].path,/002.json$/);assert.equal(r.entries[0].trust,0);assert.equal(r.entries[0].eligible,false);
});
test('reject empty, invalid and duplicate input',()=>{
  assert.throws(()=>buildEntries([],()=>null),/No durable/);
  assert.throws(()=>buildEntries(['submissions/a.json'],()=>({id:'a'})),/Invalid record/);
  assert.throws(()=>buildEntries(['submissions/a.json','submissions/b.json'],()=>rec('same')),/Duplicate/);
});
test('dry run does not write; corrupt index repaired once; no-op thereafter',()=>fixture(p=>{
  add(p,'one',rec('one'));
  const target=join(p,'submissions/index.json');
  writeFileSync(target,'{broken');
  assert.equal(rebuild(p).unchanged,false);assert.equal(readFileSync(target,'utf8'),'{broken');
  assert.equal(rebuild(p,{write:true}).unchanged,false);
  const content=readFileSync(target,'utf8');assert.equal(JSON.parse(content).entries[0].id,'one');
  assert.equal(rebuild(p,{write:true}).unchanged,true);assert.equal(readFileSync(target,'utf8'),content);
}));
test('unreadable/malformed record never overwrites old index',()=>fixture(p=>{
  add(p,'one',rec('one')); add(p,'two',rec('two'));
  const target=join(p,'submissions/index.json');writeFileSync(target,'{"old":true}');
  writeFileSync(join(p,'submissions/202612/two.json'),'{broken');
  assert.throws(()=>rebuild(p,{write:true}),SyntaxError);assert.equal(readFileSync(target,'utf8'),'{"old":true}');
}));
test('reject symlink and preserve index',()=>fixture(p=>{
  const orig=join(p,'submissions/202612/real.json');
  writeFileSync(orig,JSON.stringify(rec('real')));
  symlinkSync('real.json',join(p,'submissions/202612/link.json'));
  execFileSync('git',['add','--','submissions/202612/link.json'],{cwd:p});
  assert.throws(()=>rebuild(p,{write:true}),/Non-regular/);
}));
