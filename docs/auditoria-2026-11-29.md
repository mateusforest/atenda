# Auditoria da Atenda · 29 de novembro de 2026

**Versão auditada:** `main` em `f59aa38`, publicada em atendadot.com.
**Escopo:** design e experiência, motores e Dots, cobrança, contas, acesso, autenticação e segurança.
**Método:**
- **Código:** leitura completa do código, com testes locais sem rede para provar achados. Os 153 testes do projeto passam.
- **Telas:** inspeção das páginas públicas em produção, em 1366 px e 375 px, com medição automática de hierarquia, contraste, tipografia, alvos de toque e estouro de layout.
- **Sem alterações:** nenhum dado de produção e nenhuma configuração de serviço foram alterados.

## Veredito

A base técnica é boa em vários pontos sensíveis:
- isolamento entre empresas;
- validação de sessão;
- cifra de segredos;
- webhooks;
- envio idempotente;
- cálculo de preço no servidor.

Não encontrei vazamento entre contas, XSS nem preço manipulável pelo cliente.

Os problemas graves estão na **regra de negócio** e na **operação do atendimento**, não na criptografia:

- **Dot sem pagamento:** o primeiro Dot de qualquer conta atende de graça, por tempo indeterminado, com a chave OpenAI da Atenda.
- **Custo controlado pelo cliente:** o próprio cliente define o teto de consumo de IA, até 100 milhões de tokens por mês.
- **Conversas que morrem em silêncio:** várias situações comuns (foto sem legenda, Dot pausado, pedido de atendente) deixam o cliente sem resposta, sem repasse à equipe e sem alerta no portal.
- **Promessas sem lastro:** a franquia anunciada não é medida, a Captação Ativa não é cobrada e não há termos de uso nem política de privacidade.
- **Identidade visual fragmentada:** duas marcas, seis pilhas de fonte, cerca de 490 cores e duas paletas sobrepostas no portal.

**Recomendação:** não ampliar a base de clientes antes de resolver os itens Críticos e os Altos de cobrança.

## Prioridades

| # | Severidade | Tema | Seção |
| --- | --- | --- | --- |
| 1 | Crítico | Primeiro Dot funciona sem assinatura, sem prazo de fim | 2.1 |
| 2 | Crítico | Conversas ficam sem resposta e sem repasse, sem aviso | 1.1 |
| 3 | Alto | Cliente define o próprio teto de tokens, até 100 milhões/mês | 2.2 |
| 4 | Alto | Franquia anunciada (3.000 respostas) não existe no servidor | 2.3 |
| 5 | Alto | Captação Ativa (R$ 390) sem cobrança; cobrar pela Stripe quebra a integração | 2.4 |
| 6 | Alto | Confirmação de e-mail do Supabase não está versionada; todo o acesso de funcionários depende dela | 3.1 |
| 7 | Alto | Sem termos de uso nem política de privacidade em nenhuma tela | 5.1 |
| 8 | Médio | Pré-cadastro grava telefone e tipo de conta antes da confirmação | 3.2 |

Legenda: **Confirmado** = visto no código ou provado com teste local. **Suspeita** = depende de configuração hospedada ou de comportamento externo que não pôde ser verificado sem acesso.

---

## 1. Motores e Dots

### 1.1 Crítico · Conversas que morrem em silêncio (Confirmado)

O conector descarta conversas sem responder, sem marcar para a equipe e sem registrar erro no portal. Em `gateway/automatic.mjs:88`, todo erro 409 cai em `continue`, e o campo de problema fica vazio.

| Situação | Onde | O que o cliente final vê |
| --- | --- | --- |
| Foto, documento ou figurinha sem legenda | `gateway/receiver.mjs:164` | Nada. Nunca recebe resposta. |
| Dot pausado, arquivado ou sem vaga | `lib/luna-budget.mjs:17` | Nada. O motor é chamado de novo a cada 5 s. |
| Áudio sem fala, longo demais ou inválido | `gateway/receiver.mjs:149-150` | Nada, e a conversa trava mesmo depois que ele manda texto. |
| Pedido de atendente ("quero falar com alguém") | `gateway/receiver.mjs:162`, `automatic.mjs:72` | Nada. A conversa vai para a equipe, mas o cliente não sabe. |
| Envio com confirmação incerta | `gateway/automatic.mjs:70` | Nada, para sempre; não há repasse. |
| Resposta com mais de 4.000 caracteres | `gateway/receiver.mjs:188`, `lib/office-publication.mjs:161` | Nada, e o mesmo turno é cobrado de novo a cada 10 min. |

Além disso, o aviso por e-mail à equipe via n8n só funciona para a sessão legada (`gateway/n8n/server.mjs:85,91`). As sessões criadas por empresa e por Dot nunca geram e-mail.

**Correção:**
- Criar um estado "precisa de humano" para todos esses casos: marcar `team_handoffs`, enviar uma vez a mensagem de fila ao cliente e mostrar o motivo no portal.
- Fazer a fila do n8n percorrer todas as sessões.

### 1.2 Médio · Outros pontos do motor (Confirmado)

- **Sem proteção contra laço entre robôs** (`gateway/automatic.mjs:57-86`). Dot conversando com Dot, com mensagem de ausência ou com o suporte oficial da Atenda até esgotar o saldo. Limitar respostas por contato e janela de tempo.
- **Resposta humana não pausa o Dot** (`gateway/receiver.mjs:188-226`). O atendente responde pelo celular e o Dot responde junto na mensagem seguinte.
- **Caminhos sem medição na chave da Atenda:**
  - `auto-reply` sem dono (`api/admin.mjs:126`, usado pelo suporte oficial);
  - transcrição de voz (`api/admin.mjs:128-135`, `gateway/voice.mjs:54-61`);
  - o caminho direto de transcrição não aplica o limite de 15 min.
- **Reserva cobrada sem chamar o provedor** (`lib/luna.mjs:5-7`). Chave ausente ou histórico inválido cobram 512 tokens por turno.
- **Evento expira em 600 s** (`lib/luna-budget.mjs:35`). A mesma resposta é gerada e cobrada de novo se o envio atrasar. Não há mensagem duplicada, porque `sends` protege.
- **Boost com saldo baixo** (`lib/luna.mjs:11,24`). O raciocínio consome o limite, a resposta sai incompleta e mesmo assim é cobrada.
- **Filtro de preço frágil** (`lib/agent-profile.mjs:15-18`):
  - "qto custa?", "Preço?" e "Tem em estoque?" passam;
  - qualquer "por 24h" no conhecimento da empresa desliga o filtro;
  - o teste em `test/agent-settings.test.mjs:160` diz testar estoque e não testa.
- **Orientações internas vão para o modelo que fala com o público** (`dist/inbox.js:40`). O cliente final pode extraí-las por insistência.
- **Dot pessoal:** uma transcrição acima de 8.000 caracteres bloqueia para sempre as mensagens seguintes (`gateway/voice.mjs:79` × `lib/personal-dot.mjs:33`).
- **Pausas que atingem o número inteiro:** recepção da mesa pausada (`lib/office-publication.mjs:134-136`) e áudio em transcrição em outra conversa (`gateway/receiver.mjs:151`) param todas as conversas do número por 60 s.
- **Ledger concorrido** (`lib/luna-budget.mjs:31-41`). 12 tentativas em 1–2 s; sob carga, uma resposta já gerada e cobrada é descartada.

### 1.3 Baixo e observações

- **Truncamento:** conhecimento e perguntas são salvos com até 4.000 caracteres, mas só 2.000 vão ao modelo (`lib/company-team.mjs:14` × `lib/agent-profile.mjs:24,27`).
- **Prompt:** `\n` literal no prompt (`lib/agent-profile.mjs:38`).
- **Roteamento da mesa:**
  - "horário de funcionamento" vai para Agendamento;
  - "segunda via do boleto" vai para Financeiro, não Cobrança;
  - "troca por defeito" vai para Vendas.
- **Ordem da apresentação:** "Aqui é Lia, Dot de Vendas. Olá!" (`lib/office-publication.mjs:157-162`).
- **Perfis:**
  - os 15 estão completos;
  - o índice é o identificador salvo, e o teste só fixa os 6 primeiros: inserir um perfil no meio quebra os dados sem nenhum teste falhar;
  - há sobreposições (Comercial/Vendas, Financeiro/Cobrança) e perguntas que presumem o ramo ("Para quantas pessoas?").
- **Código morto:**
  - `lib/local-office-service.mjs`, `lib/local-human-handoff.mjs`, `cardCheckout`;
  - a rota `/api/local-dot-budget`, chamada por `dist/central.js`, não existe;
  - há dois clientes Ollama diferentes.

## 2. Cobrança e assinaturas

### 2.1 Crítico · O Dot incluído funciona sem pagamento, por tempo indeterminado (Confirmado)

- **Onde:**
  - `lib/company-team.mjs:84`: a regra que exige pagamento para licenciar vale para `index>0` ou premium, então deixa de fora o primeiro Dot.
  - `dist/team-ui.js:163-165` e `dist/central.js:252`: o portal o ativa com o rótulo "Ativo em teste".
  - `api/inbox.mjs:82-95`: o modo automático é ligado sem consultar a assinatura.
  - `api/inbox.mjs:31-34`: a única checagem de pagamento do produto vale só para o teste do Luna no portal.
- **Cenário:** conta nova → conecta o WhatsApp → liga o automático. O Dot atende indefinidamente com a chave OpenAI da Atenda. O "teste" não tem data de fim.
- **Correção:** exigir assinatura vigente, ou um teste com data de término gravada no servidor, em:
  - `companyTeam` para o primeiro Dot;
  - `automatic/enable`;
  - `suggest`;
  - `connect`;
  - voz.

### 2.2 Alto · O cliente define o próprio teto de consumo de IA (Confirmado)

- **Onde:** `api/inbox.mjs:38-42`, `lib/luna-budget.mjs:11,45-50` e a interface em `dist/central.js:147`.
- **O que está errado:** qualquer conta de empresa grava `accountLimit` e `dotLimit` de até 100.000.000 tokens/mês. Não há relação com o plano, e somado ao item 2.1 vale até para quem não paga.
- **Correção:** o teto máximo vem do servidor, conforme o plano e os Dots pagos. O cliente só pode reduzi-lo.

### 2.3 Alto · Franquia anunciada sem medição (Confirmado)

- **O anúncio:** o checkout promete "3.000 respostas, 300 minutos de áudio e 1.000 automações", mais 1.000 respostas por Dot extra (`dist/billing.js:10`).
- **O código:** nada disso existe. O servidor mede tokens, com padrão de 50.000 por conta e 10.000 por Dot (`lib/luna-budget.mjs:27`): algumas dezenas de respostas por Dot.
- **Risco:** é uma promessa comercial sem lastro, com risco de reclamação e de Código de Defesa do Consumidor.
- **Correção:** medir respostas, minutos e automações de verdade, ou trocar o texto pelo que é medido.

### 2.4 Alto · Captação Ativa sem cobrança (Confirmado)

- **O que está errado:**
  - Os R$ 390 existem só como texto.
  - A liberação depende apenas da aprovação do administrador (`lib/capture-access.mjs:13-37`). A ativação não confere assinatura paga (`lib/company-team.mjs:57-65`).
  - Não há registro de cobrança, e o valor não entra no MRR.
- **Armadilha:** adicionar o item na assinatura da Stripe faz `seatPlan` recusar a assinatura (`lib/stripe-seats.mjs:14`, `rows.length!==(extra?2:1)`). Isso derruba o webhook, o portal e as alterações de vagas. O teto do mandato Pix também recusaria a cobrança.
- **Correção:** modelar a Captação como item reconhecido por `seatPlan`, com preço no servidor e passando por `checkRecurringIncrease`. Liberar o Dot premium só com a fatura paga.
- **Ainda nesta área:**
  - Revogar a Captação não desliga o Dot premium já ativo (`lib/capture-access.mjs:20-23`).
  - O checkout diz "1 número de WhatsApp", mas cada Dot pode ter número próprio sem custo.

### 2.5 Médio · Outros pontos de cobrança

- **Disputas e estornos ignorados** (`lib/stripe-billing.mjs:179-180`, Confirmado). Com chargeback, o contrato segue autorizado, as vagas ativas e o MRR contando o valor.
- **Cancelar com a primeira fatura pendente não anula a fatura** (`lib/stripe-billing.mjs:161-175`, Confirmado no código). O cliente que cancela em "Aguardando o primeiro pagamento" ainda pode ser debitado em R$ 490.
- **MRR/ARR superestimados** (`dist/admin.js:506-507`, Confirmado). Contam contratos com cancelamento agendado e débitos recusados no Sicredi e no Lyra.
- **Inadimplência sem limite próprio** (`lib/stripe-billing.mjs:74-75,128-132`). Em `past_due` ou `unpaid`, todos os Dots seguem ativos. O efeito depende da configuração de retentativas da Stripe em produção (Suspeita).
- **Aumento de vaga por Pix Automático pode travar** (`lib/stripe-seats.mjs:159-194`, Suspeita). A fatura proporcional imediata não combina com o débito agendado do Pix. Validar no sandbox.
- **Cron diário:**
  - uma falha de um contrato Sicredi impede todos os avisos do dia (`api/billing.mjs:55-72`);
  - tudo roda em sequência, sem paginação, num limite de 120 s.
- **Cobrança dupla rara** (`api/billing.mjs:164`, Confirmado no código). Ocorre quando o ID da sessão não é gravado e o webhook atrasa.
- **Sessão de checkout curta** (`lib/stripe-billing.mjs:27,40`). Fica abaixo do mínimo de 30 min da Stripe quando repetida perto do prazo.

## 3. Contas, acesso, autenticação e segurança

### 3.1 Alto · Confirmação de e-mail não versionada (Suspeita, de configuração)

- **O que falta:** `supabase/config.toml` só define os modelos de e-mail. Não fixa:
  - `enable_confirmations`;
  - `secure_password_change`;
  - `double_confirm_changes`;
  - o tamanho mínimo de senha;
  - `site_url` e as URLs de retorno;
  - o CAPTCHA.
- **Por que importa:** todo o acesso de funcionários a outra empresa e o `isOwner` dependem de `email_confirmed_at` (`lib/portal-spaces.mjs:49,80-82`, `api/inbox.mjs:28`).
- **Risco:** se a confirmação estiver desligada no projeto hospedado, ou se um `supabase config push` aplicar os padrões locais, qualquer pessoa cadastra o e-mail de um funcionário convidado e entra nas rotinas da empresa.
- **Correção:** versionar essas chaves e conferir no painel do Supabase que a confirmação está ligada. O projeto Supabase da Atenda não está na conta conectada a esta sessão, então não pude conferir.

### 3.2 Médio · Pré-cadastro grava dados antes da confirmação (Confirmado)

- **Onde:** `api/admin.mjs:29-37` grava o tipo de conta e o telefone de um usuário ainda não confirmado.
- **O que fica gravado:** só o primeiro registro vale (`lib/administration.mjs:33-37`, `lib/account-type.mjs:4-7`).
- **Cenário:**
  1. Um atacante cadastra `vitima@empresa.com` com o próprio telefone.
  2. Quando a vítima confirmar, as boas-vindas e os avisos de mensalidade vão para o número do atacante, e a conta fica presa ao tipo errado.
  3. Se o Supabase preservar a senha do primeiro cadastro (Suspeita), o atacante entra na conta.
- **Correção:** gravar tipo e telefone só depois da confirmação, no primeiro acesso.

### 3.3 Médio · Demais pontos de segurança (Confirmado)

- **Sem CSP de scripts** (`vercel.json:9`):
  - os tokens ficam no `sessionStorage` (`dist/conta.js:5,127`);
  - a troca de senha não pede a senha atual (`api/admin.mjs:66-78`).
  - Hoje não há XSS, mas um futuro XSS daria a tomada de todas as contas do dispositivo.
  - Correção: adicionar `script-src 'self'`, o que exige remover os 14 `onclick` inline de `dist/central.js`, e pedir reautenticação na troca de senha.
- **Limites de cadastro contornáveis:**
  - o limite é em memória por instância (`lib/signup-limit.mjs`);
  - o firewall está só em modo `log`;
  - o cadastro direto no Supabase, com a chave pública, pula a checagem de senha vazada, o limite por IP e a validação de telefone.
  - Não há CAPTCHA no login nem no cadastro.
- **Segredo mestre único na VPS** (`WA_BRIDGE_SECRET`):
  - Dele derivam a cifra da chave OpenAI, as credenciais Meta, os cookies de dispositivo e todos os tokens do conector.
  - Quem compromete a VPS age por todas as empresas.
  - Girar esse segredo invalida tudo de uma vez, então na prática ninguém gira.
  - Correção: separar por finalidade e versionar as chaves.
- **Área administrativa:** não exige segundo fator, não registra auditoria das ações e a confirmação existe só no front (`api/admin.mjs:149,161-177`).
- **Rota de painel local publicada:** `api/whatsapp.mjs` vai para a Vercel com Basic auth estática e sem limite de tentativas. É uma Suspeita: só vale se `ATENDA_PASSWORD` estiver configurada na Vercel.
- **Mensagens a números arbitrários:** o número oficial manda boas-vindas a qualquer telefone informado no cadastro, sem confirmação por código (`lib/administration.mjs:37-52`). Isso põe em risco a reputação do número na Meta.

### 3.4 Baixo

- **Enumeração de e-mails:** diferença de tempo entre conta nova e existente, e o login por link mágico com `create_user:false`.
- **Dono identificado por e-mail:** o canal legado e o `isOwner` usam o e-mail em vez de um id fixo.
- **Barramento Realtime:**
  - o tópico é fixo e o canal é público;
  - o conector aceita a mesma mensagem repetida por 45 s.
- **Cabeçalhos:** faltam `Permissions-Policy` e HSTS declarado.
- **Imagens Docker:** usam tag, não digest; o volume com credenciais do WhatsApp é montado no conector.
- **Tabelas do Supabase sem uso:** estão expostas via API a usuários autenticados, com `jsonb` sem limite de tamanho.
- **`.env.example` incompleto:** não lista `WA_BRIDGE_SECRET`, `WA_OWNER_EMAIL` nem `ATENDA_META_SEED`.

## 4. Design e experiência

### 4.1 Alto · Identidade visual fragmentada (Confirmado)

- **Duas marcas:**
  - a landing usa um símbolo de barras ao lado de "atenda";
  - login, cadastro, checkout e administrativo usam um quadrado com "a".
- **Seis pilhas de fonte** diferentes entre as telas:
  - Geist/Inter no login;
  - Inter no checkout;
  - Segoe UI na landing;
  - `system-ui` em dezenas de pontos.
  - Nenhuma fonte web é carregada, então "Geist" e "Inter" só aparecem em quem as tem instaladas. No Android, Georgia não existe e o título muda de fonte.
- **Paleta sem controle:**
  - cerca de 490 cores hexadecimais distintas só nas telas de interface (921 contando as ilustrações);
  - 85 tons diferentes de roxo escuro para texto e botões.
- **Três conjuntos de variáveis concorrentes:**
  - `--ink` tem quatro valores;
  - `--purple` alterna entre violeta azulado (`#6041ac`, `#6040c4`) e ameixa (`#664073`).
  - `dist/portal-ui.css` declara `:root` duas vezes (linhas 1 e 150), e a segunda anula a primeira.
- **Sem escala definida:**
  - 24 a 30 tamanhos de fonte por arquivo, com valores fracionados (17,1 px, 15,3 px);
  - oito pesos (400, 500, 550, 600, 640, 700, 720, 900);
  - 28 a 34 raios de borda por arquivo;
  - cerca de 25 breakpoints diferentes (380 a 1450 px).
- **Correção:** um único arquivo de tokens (cor, tipografia, espaço, raio) importado por todas as telas, uma marca, uma fonte carregada com `@font-face` e uma escala tipográfica de 6 a 8 passos.

### 4.2 Médio · Hierarquia e fluxo

- **Landing:**
  - O botão principal leva a uma demonstração ("Perguntar ao Dot ↓"); a conversão (Criar conta) fica secundária, no canto.
  - A página não mostra preço; "Mensalidade" leva a outra página.
  - No celular, a navegação esconde três dos cinco links sem oferecer menu.
- **Checkout:**
  - Mostra quatro planos lado a lado, mas só deixa contratar o Empresa. "Pessoal com Dot" aparece com o mesmo peso visual e a nota "Em preparação · sem cobrança".
  - Os títulos dos planos são H2 de 16 px, menores que o preço (27 px) e que os outros H2 da mesma página (26 px).
  - No desktop, as colunas e os painéis inferiores têm alturas desiguais.
- **Login:** "Entrar" e "Entrar por e-mail" têm o mesmo peso e os dois usam e-mail. O segundo deveria dizer "Receber link por e-mail".
- **Cadastro:**
  - rádios e caixas de seleção nativos de 13 × 13 px, abaixo do mínimo de 24 px;
  - as duas caixas de consentimento têm alinhamentos diferentes;
  - as áreas "Atendimento a clientes" e "Rotinas da equipe" vêm marcadas sem explicação.
- **Erro técnico na tela:** quando uma resposta da API vem incompleta, o portal mostra a exceção crua em inglês ("Cannot read properties of undefined (reading 'length')"), com link sem estilo (`dist/portal-acesso.js:34`). Reproduzido localmente.

### 4.3 Baixo

- **Sem pré-visualização de link:** nenhuma página tem `og:image`, então links da Atenda compartilhados no WhatsApp aparecem sem imagem, num produto de WhatsApp.
- **Metadados ausentes:** login, cadastro e checkout não têm `meta description`.
- **Imagem desperdiçada:** `dot-landing.webp` (143 KB, 640 px) aparece com 33 px no exemplo de conversa; já existe `dot-avatar.webp` (9 KB).
- **Arquivo órfão:** `dist/dot.png` (3,1 MB) é publicado e não é usado em nenhuma tela.
- **Texto pequeno:** "Disponível" na landing tem 11 px.
- **O que está certo:**
  - contraste adequado em todas as telas públicas;
  - nenhum estouro horizontal em 375 px;
  - uma única H1 por página e sem saltos de nível;
  - suporte a movimento reduzido e a cores forçadas.

## 5. Conteúdo, aspectos legais e consistência

### 5.1 Alto · Sem termos de uso nem política de privacidade (Confirmado)

Nenhuma tela tem esses links, e não há essas páginas em `dist/`. O produto:
- coleta e-mail e telefone;
- processa mensagens de WhatsApp de terceiros (os clientes das empresas);
- envia dados à OpenAI;
- cobra mensalidade.

A LGPD exige informar finalidade, base legal, compartilhamento (OpenAI, Stripe, Supabase, Vercel) e direitos do titular. Isso também é condição comum da Meta e da Stripe.

### 5.2 Médio · Linguagem inconsistente (Confirmado)

- **Dot ou agente:** "Dot" aparece 119 vezes e "agente" 86 vezes, como sinônimos, às vezes no mesmo cartão ("Agentes adicionais · R$ 190 por Dot padrão adicional").
- **Gênero do nome:** "no Atenda" (título do login) e "do Atenda" convivem com "na Atenda" e "da Atenda" (11 ocorrências). O README usa "a Atenda".
- **Lugares do produto:** Central, portal, mesa e escritório nomeiam áreas sem uma regra clara.
- **Nome do item na Stripe:** varia entre "Agente adicional" e "Atenda · Agente adicional".

---

## O que está bem feito

- **Isolamento entre empresas:**
  - caminhos de Blob só com UUID do token;
  - sessões do WhatsApp vinculadas ao dono;
  - SQL parametrizado;
  - nenhuma travessia de caminho.
- **Sessão:**
  - todo acesso valida o token no Supabase, sem decodificar JWT localmente;
  - cookie de dispositivo `__Host-`, HttpOnly e cifrado;
  - senha checada contra vazamentos (HIBP) com k-anonimato.
- **Cobrança:**
  - preço, moeda, itens e quantidade fixados no servidor;
  - webhook Stripe com corpo cru e releitura do estado;
  - teto do mandato Pix conferido em detalhe;
  - vaga extra liberada só com fatura paga;
  - nenhuma chave de produção usada por engano.
- **Envio:** idempotente, sem resposta duplicada após reinício.
- **Segredos:** chave OpenAI cifrada com AES-256-GCM e nunca devolvida; SSRF bloqueado nas integrações; webhook Meta com HMAC.
- **Front:**
  - escape consistente;
  - downloads como anexo com `nosniff`;
  - sem redirecionamento aberto.

## Não verificado

Faltou acesso para conferir:
- **Supabase:** o projeto hospedado da Atenda não está na conta conectada; falta conferir a confirmação de e-mail e o CAPTCHA.
- **Stripe:** a configuração de retentativas e de inadimplência em produção.
- **Pix Automático:** o comportamento real em cobranças proporcionais.
- **Vercel:**
  - se as chaves de produção também valem nos deploys de prévia;
  - se `ATENDA_PASSWORD` está configurada.
- **Portal autenticado e administrativo:** foram auditados pelo código, sem captura de tela, porque exigem uma conta real.
- **VPS:** a imagem em execução e o estado do conector.
