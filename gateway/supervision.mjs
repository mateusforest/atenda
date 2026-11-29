// Keep each polling loop alive when a single run fails. No message data is logged.
export function supervise(task,period,failure,schedule=setInterval,log=console.error){
  return schedule(async()=>{
    try{await task()}catch{log(failure)}
  },period).unref();
}
