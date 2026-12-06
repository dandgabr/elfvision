# Plano de portabilidade do Elfvision

## Objetivo

Entregar CLI, TUI e uma API local para integrações gráficas. A primeira versão
publicada tem como alvo Linux em terminal local, TTY e SSH. Os componentes de
terminal independem do ambiente gráfico e do gerenciador de janelas. Outros
sistemas terão adaptadores, empacotamento nativo e validação próprios.

A apresentação gráfica fica a cargo de extensões GNOME, plasmoides KDE e
módulos de outros painéis, em entregas posteriores. O escopo atual termina no
contrato público e em um cliente de referência.

## 1. Extrair o monitor e migrar o perfil

- Extrair de [extension.js](extension.js) a composição dos provedores,
  agendamento, cache, alertas e retomada após suspensão. Reutilizar o monitor
  GJS e os fluxos de provedores no Linux. Isolar arquivos, configuração, locks,
  credenciais, IPC, abertura de navegador e ciclo de vida em adaptadores.
- Criar configuração própria nos diretórios XDG com revisão e escrita atômica.
  Exigir confirmação de que a extensão legada foi desativada em todas as sessões
  e manter a posse exclusiva durante a importação. Publicar o marcador de
  migração junto com a configuração antes de habilitar Live.
  Preservar IDs, ordem, pausas, consentimentos, endereços de credenciais e
  isolamento entre Demo e Live. A importação é repetível após interrupção, com
  backup de metadados. No rollback, parar o monitor antes de reativar a extensão
  e usar a credencial vigente ou reconectar. A confirmação de desativação cabe
  ao operador, porque versões antigas da extensão não usam o lock novo.
- Dar ao perfil um ID persistente e usar um lock de kernel separado por UID e
  perfil, em diretório privado persistente com caminho fixado na criação do
  perfil. Usar a primitiva `flock` separada da coordenação D-Bus e manter o
  mesmo arquivo de lock durante a vida do perfil, inclusive após logout. Sessões
  que abrem o mesmo perfil usam o mesmo lock mesmo com ambientes XDG diferentes.
  Monitor e operações de conta adquirem esse lock antes de escrever configuração,
  cache ou credenciais. Preservar o lock transacional e as verificações de
  geração, com uma rota de coordenação por arquivo para o modo sem barramento.

## 2. Entregar CLI e TUI

- Entregar `elfvision status` para ler o último estado sem rede,
  `elfvision refresh` para atualizar e `elfvision tui` para abrir a interface
  interativa. Suportar Demo, saída `--json` e códigos de saída distintos para
  perfil ocupado e credencial indisponível.
- Exibir cotas, gastos, resets, alertas e idade do cache na TUI. Permitir
  conectar, reconectar, pausar e gerenciar contas e cofres. Usar o navegador
  quando disponível para OAuth e preservar o fluxo manual dos provedores que
  já o oferecem. Em SSH, oferecer o fluxo manual quando compatível e orientar
  a autenticação em sessão local quando o provedor exigir callback local.
- Verificar se stdin e stdout são terminais antes de a TUI adquirir o lock.
  Em pipes ou redirecionamentos, indicar `status` ou `refresh` e sair com
  código 2. Em `--json`, emitir um único documento em stdout e diagnósticos
  em stderr, sem prompts nem ANSI. A TUI usa navegação por teclado e estados
  textuais, adapta-se ao redimensionamento e restaura cursor, eco e tela ao
  sair, inclusive em cancelamento, erro ou perda da sessão SSH.
- Executar o monitor em primeiro plano na TUI autônoma e encerrá-lo ao sair.
  A atualização pontual pode iniciar um monitor temporário. Se houver dono
  acessível do mesmo perfil e modo, encaminhar a atualização. Se o lock estiver
  ocupado por um dono inacessível, retornar perfil ocupado. Com monitor
  temporário, `refresh` aguarda a coleta e retorna o resultado. Ao encaminhar,
  retorna um recibo do pedido. `status` mostra o resultado quando publicado.
- Iniciar o serviço somente por comando explícito do usuário. Os clientes
  desativam a autoativação nas chamadas D-Bus. Para editar contas, o usuário
  para o serviço e a CLI ou TUI adquire a posse antes de iniciar a alteração.
  Se outro processo assumir a posse nesse intervalo, retornar perfil ocupado
  antes de alterar qualquer dado.
  Na parada, bloquear novas consultas, drenar rotações e gravar o cache antes
  de liberar o lock. Se o prazo de drenagem expirar, encerrar o processo e tratar
  operações pendentes como interrompidas. Após a saída, o kernel libera o lock
  e o próximo dono verifica essas operações antes de iniciar Live.

## 3. Gerenciar credenciais com múltiplos cofres

- Implementar um contrato `CredentialStore` com leitura, gravação, substituição
  condicional e remoção. A referência por conector registra backend, coleção e
  identidade do item conforme o backend permitir. Conectores podem usar cofres
  distintos quando seus adaptadores estiverem disponíveis. Preservar os
  endereços do [armazenamento atual](lib/services/secrets.js)
  e a proteção de geração durante rotação e desconexão.
- Usar Secret Service para GNOME Keyring, oo7-daemon e instalações KDE que
  exponham `org.freedesktop.secrets`. O sistema escolhe o servidor no barramento.
  Enumerar itens sem desbloquear o cofre e distinguir ausência, resultado único
  e duplicidade. Vincular a operação ao dono único do serviço. Se ele mudar
  antes da publicação, invalidar os identificadores de sessão, interromper a
  operação e revalidar o vínculo. Se a associação ficar ambígua, suspender leitura
  e gravação para o conector até o usuário confirmar o vínculo ou reconectar.
  Adotar a API própria do KWallet somente se a matriz Linux demonstrar essa
  necessidade. [Secret Service](https://specifications.freedesktop.org/secret-service/latest-single/) ·
  [oo7](https://github.com/linux-credentials/oo7) ·
  [KWallet](https://github.com/KDE/kwallet/blob/master/README.md)
- Diferenciar cofre bloqueado, indisponível e credencial ausente. A consulta
  automática evita prompts. Em SSH ou TTY sem barramento, Demo e cache seguem
  disponíveis. Live exige um cofre configurado e acessível. Em caso de falha,
  manter a leitura do cache e indicar o estado ou a necessidade de reconexão.
- Trocar de cofre por ação explícita sob posse exclusiva. Registrar apenas ID,
  origem, destino e geração da operação em um registro durável antes de copiar.
  Copiar via API em memória para um item
  identificado pela operação, verificar por releitura e comutar a referência
  atomicamente. Após interrupção, retomar somente a cópia comprovadamente criada
  pela mesma operação. Recusar sobrescrita de outro item. A referência publicada
  define o cofre ativo e a exclusão da origem exige ação separada.
- Persistir a intenção de rotação antes da chamada ao provedor. Gravar a
  geração esperada junto com o token em uma única operação no cofre. Antes de
  iniciar Live, reconciliar o registro com a geração gravada. Uma rejeição
  confirmada segue a política do provedor. Um resultado remoto indeterminado
  sem gravação confirmada exige reconexão.
- Receber chaves por prompt sem eco ou por stdin explícito. Manter segredos fora
  de argumentos, logs, cache, backups, JSON e IPC. Cofre indisponível jamais
  ativa gravação em arquivo ou busca em outro cofre automaticamente. Credenciais
  emprestadas continuam referenciadas na origem.

## 4. Publicar o contrato para integrações gráficas

- Definir o contrato antes dos clientes, com schema JSON, XML de introspecção
  D-Bus e exemplos equivalentes. Usar `schemaVersion: 1` no JSON, interface
  `io.github.dandgabr.Elfvision1`, nome de serviço
  `io.github.dandgabr.Elfvision1.p<id>` com ID de perfil hexadecimal e caminho
  `/io/github/dandgabr/Elfvision1`. Dentro da mesma versão,
  mudanças são aditivas e clientes aceitam campos opcionais e estados desconhecidos.
- Expor `GetCapabilities`, `GetSnapshot`, `Refresh` e `Changed(revision)`.
  Identificar perfil e modo Demo ou Live no snapshot e verificar ambos antes de
  encaminhar comandos. `status --json` lê apenas cache e a descoberta passiva
  do serviço não o inicia.
  [Especificação D-Bus](https://dbus.freedesktop.org/doc/dbus-specification.html)
- Publicar apenas identificadores opacos, estados, métricas e timestamps.
  Distinguir disponibilidade do serviço, atualização em curso, estado de cada
  conector e frescor dos dados. Usar timestamps UTC em RFC 3339, percentuais
  de 0 a 100 e valores monetários decimais com código de moeda. Representar
  valores indisponíveis com `null`. O D-Bus carrega a mesma representação
  JSON da CLI em uma string limitada.
  Diferenciar cache vazio e erro parcial. A CLI usa códigos de saída estáveis
  para sucesso, falha, uso inválido, perfil ocupado, credencial indisponível e
  pedido limitado, respectivamente de 0 a 5.
- Fazer `Refresh` retornar aceito, agrupado ou limitado sem aguardar a rede.
  CLI, TUI, IPC e agendador compartilham a deduplicação por perfil e os limites
  dos provedores. Manter uma atualização manual ativa por perfil, sem fila
  adicional. Agrupar pedidos simultâneos e aplicar o intervalo mínimo do
  agendador entre coletas. Preservar jitter, backoff, `Retry-After` e a cadência
  por conector quando pedidos manuais coincidem com a retomada ou o agendador.
- Limitar leituras e atualizações IPC globalmente por perfil e manter uma
  leitura pendente por cliente de referência. Usar os limites existentes de
  conectores e cache para definir os tetos de registros e bytes no contrato.
  Aplicar os tetos antes de codificar, com erro explícito para excesso e
  comportamento equivalente em JSON e D-Bus.
- Restringir métodos e sinais ao barramento dedicado ao UID do usuário.
  Sessões com barramento compartilhado entre UIDs podem usar os comandos
  locais. Cadastro, OAuth e operações de cofre ficam na CLI e na TUI.
- Publicar o snapshot atomicamente antes de emitir o sinal de revisão. A revisão
  aumenta dentro de cada período contínuo de posse do nome do serviço. Entregar
  `elfvision watch` como cliente de referência no pacote da CLI. Ele confirma
  a assinatura antes da leitura inicial, filtra pelo nome único do proprietário
  e guarda a maior revisão recebida enquanto aguarda resposta. Solicita nova
  leitura se a revisão da resposta estiver atrasada. Ao trocar o dono do serviço,
  descarta respostas antigas e reinicia a sincronização. Ao reconectar ao
  barramento, reinstala as assinaturas. O comando indica serviço ausente,
  cache vazio e versão incompatível, sem iniciar o serviço.

## Ordem de implementação

1. Extrair uma fatia GJS em Demo com leitura de cache, comando pontual com
   resultado de coleta e gravação verificável. Publicar o schema do snapshot.
2. Habilitar Live com seleção exata no Secret Service, posse por perfil,
   migração e recuperação de rotações. Incorporar as operações de contas à TUI.
3. Publicar o transporte D-Bus opcional e validar o cliente de referência.

### Dependências do pacote Linux

| Modo | Dependências |
|---|---|
| Status, Demo e TUI | GJS, introspecção de Gio e GLib, terminal interativo para TUI e `flock` do util-linux para operações que adquirem o perfil. Carregar os adaptadores Live sob demanda. |
| Live | Dependências anteriores, libsoup com introspecção de Soup 3 e libsecret com introspecção de Secret. O usuário fornece um Secret Service acessível. O navegador é opcional quando o fluxo manual do provedor estiver disponível. |
| Integração opcional | Barramento D-Bus do usuário e serviço iniciado explicitamente. Aceitar apenas o socket Unix do barramento do usuário num diretório privado pertencente ao UID efetivo. Quando o caminho ou a propriedade não puder ser verificado, manter a execução local e informar que o IPC está indisponível. |

As dependências de compilação de schemas e tradução continuam no ambiente de
build. Node.js é ferramenta de desenvolvimento. GNOME Shell, GTK e Qt ficam
fora do pacote de execução da CLI e da TUI.

### OAuth e contas por SSH

Usar as configurações do [registro de provedores](lib/core/providerRegistry.js)
e o fluxo manual compartilhado. Em SSH, a CLI ou TUI exibe o link de autorização
somente em sessão interativa. O usuário abre o link num navegador disponível e
volta ao terminal para fornecer o retorno por entrada sem eco. Não alterar a
URI de callback registrada nem depender de abertura automática do navegador.

| Provedor | Caminho por SSH |
|---|---|
| Codex | Colar o endereço final do callback, preservando os parâmetros originais. |
| Claude | Colar o código exibido pelo provedor ou o endereço final do callback, conforme o retorno da sessão de autorização. |
| Antigravity | Colar o endereço final do callback, preservando os parâmetros originais. |
| Provedores com chave de API | Cadastrar a chave pelo prompt sem eco ou por stdin explícito, com cofre disponível na sessão. |

Validar esse caminho com fixtures OAuth sintéticas por provedor. O suporte
documentado inicialmente descreve o que o cliente aceita. Se um provedor não
entregar código ou endereço utilizável em SSH, orientar a autenticação numa
sessão com navegador e acesso ao mesmo perfil e cofre. Aplicar o timeout
existente de 180 segundos e invalidar a tentativa ao cancelar ou expirar.

### Limites operacionais da primeira versão

- **Parada.** Dar até 60 segundos para drenagem depois de bloquear novas
  consultas. Se expirar, encerrar o processo ainda sob o lock e deixar o
  registro durável de recuperação para o próximo dono.
- **IPC.** Usar limites globais por perfil de 20 leituras por segundo, com
  capacidade de rajada de 20, e 1 pedido de `Refresh` por segundo, com
  capacidade de rajada de 1. Retornar limitação imediatamente quando a cota
  acabar. Pedidos admitidos podem se juntar à atualização em curso, sem
  enfileirar outra. Preservar o intervalo mínimo de 5 segundos por conector e
  os intervalos maiores determinados pelo provedor ou pelo agendador.
- **Snapshot.** Aceitar até 32 conectores, 16 métricas por conector e 256 KiB
  de conteúdo serializado. Medir o JSON em UTF-8 e o corpo D-Bus com a
  codificação usada pelo serviço. Só publicar snapshots que caibam nos dois
  transportes. Se exceder, retornar erro de tamanho estável e manter o último
  snapshot válido, sem publicar uma revisão parcial. Os tetos seguem os
  [limites de cache existentes](lib/core/cache.js).
- **Benchmark.** Para cada cenário, descartar 60 segundos de aquecimento e
  medir por 5 minutos em 5 repetições. Comparar a mediana das repetições.
  Aceitar aumento de até 20% em p95 e p99 de latência e em CPU e despertares
  por minuto, com pisos absolutos de 50 ms, 0,5 ponto percentual de CPU e 5
  despertares por minuto para linhas de base próximas de zero. Comparar
  memória proporcional com tolerância de até 20 MiB acima do custo
  incremental da extensão legada. Contagem de coletas por conector,
  deduplicação e progresso do agendador são verificações independentes.

## Critérios de aceite

Manter `tools/build.sh` seguido de `gjs -m tests/run.js` como verificação de
regressão. Integrar os cenários automatizados ao `tools/check.sh` e usar
`GAQ_REQUIRE_ALL=1` no ambiente de release. Registrar ambiente, cofre testado
e cobertura manual da matriz TTY, SSH e KDE.

1. **Migração e concorrência.** Validar migração repetida e interrompida, dois
   barramentos e ambientes XDG para o mesmo perfil, partida simultânea e queda
   durante rotação. Testar logout com outro processo ainda ativo e falhas antes
   e depois de persistir intenção, gravar no cofre e publicar a referência.
   Reutilizar [sessionCoordination.js](tests/sessionCoordination.js) e
   [secretSessionRestart.sh](tests/secretSessionRestart.sh) como base para
   subprocessos, barreiras determinísticas e contagem de consultas e gravações.
   Verificar rollback e confirmar que um painel não reativa
   o serviço durante a edição. Manter no máximo uma consulta e uma rotação
   simultâneas por conector.
2. **Terminal e cofres.** Testar TTY, SSH, sessão sem D-Bus, GNOME Keyring,
   oo7-daemon e Secret Service no KDE. Cobrir cofre bloqueado, ausente, troca de
   provedor, itens duplicados, destino ocupado e interrupção antes e depois de
   comutar a referência.
   Usar segredos sintéticos e controle positivo para verificar argumentos,
   saídas, logs, IPC, cache e backups. Validar que o conector conserva a
   referência em falha de troca e que outro cofre não recebe gravações.
   Em pseudoterminal, testar redimensionamento, cancelamento, timeout de OAuth,
   restauração do terminal e comportamento em pipes.
3. **Integração e desempenho.** Testar reinício, incompatibilidade de versão e
   troca de proprietário durante a leitura, equivalência JSON/IPC, isolamento
   Demo/Live, perda e retomada do nome na mesma conexão, limite de tamanho
   com valores de fronteira e rajadas simultâneas de leituras e atualizações.
   Usar relógio simulado para comprovar progresso do agendador durante rajadas,
   retomada, backoff e pausa. Confirmar leitura de cache sem rede,
   encerramento do monitor ao sair da TUI autônoma e frequência de consultas
   constante ao adicionar clientes. Medir p95 e p99 da latência de coleta e
   publicação, CPU, memória e despertares em repouso, sob carga e após falha.
   Usar replay determinístico, mesma máquina, versões e janelas de amostragem,
   com controle do Shell ocioso para estimar o custo incremental da extensão.

### Comandos, fixtures e resultados esperados

Criar `tests/portability.sh` como executor dos cenários abaixo e integrá-lo ao
`tools/check.sh`. Cada cenário usa dados sintéticos, diretórios temporários e
serviços isolados. A saída do executor identifica o cenário e a asserção que
falhou. Os comandos desta tabela são entregáveis da implementação.

| Comando | Fixture | Resultado exigido |
|---|---|---|
| `bash tests/portability.sh demo` | Cache vazio e preenchido, provedor Demo com contadores, sem DISPLAY, WAYLAND_DISPLAY e D-Bus | Status emite um JSON e faz zero consultas. Refresh pontual executa uma coleta, publica o resultado e grava o cache. |
| `bash tests/portability.sh ownership` | Dois processos, barramentos privados, ambientes XDG distintos e o mesmo perfil, com barreiras antes de polling e gravação | Só um processo assume o perfil. O perdedor faz zero consultas e zero gravações em configuração, cache ou cofre. O logout de uma sessão não permite assumir o perfil enquanto o outro processo mantém o lock. |
| `bash tests/portability.sh migration` | Perfil GNOME sintético com conectores pausados e consentimentos, falha injetada em cada fronteira de persistência | Live só inicia após publicar o marcador. Repetir a importação preserva os IDs e não duplica conectores. Rollback preserva metadados e usa credencial vigente ou pede reconexão. |
| `bash tests/portability.sh credentials` | Cofres sintéticos com registro de operações, itens duplicados, destino ocupado, cofre bloqueado e troca de servidor | A troca conserva a origem até publicar o destino. Operações interrompidas só retomam a própria cópia. Uma rotação remota indeterminada não é repetida. Verificar zero gravações fora do cofre associado, zero prompts em polling e ausência de sentinelas em todos os canais públicos, com controle positivo. |
| `bash tests/portability.sh terminal` | Pseudoterminal, pipes, redirecionamentos e sessão SSH sem GUI, com respostas OAuth simuladas por provedor | Sem TTY, a TUI retorna 2 e não assume o perfil. JSON vai a stdout e diagnósticos a stderr. Login manual, timeout, cancelamento e redimensionamento preservam o terminal ou restauram eco, cursor e tela ao sair. |
| `bash tests/portability.sh ipc` | Dois donos sucessivos do serviço, reaquisição na mesma conexão, resposta antiga atrasada, relógio falso e rajadas mistas | Descartar resposta antiga, validar equivalência JSON/D-Bus, respeitar as cotas e publicar apenas snapshots completos. Testar cada teto com o valor exato e o primeiro valor acima dele. A coleta agendada continua progredindo durante a rajada. |
| `bash tests/portability.sh benchmark` | Replay com 1 e 32 conectores e processo Demo com zero, um e dois clientes | Registrar latência de coleta local, contagem de chamadas, CPU, PSS, trocas de contexto da thread principal, latência do recibo da CLI e prontidão para novos clientes. Usar `ELFVISION_RESOURCE_SECONDS=300 ELFVISION_RESOURCE_WARMUP=60 ELFVISION_RESOURCE_REPETITIONS=5` para ampliar a amostra. A comparação com o Shell legado, a medição de despertares e a latência de publicação exigem coleta de referência separada. |

Executar a matriz de release em sessões Linux com GNOME Keyring, oo7-daemon e
o Secret Service do ambiente KDE. Registrar provedor do cofre, versão dos
pacotes, tipo de sessão e resultados. Testes sintéticos cobrem os fluxos de
credenciais e OAuth. A compatibilidade com credenciais reais depende de
validação com contas autorizadas.
