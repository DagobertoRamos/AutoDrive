# Anunciar carro na OLX — mapeamento do fluxo (para a futura função da extensão)

Mapeado em 07/12/2026 no Chrome, conta OLX do Dagoberto (já logada), com o
Fiat Pulse branco 2026 da pasta `Anúncios OLX\09 pulse branca 2026`.
Nada foi implementado ainda; isto é a especificação para implementar.

## ⚠️ Pontos críticos (ler antes de implementar)

1. **O anúncio é criado ao clicar em "Continuar" na tela de PREÇO**, não no botão
   "Finalizar anúncio". Depois do preço a OLX já redireciona para
   `https://adquirir.olx.com.br/destaques?action=insert&legacyAdId=<ID>&referral=AI`
   e o anúncio já aparece em *Meus anúncios → Publicados*. Ou seja: o "último
   clique" real é o Continuar do preço. Se a extensão tiver um modo "preencher e
   parar para revisão", ela precisa parar **na tela de preço**, antes desse Continuar.
2. **Tela de destaques (paga)**: regra do Dagoberto = **sempre "Anunciar sem
   destacar" (R$ 0,00)**, nunca plano pago. Selecionar o 1º card e clicar
   "Finalizar anúncio".
3. **Cota de anúncios grátis**: ao finalizar, a OLX avisou *"Esse foi seu último
   anúncio do período. O próximo anúncio na categoria Carros, vans e utilitários
   estará disponível a partir de 05/06/2027."* A conta pessoal só tem anúncios
   grátis limitados por período; para anunciar em volume é preciso plano
   profissional (botão "Conhecer os Planos Profissionais"). A extensão deve
   detectar esse aviso / bloqueio e avisar o usuário.
4. Telefone/WhatsApp na descrição: removido por precaução (regras de conteúdo da
   OLX costumam barrar contato no texto). O contato é pelo chat da OLX.

## Visão geral

- URL de início: `https://www2.olx.com.br/desapega` (SPA; a URL não muda entre
  as telas até o redirecionamento para `adquirir.olx.com.br`).
- Componentes do design system "olx-core": selects customizados (sem `<select>`),
  chips (`button.olx-core-chip`), radios reais (`input[type=radio]`).
- Botão de avançar em quase todas as telas: `button.olx-core-button--primary`
  com texto **"Continuar"** (fica `disabled` até a tela estar válida).
  Botão "Voltar": `button.olx-core-button--link`.
- Clique via JS (`el.click()`) funcionou em todos os selects, chips e toggles.
  Para inputs de texto: digitar com teclado OU setter nativo + evento `input`
  (testado no textarea da descrição, funcionou — contador atualizou e o
  Continuar habilitou).

Helper de setter (React):

```js
function setValue(el, v) {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
```

Helper de select customizado (testado):

```js
async function pick(id, texto) {
  const cb = document.getElementById(id);            // div[role=combobox]
  if (cb.getAttribute('aria-expanded') !== 'true') cb.click();
  await sleep(400);
  const opt = [...document.querySelectorAll('[role=option]')]
    .filter(o => o.offsetParent)                      // só as visíveis (lista aberta)
    .find(o => o.textContent.trim() === texto);
  opt.click();
  await sleep(400);
  return cb.textContent.trim();                       // valor exibido
}
```

## Passo a passo

### 0. Categoria
- Tela "O que você gostaria de anunciar hoje?"
- Botão `aria-label="Selecionar categoria Automóveis, Peças e Acessórios"`.
- Abre um dialog; clicar no `div.subcategory-item` com texto
  **"Carros, vans e utilitários"** (outras: Motos, Ônibus, Caminhões, Barcos e
  aeronaves, Autopeças).

### 1. Intro "Etapa 1 de 2"
- Botão **"Entendi, vamos começar"**.

### 2. Placa
- 7 inputs `#digit-0` … `#digit-6` (`maxlength=1`, `aria-label="Dígito N da placa"`).
  Focar `#digit-0` e digitar a placa inteira: o foco avança sozinho.
- A placa não aparece no anúncio; serve para identificar o veículo.
- Continuar → modal **"Encontramos seu veículo. Selecione e confirme a versão."**
  - Card `button.model-card` (com radio dentro), ex.: "Fiat Pulse Drive 1.3 8V Flex Aut. 2026".
  - Confirmar: `#models-modal-confirm-button` ("Continuar").
  - Alternativa: "Não tem minha versão" (fluxo manual marca/modelo/versão — não mapeado).
- APIs que a página usa (catálogo OLX, GET, úteis para validar versão):
  - `https://valet.olx.com.br/api/v1/ad-insertion/brands?include=logo&logoSize=48&groupBrands=car&hasCar=true`
  - `https://valet.olx.com.br/api/v1/ad-insertion/brands/{marca}/CARRO/models?hasVariants=true&onlyUnhidden=true`
  - `https://valet.olx.com.br/api/v1/model/years?brandLegacyCode=25&modelLegacyCode=39&vehicleType=CARRO`
  - `https://valet.olx.com.br/api/v1/variants?brandLegacyCode=25&modelLegacyCode=39&year=2026&vehicleType=CARRO&...`
  (Fiat = 25, Pulse = 39.)

### 3. "Últimos detalhes técnicos" (opcional)
Selects customizados (`div[role=combobox]` com `id`). Vários vêm
pré-preenchidos pela placa (no teste: Câmbio, Combustível, Potência, Cor).

| id | Rótulo | Opções |
|---|---|---|
| `cartype` | Tipo de veículo | Buggy, Caminhão Leve, Conversível, Coupé, Hatch, Perua, Pick-up, Sedã, SUV, Van/Utilitário |
| `gearbox` | Câmbio | Manual, Automático, Semi-Automático, Automatizado |
| `doors` | Portas | 2 portas, 4 portas, 3 portas |
| `fuel` | Combustível | Gasolina, Álcool, Flex, Diesel, Híbrido, Elétrico |
| `car_steering` | Direção | Hidráulica, Elétrica, Mecânica, Eletro-hidráulica |
| `motorpower` | Potência do motor | 1.0, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0 - 2.9, 3.0 - 3.9, 4.0 ou mais |
| `carcolor` | Cor | Amarelo, Azul, Branco, Cinza, Laranja, Prata, Preto, Verde, Vermelho, Outra |

Preencher só os vazios ("Selecionar"); respeitar os que a placa trouxe.

### 4. Quilometragem
- Input `#mileage` (`inputmode=numeric`, placeholder "0"). Digitar só números
  (ex.: `56749` → exibe "56.749"). Continuar só habilita com valor.
- Aparece um aviso "N possíveis compradores…" (fechável, irrelevante).

### 5. Itens de série
- Chips `button.olx-core-chip`; estado em **`data-selected="true|false"`**
  (clique alterna). Nenhum veio pré-marcado no teste, apesar do texto dizer que
  a placa identificou alguns.
- Grupos e textos exatos:
  - Segurança e Proteção: Airbag, Alarme, Camera de ré, Sensor de ré, Blindado
  - Conforto e Conveniência: Ar Condicionado, Teto Solar, Bancos de Couro, Trava elétrica, Vidro elétrico
  - Tecnologia e Conectividade: Conexão USB, Volante multifuncional, Interface Bluetooth, Som, Computador de bordo, Navegador GPS
  - Desempenho e Outros: Controle automático de velocidade, Tração 4x4, Rodas de liga leve, Com Kit GNV

### 6. "Quer adicionar mais detalhes?" (opcional)
- Estado financeiro: radios `input#1` (Veículo quitado) / `input#2` (Veículo em financiamento).
- Chips (mesmo padrão `data-selected`):
  - Documentação e regularização: IPVA pago, Com multas, Veículo de leilão
  - Conservação e garantia: Único dono, Com chave reserva, Com manual, Com garantia de fábrica, Revisões feitas em concessionária

### 7. Intro "Etapa 2 de 2"
- Botão **"Combinado, vamos continuar"**.

### 8. Fotos
- `input#lastStepImageInput` (`type=file`, `multiple`,
  `accept=".jpg, .jpeg, .gif, .png, .heic, .webp"`, `aria-label="Adicionar fotos"`).
- Máximo **20 fotos**. A 1ª vira "Foto de capa" (ordem = ordem dos arquivos).
- Upload imediato: cada arquivo vira `https://img.olx.com.br/images/..../<id>.jpg`.
- Cada miniatura tem `button.image-item-button` (`aria-label="Mostrar opções de imagem"`) — menu de opções (não aberto no teste).
- No teste: 18 PNGs de ~3 MB convertidos para JPEG q88 (~400 KB cada) antes do
  envio; subiram em poucos segundos. Para a extensão: montar `DataTransfer` com
  os `File`s e disparar `change` no input.

### 9. Vídeo (opcional, novo)
- `input[type=file][aria-label="Enviar vídeo"]`, `accept="video/mp4,video/quicktime,video/webm"`, máx. 1min30s.
- Pular: Continuar direto.

### 10. Descrição
- `textarea#body-text-area`, limite **6000** caracteres (contador "N/6000").
- Botão "Gerar descrição automática" (IA da OLX) — não usar.
- **Não há campo de título**: a OLX gera o título com a versão da placa
  (ficou "Fiat Pulse Drive 1.3 8V Flex Aut. 2026").

### 11. CEP
- `input#zipcode` (placeholder `00000-000`). Vem pré-preenchido com o CEP da
  conta (no teste 06090-010 → "Centro, Osasco - SP"). Para usar o CEP por carro
  (ex. LEGENDA-OLX.txt), limpar e digitar; esperar o bairro/cidade aparecer.

### 12. Preço — ⚠️ o Continuar daqui PUBLICA
- Título "Qual preço de seu Pulse?". Três sugestões em `input[type=radio]`
  (value = preço, ex. 89440 "imbatível", 94150 "ideal" pré-marcado, 99100 "médio").
- **"Inserir preço manual"** (botão `olx-core-button--neutral`) → aparece um 4º
  radio (value vazio) e `input#price` (`inputmode=numeric`). Digitar só números
  (`93556` → "93.556").
- Mostra o valor FIPE (no teste R$ 97.130).
- Toggle "Aceita troca": `input#toggle-switch-label-exchange` (`name=exchange`, checkbox).
- Continuar → **anúncio criado** e redireciona para a tela de destaques.

### 13. Destaques (adquirir.olx.com.br/destaques?action=insert&legacyAdId=…)
- Cards com radios: Anunciar sem destacar (R$ 0,00) | Destaque Prata | Destaque Ouro | Destaque Diamante (pagos).
- **Regra: marcar "Anunciar sem destacar"** (1º radio) e clicar **"Finalizar anúncio"**.
- Modal final: "Anúncio enviado com sucesso! Estamos processando…" + aviso de
  cota (ver ponto crítico 3) + botões "Conhecer os Planos Profissionais" /
  "Acessar meus anúncios".
- `legacyAdId` da URL = id do anúncio (guardar no sistema para editar/pausar depois).

## Conferência
- Meus anúncios: `https://conta.olx.com.br/anuncios/publicados`
  (abas Publicados / Vendidos / Aguardando Publicação / Acima do Limite / Inativos / Expirados).
  Cada item tem Editar, Já vendi, Excluir.

## Dados usados no teste (Pulse 09)
- Placa TEN9B52 → OLX encontrou "Fiat Pulse Drive 1.3 8V Flex Aut. 2026".
- KM 56.749 (lido do painel na foto `18_quadro_instrumentos`; a pasta 09 não tem LEGENDA-OLX.txt).
- Tipo SUV, 4 portas, direção elétrica; câmbio/combustível/motor/cor vieram da placa.
- Itens: Airbag, Ar Condicionado, Trava elétrica, Vidro elétrico, Conexão USB,
  Volante multifuncional, Interface Bluetooth, Som, Computador de bordo, Rodas de liga leve; IPVA pago.
- 18 fotos tratadas; descrição do `DESCRICAO_OLX.txt` (sem o WhatsApp, + KM).
- Preço manual R$ 93.556, aceita troca; CEP da conta (Osasco); sem destaque.
- Anúncio id 1833221578.

## Implementação (0.65.0)

- Popup → **Abrir Robô OLX** abre `olx.html` (painel). Escolha a pasta
  **Anúncios OLX**: uma subpasta por carro; fotos da subpasta `fotos tratadas…`
  mais recente (até 20, em ordem de nome, convertidas para JPEG ≤1920 px q0,88);
  descrição de `DESCRICAO_OLX.txt` ou do bloco DESCRIÇÃO do `LEGENDA-OLX.txt`
  (linhas com WhatsApp/telefone e "Observação:" são removidas); KM/preço do
  `LEGENDA-OLX.txt` quando houver. Placa, KM, preço e CEP são editáveis e ficam
  salvos em `chrome.storage.local` (`olxCarros`), junto com "publicado" + id.
- CEP: 30 CEPs da região (Osasco 9, Carapicuíba 5, Barueri 5, Cotia 4, Itapevi 3,
  Santana de Parnaíba 2, Jandira 2), distribuídos em sequência.
- `olx-robo.js` é injetado na aba `www2.olx.com.br/desapega` e reconhece a tela
  pela própria página (não por ordem fixa). Avisos como "Adicione mais fotos"
  (menos de 6) são fechados com "Continuar sem adicionar"; telas "(opcional)",
  como a de vídeo, são puladas.
- Modo revisão (padrão): para no preço; quando você clica Continuar, o painel
  detecta `adquirir.olx.com.br/destaques`, marca "Anunciar sem destacar",
  finaliza e segue. "Publicar direto" clica sozinho. Aviso de cota/limite para a fila.
- Testado em 10/12/2026 (Pulse TEN9B52) da categoria até o preço, sem publicar.
  Achados: "Aceita Trocas" agora é checkbox `input[name=exchange]`; o preço
  aparece grande com lápis, mas `#price` funciona; a tela "Combinado, vamos
  continuar" não apareceu. Tela de destaques ainda não exercitada pelo robô.

## Cockpit OLX + rodízio de CEP (0.68.0, 11/12/2026)

`olx.html` virou um cockpit (menu lateral): Visão geral, Anúncios, Modelos,
Regiões e CEPs, Leads, Rodízio de CEP e Publicar carros (o robô de antes).
Arquivos: `olx-core.js` (regras, lista de CEPs, compartilhado), `olx-rodizio.js`
(service worker), `olx-cockpit.js` + `olx.css` (telas).

**Plano (confirmado na OLX em 11/12/2026):** `SUBSCRIPTION_VEHICLES_30`, ativo
desde 10/12/2026, renovação **10/01/2027** — o ciclo vira todo **dia 10**, não dia 05.
O cockpit lê as datas do próprio `account_plan` (lastRenewDate/nextRenewDate).

**Fontes (sessão logada, sem chave de API):**
- `apigw.olx.com.br/mydata/v1/data?status=published&page=N&page_size=50&hv=1` →
  anúncios (listId, adId, vehicleTag, zipcode, phone_hidden, list_time, price…) +
  `account_plan` (cota, renovação) + `products_balances` (Destaque Ouro).
- `zelador.olx.com.br/v2/performance/performance-by-ad-container?page=N&field=visits&sort=DESC&startDate=D&endDate=D`
  → por anúncio/dia: visits, chat, phone, whatsapp, email, autosFinancing, bump (20 por página).
- `zelador.olx.com.br/performance/leads?page=N&pageSize=100&startDate&endDate&sortBy=NEW_HOT_LEADS`
  → leads com placa, origem, data, temperatura.
- `busca-cep.olx.com.br/cep/<cep>` → bairro/cidade (sem login).

**Edição (troca de CEP):** `apigw.olx.com.br/mydata/v1/data/edit?listId=X&o=myads-edit`
redireciona para `www2.olx.com.br/desapega?a=<adId>&l=<listId>&o=myads-edit`
(formulário único). `#zipcode` → aguarda a OLX achar o bairro → telefone oculto
(`#toggle-switch-label-phone_hidden`) → `#ad_insertion_submit_button` ("Editar
anúncio") → `adquirir.olx.com.br/destaques?action=edition` → "Continuar sem
destacar" → "Finalizar edição" → "Anúncio editado com sucesso!". O anúncio segue
publicado (testado no Polo Track GJW8G22: 06122-160 → 06020-015). Às vezes o
"Editando seu anúncio…" trava: o robô espera 75 s, recarrega e refaz (até 3×) e
no fim confere o CEP pela API.

**Rodízio:** alarme a cada 20 min sincroniza a conta e troca até 4 anúncios
vencidos (48 h desde a publicação ou a última troca), em aba de fundo. Nunca
repete um CEP do mesmo carro dentro do ciclo do plano (30 CEPs; um ciclo de
~31 dias usa ~15). Escolha: CEP com menos carros agora → outra cidade → hash da
placa. Falha = nova tentativa em 30 min × nº de falhas. Não roda com a fila de
publicação ativa. Histórico em `olxRodizio` (por placa) e `olxRodizioLog`.

**Métricas:** visitas/leads por dia e placa ficam em `olxDia`; cada dia é
atribuído ao CEP em que o carro estava ao meio-dia (histórico do rodízio). Leads =
chat + telefone + WhatsApp + e-mail + simulação de financiamento. "Carro-dia" =
exposição; comparações usam visitas e leads por carro/dia.

**Auto-atualização:** não recarrega a extensão com a fila de publicação ativa
(`olxFilaRodando`) nem com o rodízio no meio de uma troca.

### 0.68.1 — correções do 1º dia no ar
- O campo `#zipcode` é **recriado** pela OLX a cada mudança: apagar antes e depois
  escrever no mesmo elemento deixava o CEP vazio ("Campo obrigatório") e a edição
  não salvava. Agora: busca o campo de novo, `select()` + `execCommand('insertText')`
  por cima, e só segue com o CEP no campo, bairro achado e sem erro.
- A tela de destaques da edição pode abrir com **Destaque Diamante (pago) marcado**
  e botão "Continuar". O robô marca "Continuar sem destacar" e só clica em
  "Finalizar edição" se nenhuma opção paga estiver marcada.
- Registro e métricas por **listId** (há placa repetida: TEN9B52 no 09 e no 13).
  `olxDia` → `olxDiaV2`.

### 0.69.0 — rodízio que segue o público

- Base nova `olx-ceps.js`: 800+ CEPs dos Correios a até 50 km da loja (06090-023), cada um marcado como **Residencial**, **Empresas** ou **Trajeto**. Também existe em `olx-ceps.csv`.
- Modo novo **"Seguir o público"**, que passa a ser o padrão. Cada faixa de horário tem um mix da frota por tipo de lugar:
  - dia útil: de manhã em casa; das 8h às 17h, 70% em empresas; das 17h às 19h, 60% no trajeto; à noite em casa;
  - sábado e domingo com agenda própria.
- O robô mexe só nos carros necessários e começa 40 min antes de cada faixa. Ele nunca repete CEP no ciclo, nunca põe dois carros no mesmo CEP e evita juntar o mesmo modelo na mesma região.
- **Leitura hora a hora:** a cada 15 min a diferença de visitas e leads vai para a hora e o CEP em que o carro estava (`olxHoras`). O mix de cada faixa se ajusta ao que rende, se o aprendizado estiver ligado.
- Novos ajustes: limite de trocas por dia (80), trocas por rodada (6) e agenda editável no painel. O rodízio roda a cada 5 min e lê a OLX a cada 15 min.
- O modo antigo continua disponível: "Só trocar a cada X horas".
- O estudo completo está em `ESTUDO-CEPS-OLX.md`.

### 0.69.1 — trava da fila

- A trava que segura a auto-atualização durante a fila de publicação (`olxFilaRodando`) agora expira em 20 min sem renovar, em vez de 3 h. Ela é renovada a cada carro, então uma fila que foi interrompida no meio não segura mais a extensão por horas.
