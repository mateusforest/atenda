# Atenda
Portal de agentes com pareamento WhatsApp via WA-AKG. Backend de piloto com uma sessão e um operador por instalação. O atendimento de teste usa dados do navegador. Configurações, integrações e Meu painel usam contas autenticadas e armazenamento privado.
## Iniciar
Com Node 22+, execute npm ci e copie .env.example para .env. Configure a URL de origem da sua instalação WA-AKG, sua chave de API, um identificador de sessão exclusivo e uma senha forte do painel. Rode:
```
node --env-file=.env server.mjs
```
Abra http://127.0.0.1:8140 com o usuário atenda e a senha definida. Em WhatsApp, consulte a sessão e clique em Gerar QR Code. Escaneie pelo menu Aparelhos conectados do telefone. O painel verifica a sessão a cada cinco segundos enquanto aguarda o pareamento. Para acesso remoto, use proxy reverso com HTTPS. Abrir apenas o HTML mantém a demonstração offline.

## Área da empresa
As telas Configurações, Integrações e Meu painel usam Supabase Auth (SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY) e um Vercel Blob privado (BLOB_READ_WRITE_TOKEN). Cada conta tem seu próprio espaço. Cadastros e alterações de senha seguem a configuração de e-mail do projeto Supabase. Pagamentos são lançamentos manuais. Arquivos de até 2 MB são baixados mediante autenticação.

Para integrar uma API HTTPS, configure a busca GET, o parâmetro de consulta e/ou o cadastro POST com JSON. Defina a autenticação e conceda as operações por agente. Na tela Integrações use o agente selecionado ou abra Testar no cartão do agente. O comando buscar abre a consulta e cadastrar abre o formulário para revisão. Cadastros utilizam Idempotency-Key quando o destino oferece suporte.

### Proteção do cadastro

A função limita o cadastro a 24 tentativas por IP e minuto por instância. O controle da borda usa a regra em `ops/signup-firewall.json`, com contadores regionais por IP e um limite inicial de 12 por minuto. As três condições da regra identificam exclusivamente o envio do formulário de cadastro.

Na pasta vinculada ao projeto Atenda, confira as regras atuais com `vercel firewall rules list`. Estes comandos preparam um rascunho de acompanhamento no PowerShell 7.

```powershell
$signupRule = Get-Content -Raw -LiteralPath ops/signup-firewall.json | ConvertFrom-Json | ConvertTo-Json -Depth 12 -Compress
vercel firewall rules add --data $signupRule --yes
vercel firewall diff
```

Se a regra já existir, use `rules update "Atenda - cadastro público" --data $signupRule` para alterar o rascunho. A publicação da configuração do firewall é uma operação separada do deploy. Revise todos os rascunhos antes de publicá-los. O modo inicial registra excedentes. Após conferir o tráfego de redes compartilhadas, ajuste o limite e troque a ação de excedente de `log` para `rate_limit` para responder HTTP 429 na borda. Para reverter, volte à ação `log` e publique a revisão. [Guia de limites da Vercel](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)

## Agentes e voz no Windows

Com `OPENAI_API_KEY` no servidor do portal, as sugestões passam ao `gpt-6-luna`, via Responses API. O teste do agente roda na nuvem; nas conversas a IA recebe contexto do canal vinculado. O dono do canal e os assinantes com uma mensalidade vigente podem testar perfis; o piloto de WhatsApp ainda vincula uma conta a um canal. No conector, a mesma variável habilita a transcrição `gpt-transcribe`. Sem chave, o piloto existente identifica o motor local na tela. Em um host Linux com o gateway exposto apenas em loopback na porta 38741, configure `ATENDA_STATE_DIR` (persistente) e `ATENDA_MEDIA_DIR` (mídia do WA-AKG) para o conector.

O conector usa o Ollama em loopback, com o modelo local definido em `ATENDA_AGENT_MODEL` (padrão `qwen3:8b`). A equipe pode testar um perfil em **Testar IA** ou pedir uma sugestão em **Conversas** e revisar o texto antes do envio. As preferências dos agentes continuam vinculadas ao navegador da conta.

Para transcrição local, instale as dependências de `gateway/requirements-voz.txt` em um ambiente Python 3.12 em `%LOCALAPPDATA%\Atenda\voz-venv`. Em `atendimento.env`, defina `ATENDA_WHISPER_MODEL` com o caminho do modelo multilíngue local no formato faster-whisper. Ao abrir uma conversa cuja última mensagem é uma nota de voz recebida, o conector transcreve o áudio. Para as mensagens anteriores, use **Transcrever**. O áudio original pode ser ouvido em **Ouvir áudio**. O conector consulta o arquivo da sessão e da mensagem no Windows.

## Atendimento automático com o portal fechado

Em Administração → Luna na nuvem, o proprietário pode validar e salvar a chave do projeto OpenAI. A validação usa uma mensagem sintética. A chave fica cifrada em Blob privado e a API administrativa devolve somente o estado. Preserve o segredo do conector ao migrar a instalação.

Em WhatsApp → Respostas automáticas com Luna, publique o agente responsável pelo número. O conector grava o perfil em seu volume persistente e atende as novas mensagens privadas a partir da ativação. Pedidos de atendimento humano e os termos do perfil passam a conversa à equipe. Em Conversas, “retome com o agente” libera as próximas mensagens. Um envio com confirmação incerta fica para conferência no histórico. A tela WhatsApp informa o host em uso e o último erro do ciclo.

Para hospedar o número em uma VPS Linux com Docker Compose, use `gateway/compose.yaml`. O portal continua na Vercel. O banco, as credenciais de pareamento, as mídias e o estado do atendimento têm volumes próprios. Configure as variáveis do Compose em um arquivo privado fora do repositório. Para as senhas MySQL, use valores aleatórios em hexadecimal, adequados para a URL do banco. Em uma instalação nova, inicie primeiro `db gateway`; o painel do WA-AKG escuta apenas no loopback da VPS na porta 38741 e pode ser acessado por túnel SSH. Crie a sessão e a chave do WA-AKG, configure `WA_AKG_API_KEY` e inicie `atendimento`. O painel do portal e o conector usam o mesmo `WA_BRIDGE_SECRET`, projeto Supabase e conta proprietária. A imagem do conector inclui o conversor para transcrever notas de voz com a chave do portal.

Para migrar uma sessão existente, faça backup do MySQL, de `data/auth`, das mídias e de `atendimento.sqlite`. Durante o corte, pare o supervisor do Windows e o gateway antes da cópia final consistente. Restaure esses dados na VPS com a mesma sessão, as mesmas credenciais e permissões de leitura e escrita para os serviços. Mantenha apenas um conector ativo por instalação. Confirme a conexão e teste uma conversa pelo número migrado antes de desativar definitivamente a instalação anterior.

## Assinaturas da Atenda

O checkout da Atenda em produção usa a Stripe para a mensalidade Empresa. O Pix Automático solicita autorização mensal pelo total contratado. O portal acompanha a primeira fatura até a confirmação do pagamento. Consulte o [guia do checkout Stripe](docs/checkout-stripe.md) para configurar os eventos, a URL de retorno e os ambientes. As instruções de Sicredi e Lyra abaixo se aplicam às instalações que usam essas integrações.

O checkout em **Assinatura** usa Supabase Auth e Vercel Blob privado. O servidor calcula R$ 490 por mês, mais R$ 190 por agente adicional contratado. A escolha no simulador de equipe é independente da assinatura cobrada. Use as variáveis de `.env.example` apenas no servidor. O modo padrão é `sandbox`; produção exige `BILLING_ENV=production` e credenciais de produção. A conta PJ recebedora e os contratos do estabelecimento precisam estar habilitados.

**Pix Automático Sicredi.** Use os endereços de token e de API Pix do ambiente e da versão informados pela cooperativa. O cliente OAuth usa certificado e chave PEM em Base64, conta e agência recebedoras. Os escopos são `rec.read rec.write cobr.read cobr.write payloadlocationrec.read payloadlocationrec.write` (ajustáveis por `SICREDI_PIX_SCOPES`). A autorização utiliza a jornada 2. O primeiro vencimento ocorre oito dias após a adesão. O cron diário protegido por `CRON_SECRET` consulta a autorização, agenda cada competência por um txid determinístico e consulta a liquidação. A resposta do banco é a fonte do estado. Monitore falhas do cron e reprocesse com GET autenticado em `/api/billing-cron`; cobranças fora da janela ficam registradas para conferência.

**Cartão.** A opção Lyra/PayZen para associados Sicredi requer credenciamento e recorrência com token. Configure o identificador da loja, chave de assinatura HMAC-SHA-256, senha REST do mesmo ambiente e origem pública HTTPS. No Back Office, habilite notificações de autorização, cancelamento, atualização de transações e parcelas recorrentes para `/api/billing?action=card-notification`. A Atenda assina a ordem; o cliente autoriza o cartão na página segura do processador. Somente notificações assinadas atualizam as parcelas. O retorno do navegador abre o portal. A primeira parcela é imediata, e a data das seguintes é limitada ao dia 28 para cobrir meses curtos.

Antes de disponibilizar cobranças reais, valide os dois fluxos no ambiente de homologação do estabelecimento: autorização, recebimento da primeira e da segunda parcelas, recusa, reentrega de notificações e cancelamento.

## Testes de campanhas no navegador

```sh
npm ci
npx playwright install chromium webkit
npm run test:e2e
```

O Playwright roda o fluxo do rascunho ao Pós-venda no Chromium para desktop e no WebKit com tela de iPhone. Cada cenário sobe uma Atenda local com um banco descartável e uma instância simulada do Editor MF. Os relatórios de falha ficam em `test-results/`.

Para conferir o Editor MF real, o teste abre uma cópia isolada do código local em uma porta temporária e sem webhook ativo. O código do Editor em `Downloads/EditorMF` é usado por padrão. Outro diretório pode ser informado com `ATENDA_EDITOR_MF_DIR`.

```powershell
$env:ATENDA_E2E_REAL_EDITOR = '1'
npm run test:e2e -- --grep '@editor-real'
Remove-Item Env:ATENDA_E2E_REAL_EDITOR
```

O teste cria um rascunho e um lead fictício sem telefone ou e-mail. Ele registra a venda na tela do Editor MF e confere a passagem automática ao Pós-venda na Atenda. Os dois bancos são descartáveis. O teste salva as imagens das duas telas em `test-results/`.

Para conferir o WhatsApp, use `ATENDA_E2E_WHATSAPP_MODE=mock` com o teste do Editor real. Para testar um único envio de verdade, use `ATENDA_E2E_WHATSAPP_MODE=live` e configure as variáveis `ATENDA_EDITOR_WA_PORT`, `ATENDA_EDITOR_WA_KEY`, `ATENDA_EDITOR_WA_SESSION`, `ATENDA_EDITOR_WA_SENDER` e `ATENDA_EDITOR_WA_RECIPIENT` somente no processo local de teste. Informe remetente e destinatário em formato internacional, só com dígitos. O conector deve estar em loopback e a sessão de teste deve pertencer ao remetente informado. O teste real envia uma mensagem ao destinatário autorizado quando a venda é registrada. A mensagem confirmada aparece em **Conversas de teste**.

Para conferir uma mensagem já enviada no portal local, configure `ATENDA_EDITOR_PORTAL_RECEIPT` com o ID da mensagem no WhatsApp e `ATENDA_EDITOR_PORTAL_LEAD` com o nome do lead. Use `ATENDA_EDITOR_CAMPAIGNS_DB` para guardar a autoria em um banco local próprio da prévia. Abra `/portal#conversas` no servidor local. A prévia usa a sessão de teste informada acima e consulta o histórico real daquele número em modo de leitura.

O envio de teste usa o canal vinculado na criação do lead. Campanhas antigas que não identificam o remetente continuam disponíveis para consulta e ficam fora do envio automático.
