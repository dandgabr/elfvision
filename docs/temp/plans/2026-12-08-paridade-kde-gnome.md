# Plano de paridade do Elfvision entre KDE e GNOME

> **Para execução futura:** usar `subagent-driven-development` ou `executing-plans`, com verificação independente antes do commit e da instalação. As caixas marcam entregas verificáveis.

**Objetivo.** Levar ao KDE Plasma as opções de uso diário do Elfvision para GNOME. Seguir o idioma da sessão, preservar a ordem Sessão → Semana aprovada no KDE e aproveitar a instalação nativa já feita.

**Arquitetura.** Manter Configuration v1 como fonte de contas, Live/Demo, regras de alerta, esquema de cores e relógio. Salvar a apresentação da barra e do popup no KConfig de cada instância. Usar a localização nativa da sessão e manter a interface em QML/Kirigami.

**Base revisada.** Commit `d544004`. Referências do produto em [Preferências do GNOME](../../../prefs.js), [ajustes documentados](../../usage.md), [tema](../../themes.md), [widget do KDE](../../../desktop/kde/main.qml) e [configuração compartilhada](../../configuration.md).

## Inventário funcional

| Área | GNOME atual | KDE atual | Entrega |
| --- | --- | --- | --- |
| Barra | Posição, até cinco contas, seleção automática ou manual por conta, listas Live/Demo, compactação e métrica principal configurável | Um destaque automático e `+N`, ícone em espaço estreito ou vertical | E1. Contagem, seleção, compactação e métrica na área do indicador. Posição via modo de edição do Plasma |
| Popup | Ordem e visibilidade de cartões por fonte, tamanhos auto/manuais com limite do monitor, destaque, formato de contagem regressiva e abertura automática nas exceções | Cartões expansíveis, ordem compartilhada das contas, menu de configuração, relógio compartilhado e sequência Sessão → Semana | E2. Preferências locais de popup, ajuda, foco e estados em espaço reduzido |
| Idioma | Inglês e pt-BR conforme a sessão GNOME, catálogo gettext | Strings marcadas com `i18n` em QML. Empacotamento do catálogo pendente | E1. Catálogo pt-BR, inglês como fallback e formatação regional da sessão do Plasma |
| Aparência | Sistema, claro ou escuro, temas internos e do usuário, prévia, transparência, materiais, efeitos e diagnóstico de fontes | Sistema/claro/escuro compartilhado e superfície simples | E3 entrega controles de material e movimento. E4 entrega catálogo, importação visual, fontes e polimento |
| Contas | Criar/importar perfil, iniciar/parar monitor, adicionar, renomear, ordenar, pausar, conectar no navegador, configurar OAuth, usar credencial do programa de origem, trocar/cofre, recuperar, remover individualmente/em lote | Fluxos e serviço compartilhados. Ações já aparecem em Contas, Demo e ferramentas de cofre | E5. Revisão de equivalência pelo comportamento e correções específicas encontradas nos testes |
| Demonstração | Seleção de fonte, contas fictícias e cenários, preferências de barra/popup separadas | Fonte, conta e cenário já disponíveis. Preferências de apresentação separadas pendentes | E1/E2 separam apresentação de cada modo. E5 valida que a demonstração não usa contas reais |
| Alertas | Limiares de sessão, semana, mês e créditos, aviso crítico/opcional, rearmamento e falha de conexão. Publicação compartilhada. Banners locais, botão de teste, ações e proteção na tela bloqueada | Regras, publicação e alertas dentro do popup. Banners locais e teste pendentes | E5. Entrega nativa sem duplicar alertas entre instâncias |
| Ajuda e manutenção | Legenda do indicador, Sobre, versão, licença, links, restauração de preferências visuais e diagnóstico no journal | Configuração e mensagens de encaminhamento. Sobre, legenda e restauração visual ainda pendentes | E2 entrega legenda. E5 entrega Sobre, recuperação e diagnóstico equivalente |
| Integração com desktop | Posição na barra, foco, relógio, movimento e comportamento em bloqueio/suspensão integrados à Shell | Painel e menu nativos, foco no popup, serviço e coleta compartilhados | E1/E3/E5 validam adaptação a painel vertical, movimento reduzido, bloqueio e retorno da suspensão |

`firstUse.js` e a página antiga `notifications.js` ainda existem no código do GNOME. As preferências ativas abrem **Account setup** e **Alerts** pelo serviço atual. A referência de paridade é o fluxo alcançável a partir de `prefs.js` e do indicador. Campos internos do GSettings para coordenação, legado, atualização de fonte e diagnóstico não viram controles do widget. [Preferências ativas](../../../prefs.js) · [Chaves e restauração](../../../lib/core/defaults.js) · [ADR de idiomas](../../adr/0007-internationalization.md)

## Contratos para todas as entregas

- Usar IDs persistentes de conta no painel e no popup. Duas contas do mesmo provedor contam como duas. Renomear, ocultar e mover na interface preservam a identidade e a coleta.
- Gravar no KConfig de cada instância a apresentação. Duas instâncias do Plasma podem exibir contas diferentes e seguem o mesmo idioma da sessão. Preferências compartilhadas de cor e relógio continuam no serviço. A ativação de banners é local ao desktop e a liderança de entrega é única por sessão.
- Preservar escolhas e distinções entre Live e Demo. Ler dados de apresentação do GNOME por importação explícita e somente leitura, opcional depois de a paridade estar estável. Deduzir IDs a partir do perfil migrado, apresentar prévia e aplicar só ao widget atual. Uma seleção ou ordem salva no KDE tem precedência.
- Manter no indicador o alerta da cota mais urgente mesmo quando outra métrica está em destaque. Fixar Sessão → Semana nas linhas do cartão. O default do popup continua **Sessão** quando disponível. Se o usuário escolher **Semana** ou **Mais usada**, destacar a linha correspondente na posição cronológica existente.
- Preferir controles, posicionamento, foco, atalhos e escala do Plasma. Usar a superfície opaca como alternativa quando o tema ou o compositor não disponibilizar vidro adequado. A configuração do widget fica restrita ao Elfvision.
- Preservar contas, cofres, consentimentos, regras, cache e estado do monitor ao restaurar opções de apresentação. Manter a preferência de diagnóstico. Mostrar versão e data de leitura de forma traduzida sem registrar dados privados.

## Estrutura e revisão dos menus do Plasma

Representar as áreas como categorias nativas em `config.qml`, com `ConfigModel` e `ConfigCategory`. Substituir a aba única Elfvision com abas internas por uma camada de navegação que funcione com o diálogo do próprio Plasma. Usar rótulos curtos, ícones que complementem o texto e agrupamento vertical com `Kirigami.FormLayout`. Adotar abas internas apenas para alternar dados do mesmo contexto, como **Real** e **Demonstração**, quando o conteúdo exigir. [Configuração de widgets do Plasma](https://develop.kde.org/docs/plasma/widget/configuration/) · [Navegação e espaçamento](https://develop.kde.org/hig/layout_and_nav/) · [Formulários Kirigami](https://develop.kde.org/docs/getting-started/kirigami/components-formlayouts/)

| Página | Controles em destaque | Controles sob demanda |
| --- | --- | --- |
| **Contas** | Conta e estado, adicionar/importar, iniciar/parar monitor conforme o estado | Demonstração, OAuth avançado, cofres, recuperação e remoção em lote |
| **Indicador** | Máximo de contas, Contas exibidas e prévia compacta | Escolher e ordenar contas no modo manual, métrica em destaque e compactação |
| **Janela de cotas** | Ordem e visibilidade dos cartões | Tamanho, contagem regressiva, destaque da métrica e abertura automática |
| **Aparência** | Tema, claro/escuro e prévia | Efeitos, transparência, material, temas locais e fontes |
| **Alertas** | Banners do Plasma e notificação de teste | Regras compartilhadas e detalhes de limiares |
| **Ajuda e restauração** | Versão, licença e links | Restauração da apresentação, com confirmação e escopo explícito |

- Abrir **Indicador** por **Itens na barra…** no menu de contexto. Validar o caminho direto na menor versão suportada. O Plasma atual inicializa o diálogo genérico do widget na primeira categoria. Se o mecanismo público não abrir a categoria diretamente, usar um diálogo nativo compacto com o mesmo formulário de Indicador e as mesmas regras de confirmar/cancelar. O fluxo pelo menu padrão **Configurar Elfvision** continua disponível. [Abertura das categorias no código do Plasma](https://github.com/KDE/plasma-desktop/blob/master/desktoppackage/contents/configuration/AppletConfiguration.qml#L188-L212) · [Escopo privado de ConfigView](https://github.com/KDE/libplasma/blob/master/src/plasmaquick/configview.h#L14-L22)
- **Indicador** e **Janela de cotas** exibem as opções locais com o serviço parado. Se faltarem dados de contas, manter os demais campos utilizáveis e mostrar **Configurar contas** junto à lista. Manter cor e relógio visíveis como preferências compartilhadas e avisar no próprio campo quando o serviço impedir a edição. Tratar indisponibilidade no local afetado. [Simplicidade por padrão](https://develop.kde.org/hig/simple_by_default/) · [Mensagens de estado](https://develop.kde.org/hig/components/assistance/message/)
- Usar a convenção **Aplicar/OK/Cancelar** do Plasma para alterações locais. Atualizar a prévia com os valores em edição e manter persistência por **Aplicar/OK**. Tornar o efeito imediato explícito nas ações **Iniciar monitor**, **Conectar**, **Importar** e **Enviar notificação de teste**. Isolar transporte e posse da operação de conta da navegação entre páginas. Fechar ou trocar de página segue as regras de cancelamento e limpeza de entrada sensível já existentes. [Configuração de widgets do Plasma](https://develop.kde.org/docs/plasma/widget/configuration/) · [Controles e diálogos](https://develop.kde.org/hig/getting_input/)
- Em **Aparência**, reutilizar um cartão do widget com dados fictícios para a prévia, com tipografia, barra e material reais. Exibir a prévia ao lado do formulário quando houver espaço e acima dele em largura estreita. Informar o material aplicado quando houver fallback.
- Antes de cada entrega que introduzir ou modificar páginas, pedir ao agente de **UX** que percorra as tarefas de encontrar uma opção, fixar duas contas, trocar Real/Demo, aplicar/cancelar, esconder um cartão, enviar um alerta de teste e recuperar uma conta, conforme as páginas da entrega. Registrar a primeira categoria escolhida e onde houve volta. Pedir ao agente de **UI** que revise capturas do diálogo nativo em claro e escuro, janela estreita e ampla, pt-BR e inglês, texto ampliado, contraste e foco. Cada revisão registra achados e gravidade. Corrigir e repetir os cenários afetados antes de empacotar. [Avaliação da navegação](https://www.nngroup.com/articles/interpreting-tree-test-results/)
- Fazer a aceitação no Plasma com dados fictícios. Confirmar teclado e leitor de tela, rótulos completos inclusive na lista de categorias, ausência de rolagem horizontal, indicação de alterações pendentes, mensagem de erro útil e retorno do foco ao controle após fechar um diálogo. O atalho **Itens na barra…** deve abrir o editor com a janela de cotas fechada. Usar duas sessões isoladas para os idiomas e incluir tamanho de fonte de sistema de 14 pt. [Texto e rótulos](https://develop.kde.org/hig/text_and_labels/) · [Acessibilidade e inclusão](https://develop.kde.org/hig/accessibility/)

## Casos que precisam de aceitação explícita

| Caso | Resultado | Entrega |
| --- | --- | --- |
| Cinco contas, duas do mesmo provedor, painel estreito ou vertical | Limite superior respeitado, seleção coerente, ícone acessível e `+N` correto | E1 |
| Conta removida, pausada ou renomeada e alternância entre Live e Demo | Nenhuma conta recupera o lugar de outra por nome. Estado manual e ordem permanecem independentes por fonte | E1/E2 |
| Semana crítica com sessão saudável e listas de métricas em ordem arbitrária | Sessão antes de Semana. A janela semanal dirige a mensagem de alerta | E1/E2 |
| Transparência em papel de parede movimentado, tema sem desfoque e movimento reduzido | Texto legível, opção de fundo opaco, nenhum movimento persistente no modo Desligado e queda visual controlada | E3/E4 |
| Duas instâncias, reinício/reconexão, tela bloqueada e modo Não Perturbe | Um banner por evento novo, recuperação sem expor dados e sem reexibir histórico | E5 |

## E1 — Barra configurável e localização

**Arquivos.** `desktop/kde/{main.xml,main.qml,config.qml,ConfigGeneral.qml,presentation.mjs,applet.cpp,CMakeLists.txt}`, novo `ConfigIndicator.qml` e catálogo `desktop/kde/po/pt_BR/plasma_applet_io.github.dandgabr.elfvision.po`. Verificar em `tests/kdePresentation.test.js`, `tests/kdeConfigRuntime.cpp` e `tests/kdePlasmoid.sh`.

- [x] Extrair uma projeção com entrada `rows`, `rules`, `selection`, `count` e `metricPreference`. Testar automático por urgência com desempate fixo, manual por ordem escolhida, purga de IDs excluídos, pausa, limite 1–5 e seleção manual vazia voltando para automático. Nunca escolher uma conta só pelo nome do provedor. Fazer caber até três por padrão, sujeito à largura e ao modo de compactação. `+N` continua significando contas ativas fora do indicador, inclusive as fora da seleção manual. Se só couber o ícone, o texto acessível informa os mesmos estados.
- [x] Criar **Indicador** em Configurar, com **Máximo de contas**, **Contas exibidas** (Automático/Manual), lista com ordem por teclado no modo manual, **Métrica em destaque** e **Compactação** (Automática, Sempre, Nunca). Incluir **Itens na barra…** no menu de contexto do widget para abrir o editor com a janela de cotas fechada. Usar **Lista de contas** para escolher entre **Contas reais** e **Demonstração** sem alternar o modo do monitor. Para posição, guiar o usuário ao modo de edição nativo do painel.
- [x] Empacotar o catálogo gettext do domínio do widget e cobrir textos do indicador, popup, categorias, menu de contexto, configurações e mensagens com `i18n`, `i18nc` e `i18np`. O KI18n segue o idioma da sessão e as datas, horas, números e moedas usam as preferências regionais do Plasma. Manter as fontes em inglês como fallback para idiomas sem catálogo e os nomes de provedores e contas como cadastrados. [Traduções de widgets no Plasma](https://develop.kde.org/docs/plasma/widget/translations-i18n/) · [Configurações avançadas no HIG do KDE](https://develop.kde.org/hig/powerful_when_needed/)
- [ ] Rodar `gjs -m tests/run.js 'Plasma'`, `msgfmt --check` e CTest do KDE. Verificar com o plasmoide instalado em sessões isoladas em pt-BR e inglês e em uma sessão cujo idioma não tenha catálogo do Elfvision. Exercitar menu de contexto sem popup, persistência, números/moeda, singular/plural, texto ampliado e teclado. O catálogo acompanha o pacote e a instalação no prefixo do usuário.

## E2 — Popup e leitura estável

**Arquivos.** `desktop/kde/{main.xml,main.qml,QuotaCard.qml,presentation.mjs,ConfigGeneral.qml}`, novo `ConfigPopup.qml`, testes de apresentação e Qt já existentes.

- [x] Separar `popupOrder` e `popupHidden` para Live/Demo. Listar contas em ordem configurada, acrescentar novas ao fim e ignorar IDs removidos. Mostrar estado de todos os cartões ocultos com **Escolher cartões…**, sem desabilitar a coleta nem remover a conta do painel. Reutilizar o `ListModel` por ID e manter expansão e foco durante mudanças de dados.
- [x] Expor **Largura automática**, **Altura máxima automática**, limites manuais, formato curto/longo do reset, destaque da métrica e **Abrir cartões que precisam de atenção**. Medir a área de trabalho do monitor do widget e limitar também o rodapé. Nas exceções, respeitar abertura/fechamento manual até mudar o estado do conector. Acrescentar legenda de sinais acessível e manter configuração a um clique.
- [ ] Testar a ordem Sessão → Semana com input invertido, 0%, 100%, múltiplos grupos Antigravity, moeda sem limite, janela ausente, cache expirado, alertas, todos ocultos, monitor estreito, escalas variadas e retorno de foco após refresh. Mostrar percentual usado de modo inequívoco. Separar solicitação de atualização da data de leitura, preservando o contrato atual.

## E3 — Efeitos, transparência e materiais

**Arquivos.** `desktop/kde/{main.xml,main.qml,QuotaCard.qml,ConfigGeneral.qml,CMakeLists.txt}`, novo `PopupSurface.qml`, testes de renderização em Plasma com fixtures existentes.

- [x] Criar os controles **Efeitos** Desligados/Sutis/Completos, **Transparência** e **Material** Sistema/Translúcido/Vidro decorativo/Vidro fosco. Separar os eixos. Efeitos desligados reduz transições e decoração, enquanto transparência desligada força a superfície de leitura a ficar opaca. Usar animações locais curtas no modo sutil, animar efeitos completos apenas com popup visível e respeitar a redução de movimento do sistema.
- [ ] Validar primeiro o fundo opaco e o translúcido sobre estilos claro e escuro do Plasma. Para vidro, verificar onde o Plasma expõe suporte de compositor e tema. Mapear vidro decorativo para tratamento estático e vidro fosco para suporte nativo quando disponível, com alternativa translúcida ou opaca legível conforme a combinação. Expor no ajuste o material aplicado quando houver alternativa. Evitar ler o desktop por captura para implementar o desfoque. [Estilos do Plasma](https://develop.kde.org/docs/plasma/theme/theme-details/) · [Referência de elementos de tema](https://develop.kde.org/docs/plasma/theme/theme-elements/)
- [ ] Verificar no Plasma real o modo opaco, o teste sem desfoque, contraste em cada tema, escala, foco e tempo de abertura do popup. Comparar efeitos em janela visível e fechada. Usar como metas de design 4,5:1 em texto normal e 3:1 em bordas necessárias e foco, medidos no fundo efetivamente renderizado. [Contraste não textual](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

## E4 — Catálogo de temas, temas locais e fontes

**Arquivos.** `themes/`, `lib/core/theme.js`, `lib/core/fontManifest.js`, `docs/themes.md`, novos `ThemePicker.qml` e adaptador de temas do KDE, empacotamento em `desktop/kde/CMakeLists.txt`.

- [x] Manter **Sistema (Plasma)** como padrão. Mapear tokens comuns do catálogo do GNOME (paleta, bordas, raios, tipografia e indicações visuais) aos componentes do Plasma. Iniciar pelo tema do sistema e amostras representativas, depois preencher o catálogo completo com prévias claro/escuro e ficha de compatibilidade por material. Portar efeitos autorais por família visual quando houver equivalente seguro nas APIs do Plasma.
- [x] Aceitar o formato existente `theme.json` com validação de esquema, tamanho, cores, fontes e caminho dentro do diretório de temas. Dividir entrada JSON de componentes gráficos e restringir o conteúdo a dados declarativos. Listar temas rejeitados com motivo, abrir a pasta pelo lançador do desktop e testar arquivos inválidos, referências fora da pasta e substituição de tema existente. Achatar os valores validados para consumo no Qt em vez de executar o gerador CSS/St do GNOME dentro do Plasma.
- [ ] Exibir fontes instaladas, substituições e famílias sugeridas. Manter a instalação opcional, confirmada e com os arquivos licenciados do manifesto fixado. Selecionar um tema não inicia download. Testar com fontes presentes/ausentes, rede indisponível, prévias em ambas as variantes e validação de contraste. [Formato de temas do Elfvision](../../themes.md)

## E5 — Notificações, ajuda, contas e entrega final

**Arquivos.** `desktop/kde/{ConfigAlerts.qml,ConfigAccounts.qml,ConfigGeneral.qml,applet.cpp,panelclient.cpp,CMakeLists.txt}`, novos `notifications.{cpp,h}` e `elfvision.notifyrc`, `docs/{usage,configuration}.md` e testes isolados do Plasma.

- [ ] Adicionar **Mostrar notificações do Plasma** e **Enviar notificação de teste**. Consumir eventos existentes do serviço com `KNotification`, mantendo um emissor de desktop por sessão. Deduplicar por perfil, modo, tipo, conta, nível e instante. A primeira leitura após conectar ou reiniciar estabelece a referência e não repete o histórico. Uma ação de quota abre o widget e uma falha de credencial encaminha para Contas. Usar o comportamento de privacidade nativo e testar tela bloqueada e Não Perturbe com dados sintéticos. Preservar o botão **Publicar alertas** como regra compartilhada, independente do opt-in de banners locais. [Documentação de KNotification](https://develop.kde.org/docs/features/knotification/)
- [x] Adicionar **Ajuda e restauração** com versão, licença e links para o projeto e relato de problemas. Adicionar **Restaurar apresentação** com confirmação e lista explícita do escopo. Validar o estado do KConfig antes/depois e verificar que o perfil compartilhado, o monitor, tokens, limiares e termos ficam preservados. Documentar como consultar o journal e revisar evidência de bloqueio, suspensão e retomada da coleta.
- [ ] Retestar Conta, Demo e Alertas a partir da UI. Cobrir perfil novo, importação GNOME vazia e com contas, OAuth sintético via navegador, chave, cofre bloqueado/ausente, credencial emprestada, pausa, renomear, ordem, transferência, remoção e cenários fictícios. Cobrir duas instâncias, configuração persistida no upgrade, Plasma estreito/vertical, temas claro e escuro, ampliação, teclado, leitor de tela e localização pt-BR/en. Rodar `GAQ_REQUIRE_ALL=1 bash tools/check.sh`, CTest do KDE e a validação do plasmoide instalado. Revisar o diff e a matriz antes do commit e da instalação local.

## Ordem de entrega

1. **E1** entrega a seleção de contas, a quantidade visível, a navegação das configurações e a tradução conforme a sessão.
2. **E2 e E3** completam a leitura e as preferências visuais. Podem avançar em paralelo após o esquema de preferências e os pontos de integração de E1 estarem estáveis.
3. **E4** expande os controles visuais com temas e fontes. **E5** pode começar junto depois de a tradução e a navegação de configurações estarem estabilizadas. A instalação final reúne evidência de regressões e equivalência funcional.

## Evidência desta entrega

O teste integrado do Plasma cobre seleção e ordem independentes, Aplicar e Descartar, o atalho do indicador com a janela de cotas fechada, edição simultânea sem perder campos independentes, a restauração de apresentação e a paleta escura da prévia. A validação isolada abrange a localização em pt-BR, inglês e francês com os textos do widget em inglês como fallback, uma janela de configuração de 610 × 680 e os estados de material com e sem desfoque disponível.

As caixas abertas incluem validações manuais que ainda dependem de sessões reais ou de hardware distinto. Permanecem pendentes a matriz de contraste e ampliação com o compositor, o leitor de tela, a entrega de notificações com tela bloqueada ou em Não Perturbe e um download real de fontes.
