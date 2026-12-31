// REQ-REC-024. Interpret only a bounded data grammar. Never import test code.
// The consumer supplies its pinned ESTree parser.
import {posix} from 'node:path';

const safe=name=>typeof name==='string'&&/^[a-zA-Z_$][\w$]{0,70}$/.test(name)&&
 !['constructor','prototype','__proto__','then','toString','valueOf','hasOwnProperty'].includes(name);
function requireData(ok){if(!ok)throw Error('unsupported test expression')}

const scopes=new WeakMap();
function constants(nodes){
 const out=new Map();
 for(const n of nodes){
  if(n.type==='VariableDeclaration'&&n.kind==='const'){
   for(const d of n.declarations)if(d.id.type==='Identifier')out.set(d.id.name,d.init);
  }else if(n.type==='FunctionDeclaration'&&n.id)out.set(n.id.name,n);
 }
 for(const node of out.values())scopes.set(node,out);
 return out;
}

// Values are plain JSON. Substitution uses the builder's lexical scope,
// never the test caller's bindings. Bound expansion including repeated spreads.
function reader(globals,locals){
 let remaining=12000;
 function data(n,env=locals,depth=0){
  requireData(n&&depth<32&&--remaining>=0);
  const next=(node,scope=env)=>data(node,scope,depth+1);
  switch(n.type){
   case 'Identifier':{
    const binding=env.get(n.name);
    requireData(binding);
    if(binding.parameter)return next(binding.argument,binding.env);
    if(binding.imported)return next(binding.imported,binding.scope);
    return next(binding,scopes.get(binding)??env);
   }
   case 'Literal':
    requireData(n.value===null||['string','boolean'].includes(typeof n.value)||Number.isFinite(n.value));
    remaining-=String(n.value).length;requireData(remaining>=0);
    return n.value;
   case 'UnaryExpression':
    requireData(n.operator==='-'&&n.argument.type==='Literal'&&Number.isFinite(n.argument.value)&&n.argument.value!==0);
    return -n.argument.value;
   case 'ArrayExpression':return n.elements.map(x=>next(x));
   case 'ObjectExpression':{
    const value={},keys=new Set();
    for(const p of n.properties){
     if(p.type==='SpreadElement'){
      const fields=next(p.argument);
      requireData(fields&&typeof fields==='object'&&!Array.isArray(fields));
      Object.assign(value,fields);continue;
     }
     requireData(p.kind==='init'&&!p.computed&&!p.method);
     const key=p.key.type==='Identifier'?p.key.name:p.key.value;
     requireData(typeof key==='string'&&key!=='__proto__'&&!keys.has(key));
     keys.add(key);value[key]=next(p.value);
    }
    return value;
   }
   case 'CallExpression':{
    requireData(!n.optional&&n.callee.type==='Identifier');
    const definition=env.get(n.callee.name);
    const fn=definition?.imported??definition;
    requireData(['ArrowFunctionExpression','FunctionDeclaration'].includes(fn?.type)&&!fn.async&&!fn.generator&&
     n.arguments.length<=fn.params.length);
    const frame=new Map(definition.scope??scopes.get(fn)??env);
    for(const [i,param] of fn.params.entries()){
     const key=param.type==='AssignmentPattern'?param.left:param;
     const argument=n.arguments[i]??param.right;
     requireData(key.type==='Identifier'&&argument);
     frame.set(key.name,{parameter:true,argument,env:n.arguments[i]?env:new Map(frame)});
    }
    if(fn.body.type!=='BlockStatement')return next(fn.body,frame);
    requireData(fn.body.body.length===1&&fn.body.body[0].type==='ReturnStatement');
    return next(fn.body.body[0].argument,frame);
   }
   default:throw Error('dynamic expression');
  }
 }
 return data;
}

// Named exports from pinned helper files get their own lexical environment.
// No re-exports, transitive imports, module initialization or path probing.
function helperExports(text,parse){
 requireData(typeof text==='string'&&text.length<=64000);
 const {body}=parse(text,{ecmaVersion:'latest',sourceType:'module'});
 const nodes=body.map(n=>n.type==='ExportNamedDeclaration'?n.declaration:n).filter(Boolean);
 const scope=constants(nodes);
 const exports=constants(body.filter(n=>n.type==='ExportNamedDeclaration'&&n.declaration).map(n=>n.declaration));
 return new Map([...exports].map(([k,imported])=>[k,{imported,scope}]));
}

export function* assertions(text,baseline,targets,sources,linked,helper,{parse,native=()=>{},dependencies}){
 requireData(typeof text==='string'&&text.length<=128000);
 const {body}=parse(text,{ecmaVersion:'latest',sourceType:'module'});
 const globals=constants(body),bindings=imports(body,baseline);
 const direct=[...bindings.values()].some(b=>sources.has(b.source));
 if(!direct&&!dependencies?.includes(baseline))return;
 const resolve=c=>resolveImport(bindings,c);
 const helpers=new Map();
 for(const [name,{source,name:key}] of bindings){
  if(!/^test\/helpers\/(?:[\w-]+\/)*[\w-]+\.js$/.test(source))continue;
  if(!helpers.has(source)&&helpers.size<8){
   try{helpers.set(source,helperExports(helper?.(source),parse))}catch{helpers.set(source,null)}
  }
  const entry=helpers.get(source)?.get(key);
  if(entry)globals.set(name,entry);
 }
 for(const n of body){
  const call=n.expression;
  if(call?.type!=='CallExpression'||call.arguments.length!==2)continue;
  const test=resolve(call.callee),[title,fn]=call.arguments;
  if(test?.source!=='node:test'||!['test','default'].includes(test.name)||title.type!=='Literal'||
     typeof title.value!=='string'||fn.type!=='ArrowFunctionExpression'||fn.params.length)continue;
  const ids=title.value.match(/\bREQ-[A-Z0-9-]+-\d{3}\b/g);
  if(ids?.length!==1||!targets.has(ids[0]))continue;
  if(direct)linked.add(ids[0]);
  if(validTitle(title.value)){
   let target;
   try{target=fixtureCalls(fn,{globals,bindings},sources,dependencies)}catch{continue}
   if(target){
    linked.add(ids[0]);
    native({id:ids[0],module:target.source,symbol:target.name,baseline,title:title.value});
   }
  }
  const statements=fn.body.type==='BlockStatement'?fn.body.body:[{type:'ExpressionStatement',expression:fn.body}];
  const local=constants(statements);
  if([...local.keys()].some(k=>bindings.has(k))||!statements.every(s=>
   s.type==='VariableDeclaration'&&s.kind==='const'&&s.declarations.every(d=>d.id.type==='Identifier')||
   s.type==='ExpressionStatement'&&s.expression.type==='CallExpression'&&resolve(s.expression.callee)?.source==='node:assert/strict'))continue;
  const locals=new Map([...globals,...local]);
  for(const node of local.values())scopes.set(node,locals);
  for(const {expression:a} of statements){
   if(!a||a.arguments.length!==2||!['equal','strictEqual','deepEqual','deepStrictEqual'].includes(resolve(a.callee)?.name))continue;
   try{
    const data=reader(globals,locals);
    let [run,expected]=a.arguments,field,method,instance,dependencies;
    if(run.type==='MemberExpression'&&!run.computed&&!run.optional){
     field=run.property.name;requireData(safe(field));run=run.object;
    }
    if(run.type==='Identifier')run=local.get(run.name);
    if(run.type==='AwaitExpression')run=run.argument;
    requireData(run.type==='CallExpression'&&!run.optional&&run.arguments.length===1);
    let binding=resolve(run.callee);
    if(!binding){
     const m=run.callee;
     requireData(m.type==='MemberExpression'&&!m.computed&&!m.optional&&safe(m.property.name));
     method=m.property.name;
     const factory=m.object.type==='Identifier'?locals.get(m.object.name):m.object;
     requireData(factory?.type==='CallExpression'&&!factory.optional&&factory.arguments.length<=1);
     if(factory.arguments.length){
      dependencies=data(factory.arguments[0]);
      requireData(dependencies&&typeof dependencies==='object'&&!Array.isArray(dependencies));
     }
     instance=factory.start;
     binding=resolve(factory.callee);
    }
    requireData(binding&&sources.has(binding.source));
    const control={input:data(run.arguments[0]),expected:data(expected)};
    yield {...(method?{instance}:{}),id:ids[0],module:binding.source,symbol:binding.name,baseline,control,
     ...(method||field?{access:{method:method??null,field:field??null,...(dependencies?{dependencies}:{})}}:{})};
   }catch{continue}
  }
 }
}

function imports(body,file){
 const map=new Map();
 for(const n of body){
  if(n.type!=='ImportDeclaration')continue;
  const spec=n.source.value;
  if(!spec.startsWith('./')&&!spec.startsWith('../')&&!spec.startsWith('node:'))continue;
  const source=spec.startsWith('.')?posix.join(posix.dirname(file),spec):spec;
  for(const s of n.specifiers)map.set(s.local.name,{source,name:s.imported?.name??(s.type==='ImportDefaultSpecifier'?'default':'*')});
 }
 return map;
}

function resolveImport(bindings,c){
 if(c?.type==='Identifier')return bindings.get(c.name);
 if(c?.type!=='MemberExpression'||c.computed||c.optional||c.object.type!=='Identifier')return;
 const b=bindings.get(c.object.name);
 if(b&&(b.name==='*'||b.name==='default'&&b.source.startsWith('node:')))return {...b,name:c.property.name};
}

// The reverse index only shortlists files. An import, comment or matching
// basename can never establish evidence. Parse actual calls before replay.
export function fixtureDependencies({files,read,sources,parse}){
 const reverse=new Map(),cache=new Map();
 const valid=file=>/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.m?js$/.test(file);
 for(const file of files){
  if(!valid(file))continue;
  const text=read(file);
  if(typeof text!=='string'||text.length>128000)continue;
  for(const [,spec] of text.matchAll(/\bfrom\s*['"](\.{1,2}\/[\w./-]+\.m?js)['"]/g)){
   const path=posix.join(posix.dirname(file),spec);
   if(!reverse.has(path))reverse.set(path,new Set());
   reverse.get(path).add(file);
  }
 }
 const relevant=new Set(sources.keys());
 let frontier=[...relevant];
 for(let i=0;i<6&&frontier.length;i++){
  const next=[];
  for(const file of frontier)for(const caller of reverse.get(file)??[]){
   if(!relevant.has(caller)){relevant.add(caller);next.push(caller)}
  }
  frontier=next;
 }
 function load(file){
  if(!valid(file)||!relevant.has(file)||sources.has(file))return;
  if(cache.has(file))return cache.get(file);
  requireData(cache.size<128);
  const text=read(file);
  requireData(typeof text==='string'&&text.length<=128000);
  const {body}=parse(text,{ecmaVersion:'latest',sourceType:'module'});
  const nodes=body.map(n=>n.type==='ExportNamedDeclaration'?n.declaration:n).filter(Boolean);
  const globals=constants(nodes),exports=new Map();
  for(const n of body){
   if(n.type==='ExportDefaultDeclaration')exports.set('default',n.declaration);
   if(n.type!=='ExportNamedDeclaration'||n.source)continue;
   if(n.declaration)for(const [key,value] of constants([n.declaration]))exports.set(key,value);
   for(const s of n.specifiers??[])exports.set(s.exported.name,globals.get(s.local.name));
  }
  const context={globals,bindings:imports(body,file),exports};
  cache.set(file,context);
  return context;
 }
 return {includes:file=>relevant.has(file),load};
}

// Trace called functions, including a statically selected method of a
// returned service. Never visit unrelated exports, callbacks or siblings.
function fixtureCalls(fn,root,sources,dependencies){
 const calls=new Map(),active=new Set();
 let asserted=false,budget=16000;
 function follow(target,ctx,depth,method){
  if(!target?.body||active.has(target))return;
  requireData(depth<=12);
  active.add(target);
  const nodes=target.body.type==='BlockStatement'?target.body.body:[];
  const locals=constants(nodes);
  const shadow=new Set([...locals.keys(),...(target.params??[]).map(p=>p.name??p.left?.name)]);
  const binding=c=>{
   if(shadow.has(c?.name??c?.object?.name))return;
   return resolveImport(ctx.bindings,c);
  };
  function called(c){
   const b=binding(c);
   if(b){
    const child=dependencies?.load(b.source);
    if(child)return [child.exports.get(b.name),child];
   }
   if(c?.type==='Identifier')return [shadow.has(c.name)?locals.get(c.name):ctx.globals.get(c.name),ctx];
   return [];
  }
  function visit(n,level=0){
   if(!n||typeof n!=='object')return;
   requireData(level<64&&--budget>=0);
   if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type))return;
   if(n.type==='CallExpression'&&!n.optional){
    const c=n.callee,b=binding(c);
    if(b?.source==='node:assert/strict')asserted=true;
    if(b&&sources.has(b.source)&&(n.arguments.length===0||n.arguments.length===1&&n.arguments[0].type==='ObjectExpression')){
     calls.set(JSON.stringify(b),b);
    }else if(!b&&c.type==='MemberExpression'&&!c.computed&&!c.optional&&safe(c.property.name)){
     const receiver=c.object.type==='Identifier'?locals.get(c.object.name):c.object;
     if(receiver?.type==='CallExpression'){
      const [factory,child]=called(receiver.callee);
      follow(factory,child,depth+1,c.property.name);
     }
    }else{
     const [next,child]=called(c);
     follow(next,child,depth+1);
    }
   }
   for(const child of Object.values(n))visit(child,level+1);
  }
  visit(target.body);
  if(method){
   const result=nodes.length?nodes.at(-1)?.argument:target.body;
   if(result?.type==='ObjectExpression'){
    const field=result.properties.find(p=>!p.computed&&p.key?.name===method&&p.kind==='init');
    const next=field?.value;
    if(next?.type==='Identifier'){
     const [impl,child]=called(next);
     follow(impl,child,depth+1);
    }else follow(next,ctx,depth+1);
   }
  }
  active.delete(target);
 }
 follow(fn,root,0);
 return asserted&&calls.size===1?[...calls.values()][0]:null;
}

const validTitle=s=>typeof s==='string'&&/^[ -~]{1,240}$/.test(s);
export function fixtureSelection(title){
 requireData(validTitle(title));
 // Only a literal anchored name can be used as a runner filter.
 return '--test-name-pattern=^'+title.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'$';
}

export function fixtureOutcome(result){
 if(!result||result.tests!==1||result.skipped!==0||(result.cancelled??0)!==0||(result.todo??0)!==0)return 'incomplete';
 if(result.pass===1&&result.fail===0)return 'matched';
 return result.pass===0&&result.fail===1?'failed':'incomplete';
}

// Runner owns isolation, provenance and the time budget. A failed native test
// does not identify which dependency failed or authorize a repair.
export function replayFixture(title,run){
 const selector=fixtureSelection(title);
 for(let i=0;i<2;i++){
  const state=fixtureOutcome(run(selector));
  if(state!=='matched')return state;
 }
 return 'matched';
}

// Node can report a passing file when the filter matches zero tests. Check the
// exact named child as well as the enclosing runner summary. The consumer
// installs this fixed probe only in its disposable, offline Node fixture.
export function fixtureProbe(file,title){
 requireData(typeof file==='string'&&/^test\/(?:[\w-]+\/)*[\w-]+\.test\.js$/.test(file));
 const selector=fixtureSelection(title);
 return [
  "import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';",
  "test('Verify named fixture',()=>{",
  "const env={...process.env};delete env.NODE_TEST_CONTEXT;",
  "const result=spawnSync(process.execPath,"+JSON.stringify(['--test','--test-reporter=tap',selector,file])+",{env,encoding:'utf8',timeout:60000,maxBuffer:4000000});",
  "assert.equal(result.status,0);const lines=result.stdout.split(/\\r?\\n/);",
  "const expected="+JSON.stringify('ok 1 - '+title)+";",
  "assert.ok(lines.filter(s=>s===expected).length===1);",
  "for(const line of ['1..1','# tests 1','# pass 1','# fail 0','# skipped 0','# cancelled 0','# todo 0'])assert.ok(lines.filter(s=>s===line).length===1);",
  "});"
 ].join('\n');
}

// Group only distinct names for a single source and provider. Each assertion
// keeps its own two-run obligation, including when another case has passed.
export function fixtureGroup(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>4)return null;
 const {id,module,symbol,baseline}=rows[0];
 if(rows.some(r=>r.id!==id||r.module!==module||r.symbol!==symbol||r.baseline!==baseline||!validTitle(r.title)))return null;
 const titles=rows.map(r=>r.title).sort();
 if(new Set(titles).size!==titles.length)return null;
 return {id,module,symbol,baseline,titles:[...titles],replay(run){
  for(const title of titles){
   const probe=fixtureProbe(baseline,title);
   const result=replayFixture(title,()=>run(probe));
   if(result!=='matched')return result;
  }
  return 'matched';
 }};
}
