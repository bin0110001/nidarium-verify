// Exact local copy of the `redactLog` helper used by release-sbom.js.
// Source: Nidarium src/logging.js at 8cea5d6f09716850c87401f44365d7bb27512e6d.
// Broader HTTP/container logging behavior remains in Nidarium.
export function redactLog(text,env=process.env){
 let result=String(text||'');
 const secrets=Object.entries(env).filter(([key,value])=>(/(?:^|_)(?:token|secret|password|passwd|api_?key|credential)(?:_|$)/i.test(key)||/(?:^|_)(?:database_url|connection_string)$/i.test(key))&&typeof value==='string'&&value.length>0).map(([,value])=>value).sort((a,b)=>b.length-a.length);
 for(const value of new Set(secrets))result=result.split(value).join('[REDACTED]');
 result=result.replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi,'$1[REDACTED]');
 result=result.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi,'$1[REDACTED]@');
 result=result.replace(/([?&](?:code|state|code_verifier|access_token|refresh_token|id_token)=)[^&#\s]*/gi,'$1[REDACTED]');
 result=result.replace(/(\b(?:nidarium_session|nidarium_oidc_(?:link|login|refresh)_[A-Za-z0-9_-]+)=)[^;\s,]*/gi,'$1[REDACTED]');
 result=result.replace(/(\b(?:password|passwd|secret|token|api[_-]?key)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;"'}]+)/gi,'$1[REDACTED]');
 return result;
}