# Leads Unidas → AutoDrive

Painel da extensão dentro do CRM da Unidas Seminovos (`vendaseminovos.unidas.com.br`).

## O que faz

Na **ficha do lead** (`/crm/lead/<código>`):

1. Lê a ficha (cliente, celular, e-mail, mídia, veículo, valor anunciado, etapa, selo "Vendido", responsável, loja) e cria/atualiza o lead no AutoDrive (`source = UNIDAS`, `metadata.unidasLeadId`).
2. Sugere o modelo de mensagem: carro vendido → "Carro já vendido"; lead sem contato → "Primeiro contato"; com tarefa pendente → o modelo indicado pela cadência.
3. **Abrir no WhatsApp**: foca (ou abre) o WhatsApp Web e abre a conversa do cliente com o texto já no campo. **Não envia**: quem aperta Enter é você.
4. **Registrar contato**: grava a interação no AutoDrive, conclui as tarefas pendentes do lead, cria a próxima tarefa da cadência e devolve o resumo.
5. **Colar no CRM**: coloca o resumo na caixa de observação que estiver aberta na Unidas ("Realizar Agendamento" ou "Adicionar Comentário"). Não salva nada na Unidas: você confere e salva.

Na tela **Gerenciar Leads**, depois de escolher o período e clicar em **Filtrar** na Unidas, o painel mostra **Importar os N leads da lista**. A extensão percorre as páginas da tabela e envia todos de uma vez: código, cliente, celular, mídia, situação e loja. Veículo e valor entram quando você abre a ficha, e a importação pela lista nunca apaga o que a ficha já trouxe.

Nas **outras telas do CRM** (board, Gerenciar Leads...): mostra a agenda dos próximos contatos, com os atrasados em destaque. Ela se atualiza a cada 5 minutos.

## Cadência (sem resposta)

| Tentativa | Próximo contato |
|---|---|
| 1ª | +2 horas |
| 2ª | D+1, 10h |
| 3ª | D+3, 10h |
| 4ª | D+7, 10h (última tentativa) |
| 5ª | Fim: lead vai para Reciclado (Stand By) |

Outros resultados: conversou → D+1 às 10h; proposta → D+1 às 11h; visita → lembrete às 9h do dia da visita (ou 1h antes, se for hoje); sem interesse → Perdido.
Horário comercial: seg–sáb, 9h–18h (São Paulo). Fora disso, o contato passa para o próximo horário de abertura.

## Configuração (uma vez)

1. Gere o token do tenant **autodrive**, na pasta do AutoDrive:
   `node scripts/autoconf-token.js --novo --tenant=<slug-do-tenant-autodrive>`
2. Popup da extensão → **Leads Unidas**: cole o token, seu e-mail de login no AutoDrive (os leads ficam atribuídos a você), seu nome e a loja que aparecem nas mensagens. Clique em **Salvar**.
3. Em `chrome://extensions`, recarregue a extensão e dê F5 no CRM da Unidas e no WhatsApp Web.

## API (AutoDrive)

Todas usam o header `x-autoconf-token`.

- `POST /api/integrations/unidas/lead`: `{ lead, sellerEmail? }` → lead + tarefas + últimas interações + modelos
- `POST /api/integrations/unidas/leads`: `{ leads: [...], sellerEmail? }` → importação em lote (até 300 por vez)
- `POST /api/integrations/unidas/contact`: `{ unidasId, result, templateId?, message?, observacao?, visitaEm?, vendedor? }` → `{ record, next }`
- `GET /api/integrations/unidas/agenda`: tarefas pendentes dos leads da Unidas

Os modelos podem ser trocados por tenant no `SystemSetting` `t:<tenantId>:unidas_templates` (JSON: `[{ id, title, when, body }]`). As variáveis são `{nome}`, `{veiculo}`, `{preco}`, `{vendedor}`, `{loja}`, `{visita}` e `{saudacao}`.

## Colocar leads atrasados em dia (0.38.0)

Botão **"Colocar leads atrasados em dia"** no painel da Ficha Única (telas Gerenciar Leads e demais telas do CRM) e no popup → Leads Unidas.

1. A extensão liga o filtro **Atrasados** na aba fixa da Ficha Única e lê todos os leads.
2. Em cada lead: se houver ação pendente, dá 👎 com a observação "Insucesso"; depois **Realizar Agendamento** → Ligação, **amanhã às 20:00**, "Eu sou o responsável", descrição **"Lead em tratamento, nova tentativa realizada"** → Agendar → SIM.
3. Cada lead resolvido entra na lista **Acompanhar** (extensão e AutoDrive: card amarelo na tela Leads e aviso na ficha do lead).
4. Depois de falar com o cliente, clique em **Feito** (na extensão ou no AutoDrive): sai da lista nos dois e fica uma nota no histórico do lead. O Feito não mexe na Ficha Única.

Roda em segundo plano (pode fechar o popup); espera a importação automática terminar antes de começar. Leva cerca de 30 a 60 s por lead. Depois de cada passada relê os atrasados e trata os que faltaram (até 4 passadas).

## Lead perdido no AutoDrive → finaliza na Ficha Única (0.39.0)

Marcar um lead da Unidas como **perdido / desqualificado / reciclado** no AutoDrive entra na fila. Na rodada seguinte a extensão:
1. dá 👎 "Insucesso" no agendamento pendente (se houver);
2. Realizar Agendamento → **Resultado da Negociação → Motivos** (de-para abaixo) → **Enviar para fila de Resgate**;
3. escreve o motivo na janela (sem citar o sistema) e clica em **CONFIRMAR**; confere que o lead ficou "Resgate".

De-para: Sem resposta → Cliente parou de responder · Preço/Avaliação da troca/Financiamento/Entrada → Condição de pagamento não atende · Veículo vendido/indisponível → Estoque não atende · Número inválido → Telefone não existe · Teste/spam → Anúncio Falso · Reciclado/Compra futura → Vou fazer contato futuro · demais → Cliente parou de responder.

A importação não reabre no AutoDrive um lead encerrado lá; etapa "…Resgate" na Unidas = perdido.

## Busca automática a cada 10 min + aviso de lead atrasado (0.59.0)

Com **"Importar automaticamente"** ligado (popup → Leads Unidas), a extensão faz uma rodada **a cada 10 minutos, das 7h às 21h** (relógio do PC). Fora desse horário não mexe na Ficha Única; o botão "Importar agora" continua funcionando a qualquer hora.

Em cada rodada, depois de importar os leads, ela liga o filtro **Atrasados** na aba fixa (só pesquisa, não altera nada) e manda a lista para `POST /api/integrations/unidas/atrasados`. O AutoDrive compara com a rodada anterior e, para **cada lead que ficou atrasado desde a última leitura**, manda mensagem para o vendedor (o e-mail salvo no popup): sino do AutoDrive, app, push e WhatsApp — "Chegou um novo lead atrasado: <cliente>…", com link para a ficha do lead. Mais de 5 novos de uma vez viram um aviso só, com o total. Um lead que continua atrasado não é avisado de novo; se sair da lista e voltar a atrasar, avisa outra vez.

O "sinal de vida" agora considera PARADO depois de 30 min sem rodada no expediente.

## Cobrança até atender (AutoDrive, sem mudar a extensão)

Lead novo da Unidas → aviso **"Chegou novo lead: atenda agora"** (sino do site, app e push).
Se ele continuar sem atendimento, o AutoDrive avisa de novo: **"Lead atrasado há 10 minutos"**, 30 min, 45 min, 1 hora, 1 hora e meia e, depois, a cada 30 min (até 8 h). Só das 7h às 21h.
Para de avisar quando o lead é atendido: contato registrado no AutoDrive ou etapa da Ficha Única saiu de "Aguardando contato".
O tempo conta de quando o lead entrou no AutoDrive (a rodada é a cada 10 min). Roda no cron a cada 5 min e no fim de cada rodada da extensão.

## Modelos das 7 tentativas + finalização com resumo humano (0.60.0)

**Modelos de mensagem** (painel na ficha do lead → "Modelo"): 1ª tentativa (primeiro contato), 2ª (+2 h), 3ª (D+1), 4ª (D+2, visita), 5ª (D+3, simulação), 6ª (D+5, opções parecidas) e Última tentativa (D+7), além de carro vendido, qualificação, visita, pós-visita, negociação e pós-venda. Todos usam o primeiro nome do cliente e o carro que ele procura e terminam com uma pergunta. A cadência do AutoDrive segue as 7 tentativas e o painel já sugere a próxima.

**Finalizar o lead (não deu certo)**: em vez de escolher o motivo da Unidas direto, o vendedor escolhe **o que aconteceu** (vai comprar depois, só pesquisando, precisa vender o carro dele, desistiu, já comprou outro, parou de responder, nunca respondeu, telefone errado, lead falso, quer outro modelo, carro vendido, loja longe, preço alto, entrada/parcela, financiamento negado, avaliação da troca, frota/empresa, frota que é varejo, não atendi a tempo). Isso escolhe o **motivo da Ficha Única** (os 8 de Resgate + "Insucesso RAC - Venda FLEET" e "Insucesso FLEET - Venda RAC") e escreve o **resumo em primeira pessoa**, com o carro e as tentativas, que dá para editar antes de lançar. A lista e os textos ficam em `src/lib/integrations/unidas-finalizacao-core.ts` (o AutoDrive manda para a extensão). Lead perdido no AutoDrive usa os mesmos resumos.

O texto do "Colar no CRM" e a descrição do novo agendamento também passaram a ser escritos como o vendedor escreveria ("Mandei mensagem no WhatsApp (3ª tentativa) e aguardo o retorno… Ele procura o Onix…").

## Painel vira bolinha lateral (0.60.2)

Na Ficha Única o painel do AutoDrive fica escondido: aparece só uma **bolinha "AD"** (começa no meio da lateral direita; **arraste** para onde quiser — a posição fica guardada e o painel abre do lado com mais espaço, 0.60.3). Clique nela (ou no × do painel) para mostrar/ocultar; a escolha fica guardada. O selo da bolinha mostra o número (ex.: leads para importar) ou um ponto vermelho/verde quando o lead está atrasado/em dia — passe o mouse para ver o texto completo.

## Resultado do contato com mais opções (0.61.0)

O campo **Resultado do contato** virou uma lista em grupos, com a fala de quem atende:
- **Mandei mensagem (follow-up):** 1ª mensagem, 2ª a 6ª tentativa e última tentativa (7ª). O resultado acompanha o modelo escolhido e conta a tentativa marcada (não só o histórico).
- **Liguei:** não atendeu · ligação não completou (caixa postal, ocupado, caiu). Os dois contam como tentativa e seguem a cadência.
- **Falei com o cliente:** conversei · pediu para eu chamar outro dia (retoma em 2 dias, modelo "Retomar") · marcamos visita · mandei a proposta.
- **Encerrar o atendimento:** pediu para não receber mais contato · já comprou na Unidas · já comprou em outra loja · número errado · outro motivo. Cada um já escolhe a situação, o motivo da Ficha Única e o resumo (editável) e finaliza lá.

Os textos que vão para a Ficha Única ("Colar no CRM", descrição do agendamento e resumo de finalização) são escritos em primeira pessoa, como o vendedor escreveria.

## Encerrar o atendimento: todos os motivos (0.62.0)

No **Resultado do contato**, os desfechos de encerramento ficam em grupos ("Encerrar · …"), no padrão dos CRMs de concessionária:
- **Crédito e financiamento:** ficha recusada pelo banco · restrição no nome/score baixo · entrada insuficiente · parcela alta e não quis um carro mais em conta · entrada e parcela não couberam · taxa de juros alta · não comprovou renda/documentos.
- **Preço e troca:** preço alto · desconto que não deu para dar · avaliação da troca baixa · carro da troca não aceito (leilão, sinistro, estado).
- **Já comprou:** na Unidas (outro atendimento) · em outra loja · de particular · decidiu por 0 km.
- **O carro:** vendido e similares não serviram · quer outro modelo/ano/km · viu e não gostou · loja longe.
- **Ainda não é a hora:** vai comprar depois · só pesquisando · precisa vender o dele antes · vai decidir com a família · desistiu.
- **Contato:** parou de responder · nunca respondeu · pediu para não receber mais contato · número errado · lead falso.
- **Outros:** frota/empresa · frota que é varejo · não consegui atender a tempo.

Cada um escolhe o motivo da Ficha Única (dá para trocar) e escreve o resumo em primeira pessoa (dá para editar). No AutoDrive o lead fica perdido com esse motivo.

## Fichas de Venda → negociações no AutoDrive (0.63.0)

- **Quando:** 1x ao dia, depois das 8h (o alarme confere de hora em hora; se falhar ou a Ficha Única pedir login, tenta de novo na hora seguinte). Botão **Importar fichas de venda agora** no popup (Leads Unidas).
- **O que lê:** a lista "Minhas Fichas" de **VAUT** e de **VAUF** (filtro Unidade + Filtrar, 100 por página) e abre as fichas novas, as que mudaram de situação e as que ainda não terminaram. Cancelada / Reprovada / CRV Entregue não são relidas.
- **Como lê:** pela tela (a API da Unidas exige o token da sessão, que não é lido). O número do cartão é mascarado antes de sair do navegador.
- **No AutoDrive:** cada ficha vira uma negociação `UNIDAS-<código>` (origem UNIDAS) no vendedor do e-mail salvo (senão pelo nome da ficha), com:
  - veículo vendido (placa, modelo, cor, ano, km, valor) e troca (placa, modelo, parceiro/CNPJ);
  - pagamentos (Pix, cartão com nº de parcelas e autorização, financiamento com banco, taxa de retorno e seguro prestamista, despachante);
  - serviços: Despachante (valor), Garantia Estendida (a Ficha Única não mostra o valor), Cotação Seguro Auto e Seguro Prestamista — com "pago pelo cliente" ou "gratuito";
  - chamada, cupom de desconto, NFs e etapas com data;
  - situação → status (Aprovada/Emissão NF/CRV/Transferência = Aprovada; CRV Entregue = Finalizada; Cancelada; Reprovada).
- **Não** gera comissão (regras serão cadastradas depois) e **não** gera lançamento financeiro (o dinheiro é da Unidas).
- **Lead:** liga ao lead UNIDAS do cliente (celular → e-mail → nome): lead vira Convertido, ganha o cliente e uma nota na linha do tempo; ficha cancelada não desfaz a conversão de outra ficha viva.

## Lead criado no AutoDrive → Ficha Única (0.70.0)

Quando **o vendedor da extensão** (e-mail salvo no popup) cadastra um lead no AutoDrive com **celular**, ele entra numa fila (`metadata.unidasCriar`). Na rodada seguinte (a cada 10 min, 7h–21h) a extensão abre **Adicionar Leads → Cadastrar Lead** e digita o celular:
- a Unidas avisa **"Já existe um lead com esse celular"** → clica **SIM**, pega o código pela URL (`/crm/editar-lead/<código>`) e o AutoDrive acrescenta as informações como **comentário** nesse lead (não troca nada do que já existe);
- não existe → preenche Nome, E-mail, CPF, **Mídia** (pela origem do lead; padrão "Loja Vendedor"), **Estado/Município** (do cadastro do cliente; padrão SP/Osasco), **Tipo Lead** (Telefone; Presencial para cliente na loja/feirão), Forma de pagamento, Observações (carro de interesse, troca, observação), "Quero financiar"/"troca" → **Salvar**. Se a tela não mostrar o código, confere pelo celular.

Com o código, o lead vira lead **UNIDAS** no AutoDrive (a origem anterior fica em `metadata.origemAntesDaUnidas`) e tudo o que for feito depois segue pela fila de sempre (o que foi feito antes do vínculo espera e vai junto). Não recebe a cobrança de "lead novo". Depois de 5 falhas o vendedor é avisado para cadastrar à mão.

API: `GET /api/integrations/unidas/criar` (pedidos) e `POST /api/integrations/unidas/criar` `{ leadId, ok, unidasId?, existia?, erro? }`.


## Em dia automático (0.71.0)

Todo dia, a partir das **20:30** do PC, a extensão faz sozinha o mesmo que o botão "Colocar leads atrasados em dia": 👎 "Insucesso" na ação vencida, Ligação para amanhã às 20:00 e o lead entra na lista "Acompanhar". Durante o dia os atrasados só são avisados, para você ligar. Se a Ficha Única estiver deslogada ou der erro, tenta de novo a cada 10 min até as 23h. Precisa do Chrome aberto no PC. Liga/desliga no popup → Leads Unidas.

## Mensagens por etapa e login em segundo plano (0.74.0)

- **Sequência:** 1ª mensagem (primeiro contato) → 2ª … 6ª → última (7ª) → encerrar. A etapa só avança quando a mensagem é registrada: o botão **Enviar Nª mensagem** (ficha e lista "Acompanhar") abre o WhatsApp com o texto da etapa **e registra**. Ligação sem resposta, "colocar em dia" e releitura da ficha não avançam. Clique repetido na mesma mensagem em menos de 12 h não conta.
- **Depois da 7ª:** o cliente tem 2 dias para responder; aí a etapa vira **Encerrar**, com "Nunca respondeu" já escolhido.
- **Cliente conversou / pediu depois / visita / proposta:** o texto segue o momento da conversa. Se ele parar de responder, volta da próxima mensagem ainda não enviada.
- **Carro vendido:** avisa → opções parecidas → última → encerrar.
- **Leads antigos:** a etapa sai do histórico (só mensagens registradas contam).
- Regras em `src/lib/integrations/unidas-etapas-core.ts`; estado em `metadata.whatsappEnviadas`.
- **Login:** a extensão não clica mais em "Login conta Microsoft" enquanto a Ficha Única conclui a entrada, e destrava a troca de tela da Microsoft em aba de segundo plano. "Colocar em dia" e "Fichas de venda" também entram sozinhos.
