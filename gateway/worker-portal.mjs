export function workerPortal(value=process.env.ATENDA_WORKER_PORTAL_URL ?? 'https://atendadot.com'){
  const url=new URL(value);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if((url.protocol!=='https:' && !(url.protocol==='http:' && loopback)) ||
      url.username || url.password || url.pathname!=='/' || url.search || url.hash)
    throw Error('ATENDA_WORKER_PORTAL_URL deve ser uma origem HTTPS ou HTTP em loopback.');
  return url.origin;
}

export function portalAction(action){
  return workerPortal()+'/api/admin?action='+encodeURIComponent(action);
}
