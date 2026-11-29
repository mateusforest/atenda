import {stripeClient,stripeEvent} from '../lib/stripe-billing.mjs';
export const config={api:{bodyParser:false}};
export default async function webhook(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST'){res.statusCode=405;return res.end()}
  try{
    const api=stripeClient(),chunks=[];let size=0;
    for await(const chunk of req){
      size+=chunk.length;if(size>1024*1024){res.statusCode=413;return res.end()}
      chunks.push(Buffer.from(chunk));
    }
    let event;
    try{event=api.webhooks.constructEvent(Buffer.concat(chunks),req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET)}
    catch{res.statusCode=400;return res.end('Assinatura inválida.')}
    await stripeEvent(event,api);res.statusCode=200;res.end('ok');
  }catch(e){res.statusCode=e.status===400?400:503;res.end('Evento pendente.')}
}
