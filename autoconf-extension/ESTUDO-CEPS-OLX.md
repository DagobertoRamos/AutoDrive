# Estudo — CEPs que seguem o público (rodízio OLX, 0.69.0)

Objetivo: colocar cada anúncio da OLX no CEP onde está o público **naquela hora do dia**.
A OLX mostra e ordena anúncios pela distância entre quem busca e o CEP do anúncio. Por isso, um carro que muda de CEP aparece mais perto de outro grupo de pessoas.

## 1. A base de CEPs

- **Centro:** loja em Osasco, CEP 06090-023 (Av. dos Autonomistas, faixa 2885–3550), lat -23,5386 / lon -46,7760.
- **Raio:** 50 km. Cobre 43 cidades: São Paulo inteira (menos o extremo sul de Marsilac), o ABC, Guarulhos, Jundiaí e toda a região oeste (Barueri, Carapicuíba, Cotia, Itapevi, Jandira, Santana de Parnaíba, Taboão, Embu…).
- **Origem dos CEPs:** Correios, pelo ViaCEP, a partir de cerca de 570 consultas por rua e cidade. A posição de cada CEP vem do OpenStreetMap, pelo bairro, e serve para medir a distância até a loja. Quando o bairro não foi encontrado, usamos o centro da cidade.
- **CEPs descartados:**
  - grandes usuários e caixas postais (final 900–999), que não representam um bairro;
  - ruas com o mesmo nome em outro bairro, mantendo só o trecho principal da via.
- **Arquivos:** `olx-ceps.js` (base usada pela extensão) e `olx-ceps.csv` (para abrir no Excel).

Os números de cada tipo estão no fim deste arquivo. O painel mostra a contagem em **Cockpit OLX → Rodízio de CEP → Base de CEPs**.

### Os três tipos de lugar

| Tipo | O que é | Como foi montado |
|---|---|---|
| **Residencial** (RES) | onde as pessoas moram e estão à noite, de manhã cedo e no fim de semana | Na capital: avenidas internas dos distritos mais populosos (Rio Pequeno, Raposo Tavares, Vila Sônia, Jaguaré, Perdizes, Capão Redondo, Jardim Ângela, Grajaú, Brasilândia, Cidade Tiradentes, Sapopemba, São Mateus, Cidade Ademar, Pirituba/Jaraguá…). Nas outras cidades: ruas de bairros, uma por bairro e nunca no centro ou em distrito industrial. Cidades mais próximas recebem mais CEPs (Osasco 60, Carapicuíba 35, Barueri 30…). |
| **Empresas** (COM) | onde as pessoas trabalham em horário comercial | Polos de emprego: Paulista, Faria Lima, Berrini, Chucri Zaidan, Nações Unidas, JK, Vila Olímpia, centro velho (São João, Líbero Badaró, 25 de Março), Brás, Bom Retiro, Barra Funda/Água Branca, Lapa, Vila Leopoldina, Pinheiros; Alphaville/Tamboré; centros de Osasco, Barueri, Santo André, São Bernardo, São Caetano e Guarulhos (com Cumbica). |
| **Trajeto** (TRA) | por onde as pessoas passam na volta para casa | Corredores de ônibus e avenidas que levam aos bairros: Inajar de Souza, M'Boi Mirim, Estrada de Itapecerica, Guarapiranga, Interlagos, Teotônio Vilela, Sapopemba, Aricanduva, Radial Leste, Jacu-Pêssego, Francisco Morato, Corifeu, Vital Brasil, Rebouças, Teodoro Sampaio; em Osasco Visconde de Nova Granada, Pedro Pinho e Santo Antônio; Rui Barbosa (Carapicuíba), Henriqueta Mendes Guerra (Barueri)… |

## 2. A agenda do público (padrão — editável no painel)

| Dia | Faixa | Residencial | Empresas | Trajeto | Por quê |
|---|---|---|---|---|---|
| Útil | 05:00 Saindo de casa | 100% | — | — | As pessoas ainda estão em casa ou saindo, e olham o celular antes de sair. |
| Útil | 08:00 No trabalho | 30% | 70% | — | De 8h a 17h a maior parte está nas empresas. Os 30% que ficam nos bairros cobrem quem está em casa (autônomos, aposentados, trabalho remoto). |
| Útil | 17:00 Voltando para casa | 40% | — | 60% | Pico da volta: ônibus, trem e trânsito nos corredores. |
| Útil | 19:00 Em casa | 100% | — | — | Em casa. É o horário de mais acesso a classificados. |
| Sábado | 05:00 / 10:00 / 18:00 | 100 / 70 / 100% | — | 0 / 30 / 0% | Comércio de bairro e passeio à tarde. No resto do dia, em casa. |
| Domingo | 05:00 | 100% | — | — | Em casa. |

O robô começa a mudança **40 min antes** de cada faixa, porque cada edição na OLX leva de 1 a 2 minutos. Em dia útil são cerca de **60 edições por dia** com 30 anúncios: uns 21 às 7h20, 21 às 16h20 e 18 às 18h20. O limite padrão é de 80 edições por dia.

## 3. Como o robô decide (a cada 5 min)

1. **Lê a OLX** a cada 15 min: anúncios, plano, visitas e leads do dia e a lista de leads.
2. **Faixa-alvo:** a faixa que vale daqui a 40 min.
3. **Mix:** o da agenda. Com o aprendizado ligado e dados suficientes, é ajustado pelo que rende (item 4).
4. **Quem vai para onde, mexendo no mínimo de carros:**
   - quem já está no tipo certo fica;
   - as vagas que sobram vão para os carros com mais aptidão medida para aquele tipo, comparando o rendimento de cada modelo em cada tipo de lugar;
   - em caso de empate, decide um sorteio do dia, para alternar quem fica no bairro durante o dia.
5. **Qual CEP.** Duas regras fixas:
   - um carro **nunca repete um CEP no ciclo do plano**, de 10 a 10;
   - **nunca dois carros no mesmo CEP**.

   Entre os CEPs que sobram, cada um recebe uma nota:
   - 40% pelo rendimento já medido da região (cidade, ou zona na capital);
   - 35% pela proximidade da loja;
   - 25% por sorteio, para espalhar.

   E perde pontos quando:
   - já há outro carro do **mesmo modelo** na região;
   - a região já tem muitos carros;
   - é a mesma região em que o carro já está.
6. **Troca:** a edição é feita numa aba de fundo, **sempre "Continuar sem destacar"** e com o telefone oculto. Depois o robô confere na OLX se o CEP novo entrou.
7. **Mesmo tipo de lugar por muito tempo:** quem fica 48 h no mesmo CEP (de noite para o dia, no fim de semana) troca para outro CEP do mesmo tipo.

## 4. Aprendizado (o que a extensão mede)

- A OLX só informa as **visitas acumuladas do dia** de cada anúncio. Em 11/12/2026 às 11h34 já mostrava 174 visitas no dia, então o número sobe durante o dia.
- A cada leitura (15 min), a diferença para a leitura anterior vai para **a hora e o CEP em que o carro estava**. Isso fica guardado em `olxHoras` por 30 dias. Intervalos de mais de 2 h, com o PC desligado, são descartados.
- Com isso o painel calcula:
  - visitas por carro-hora em cada tipo de lugar e em cada faixa;
  - o gráfico de visitas por hora do dia;
  - o rendimento de cada região;
  - a aptidão de cada modelo por tipo de lugar.
- **Mix adaptado:** quando uma faixa tem pelo menos 48 carro-horas medidas em cada tipo do mix, o tipo que rende mais ganha peso. O ajuste vai de metade até o dobro do plano, e nenhum tipo fica abaixo de 10%. Isso pode ser desligado no painel.
- **Dias sem leitura hora a hora:** as visitas do dia são repartidas entre os CEPs pela curva padrão de audiência dos classificados, com pico das 19h às 22h. É só uma aproximação, usada nas telas de regiões e modelos.

## 5. Limites e cuidados

- **O Chrome precisa estar aberto** no PC da loja e logado na OLX. Com o PC desligado, nenhuma troca acontece. Quando ele volta, o robô ajusta a frota à faixa daquele momento.
- **Volume de edições:** de 60 a 80 por dia é bem mais do que o rodízio de 48 h fazia. A OLX não informa limite de edições, mas, se aparecer anúncio "em análise", recusado ou qualquer aviso da conta, é só baixar o "Máximo de trocas por dia" ou voltar para o modo "Só trocar a cada X horas" no painel.
- **Não repetir CEP no ciclo:** com 2 a 3 trocas por dia, cada carro usa de 60 a 90 CEPs por ciclo. A base tem centenas de cada tipo, então isso não se esgota.
- Os tipos de lugar foram classificados pelo **perfil conhecido** de cada via ou bairro, não por uma medição de fluxo. O aprendizado (item 4) é o que confirma ou corrige isso com as visitas reais.

## 6. Onde mexer

- **Painel:** Cockpit OLX → **Rodízio de CEP**. Lá ficam o modo, as horas, a antecedência, o limite por dia e o aprendizado. A agenda pode ser editada: horários e % de cada tipo.
- **Código:**
  - `olx-core.js`: `AGENDA_PADRAO`, `CURVA`, `planejar`, `escolherCep`, `aprender`, `mixAdaptado`;
  - `olx-rodizio.js`: leitura da OLX, leitura hora a hora e o motor de trocas;
  - `olx-ceps.js`: a base de CEPs.

## 7. Números da base (11/12/2026)

- **828 CEPs** em 30 cidades: 494 residenciais, 212 de empresas e 122 de trajeto.
- Distância até a loja: 229 até 10 km, 310 de 10 a 20 km, 237 de 20 a 35 km e 52 de 35 a 50 km.
- Por cidade (residencial / empresas / trajeto):
  - São Paulo 60/132/84 (276);
  - Osasco 45/26/14 (85);
  - Barueri 31/11/4 (46);
  - Carapicuíba 38/0/3 (41);
  - Guarulhos 24/6/3;
  - Itapevi 26/2/1;
  - Santo André 18/7/3;
  - Cotia 22/2/3;
  - Taboão 24/1/2;
  - São Bernardo 18/8/0;
  - Embu das Artes 20/0/3;
  - Santana de Parnaíba 17/3/0;
  - Jandira 19/1/0;
  - São Caetano 10/6/0;
  - Diadema 10/3/2;
  - outras 14 cidades, só residenciais.
- **Posição de cada CEP:**
  - 182 pelo bairro no OpenStreetMap;
  - 157 da capital pelo centro da zona ou da faixa de CEP;
  - os demais, das outras cidades, pelo centro da cidade.

  Os serviços gratuitos de mapa limitaram as consultas no meio do levantamento. A distância serve só para o raio e para a nota de proximidade, e o centro da cidade basta para isso. Dá para refinar depois rodando o levantamento de novo.
- **Simulação de uma semana com 30 carros:**
  - cerca de 60 a 78 edições por dia útil (perto das 7h, 16h e 18h);
  - nenhuma edição de madrugada;
  - nenhum CEP repetido e nenhum CEP dividido entre dois carros;
  - frota espalhada por cerca de 19 regiões ao mesmo tempo.
