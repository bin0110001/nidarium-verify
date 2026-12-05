// v1 remains available for callers that intentionally match title substrings.
export {probe,captureSuite,spawnLogged,logTail} from './command-check.js';

// Require one complete top-level Node TAP title, excluding directives.
// The caller still owns the required-case list and verification policy.
export function tapProblems(tap,titles){
 const entries=tap.split(/\r?\n/).map(line=>/^(ok|not ok) \d+ - (.*?)(?: # (SKIP|TODO)(?:\s+.*)?)?$/i.exec(line)).filter(Boolean);
 const problems=[];
 for(const title of titles){
  const matches=entries.filter(entry=>entry[2]===title);
  if(matches.length!==1)problems.push(`${title} (${matches.length} TAP entries)`);
  else if(matches[0][1].toLowerCase()==='not ok')problems.push(`${title} (failed)`);
  else if(matches[0][3])problems.push(`${title} (${matches[0][3].toLowerCase()==='skip'?'skipped':'todo'})`);
 }
 return problems;
}
