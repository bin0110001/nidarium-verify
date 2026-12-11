import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {findCargo} from '../shared/scripts/tool-discovery.js';

test('explicit Cargo wins and uses the original version probe and timeout', () => {
  const calls=[];
  assert.equal(findCargo({env:{CARGO:'custom',CARGO_HOME:'configured'},platform:'win32',home:'home',probeCommand:(...args)=>{calls.push(args);return {status:0};}}),'custom');
  assert.deepEqual(calls,[['custom',['--version'],{timeout:30000}]]);
});

test('candidate order and Windows executable names remain stable', () => {
  const calls=[],expected=['custom','cargo',path.join('configured','bin','cargo.exe'),path.join('home','.cargo','bin','cargo.exe')];
  const found=findCargo({env:{CARGO:'custom',CARGO_HOME:'configured'},platform:'win32',home:'home',probeCommand:(command,...rest)=>{calls.push([command,...rest]);return {status:command===expected[3]?0:1};}});
  assert.equal(found,expected[3]);assert.deepEqual(calls.map(call=>call[0]),expected);
  assert.ok(calls.every(call=>JSON.stringify(call.slice(1))===JSON.stringify([['--version'],{timeout:30000}])));
});

test('POSIX fallback omits unset candidates and reports missing tools', () => {
  const calls=[],found=findCargo({env:{},platform:'linux',home:'home',probeCommand:(command)=>{calls.push(command);return {status:null};}});
  assert.equal(found,null);assert.deepEqual(calls,['cargo',path.join('home','.cargo','bin','cargo')]);
});

test('PATH Cargo wins before configured homes', () => {
  const calls=[],found=findCargo({env:{CARGO_HOME:'configured'},platform:'linux',home:'home',probeCommand:(command)=>{calls.push(command);return {status:0};}});
  assert.equal(found,'cargo');assert.deepEqual(calls,['cargo']);
});
