const PortalRoutes=(()=>{
  const paths={home:'visao-geral',chat:'conversas',office:'escritorio',agent:'agentes',marketing:'marketing',
    channel:'whatsapp',panel:'meu-painel',integrations:'integracoes',settings:'configuracoes',billing:'assinatura'};
  const pages=new Map(Object.entries(paths).map(([page,path])=>['#'+path,page]));
  const conversation=/^#conversa=(\d{1,24})(?:%40|@)(lid|s\.whatsapp\.net)$/i;
  return {
    page:hash=>pages.get(hash),
    hash:page=>Object.hasOwn(paths,page)?'#'+paths[page]:'',
    conversation:hash=>hash.match(conversation),
    destination:hash=>pages.has(hash)||hash==='#atividades'||conversation.test(hash)?hash:''
  };
})();
