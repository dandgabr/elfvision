# Plano de teste do Elfvision com o Mutter DevKit

**Objetivo.** Verificar a extensão GNOME em uma janela Wayland isolada, com o serviço portátil Demo, e registrar evidências que permitam repetir o teste.

**Arquitetura.** Reutilizar o sandbox de `tools/nested-shell.sh`. O GNOME Shell e o serviço Demo compartilham o barramento e os diretórios privados criados pelo script. A janela é exibida pelo compositor da sessão atual.

**Referências.** Checkout `fb9e26a`, contrato D-Bus em `docs/contracts/elfvision1.xml` e critérios de desempenho em `PLAN.md`.

## 1. Confirmar o ambiente e o cenário de partida

- [x] Registrar o SHA, os pacotes `gnome-shell`, `mutter` e `mutter-devkit` e a resolução usada. Confirmar o socket Wayland pai e executar `timeout 35 bash tools/nested-shell.sh --check`.
- [x] Exigir saída 0, `state: <1.0>`, `enabled: <true>` e `error: <''>`. Essa verificação já passou no checkout atual. Repeti-la na sessão usada para o teste.
- [x] Abrir uma sessão de teste antes de iniciar o serviço. Confirmar que o painel indica serviço parado e que o nome Demo continua sem proprietário no barramento privado.

## 2. Validar o painel com dados sintéticos

- [x] Acrescentar `--check-demo` ao script para rodar o ciclo automatizado e sair, e `--demo-service` para abrir a janela para inspeção visual com o serviço ativo. Ao selecionar um desses modos, executar `elfvision --demo serve` **dentro** do sandbox, no barramento do Shell aninhado. Manter `--check` como teste de inicialização. Usar uma sondagem GJS no Shell para observar os estados, com espera de até 15 segundos por transição, e encerrar os processos filhos ao sair.
- [x] No ciclo automatizado, confirmar serviço ausente, iniciar o Demo e aguardar estado pronto e pelo menos um cartão com métrica. Solicitar atualização e aceitar os recibos previstos no contrato. Parar o serviço e confirmar que as métricas retidas são marcadas como desatualizadas. Reiniciar o serviço e confirmar novo estado pronto e exibição de dados frescos.
- [x] No ciclo visual, abrir e fechar o popup, navegar por teclado, redimensionar a janela e verificar tema claro e escuro. Conferir identificação de Demo, nomes dos provedores, valores, resets e indicação de atualização. Abrir Preferências e validar a troca da posição do indicador e o acesso às instruções de configuração de contas.
- [x] Registrar o resultado de cada cenário e uma captura do popup com dados Demo. Verificar que a sessão encerra o monitor e libera o nome D-Bus ao fechar. Rodar `tools/check.sh` e guardar o log junto ao SHA testado.

## 3. Usar o DevKit no benchmark, se houver acesso aos contadores

- [x] Verificar acesso ao evento de kernel `sched_wakeup` antes da rodada longa. Se estiver indisponível, registrar o motivo e manter a comparação de despertares pendente. Trocas de contexto podem ser registradas como uma métrica própria.
- [ ] Comparar Shell aninhado sem extensão, Shell aninhado com o coletor legado em `896a21c` e Shell aninhado com o painel atual mais o serviço portátil. Usar a mesma máquina, resolução e sequência sintética de coletas sob carga e de falha seguida de recuperação. Executar as condições em sequência.
- [ ] Descartar 60 segundos de aquecimento e medir cinco janelas de cinco minutos por condição. Comparar medianas, p95 e p99 de coleta e publicação, CPU, PSS, despertares e contagem de chamadas segundo os limites de `PLAN.md`. Registrar a latência do recibo de atualização separadamente da publicação efetiva do snapshot.

## Resultado

As duas execuções automatizadas passaram, em 1280×800 e 1024×720. O teste de
redimensionamento mediu a transição de 1024×720 para 2560×978. O popup fechou na
transição, reabriu e coube na nova área. Fechar a janela encerrou a sessão e
removeu o barramento privado. O SIGTERM enviado ao wrapper também removeu o
barramento.

A rodada longa ficou condicionada à instrumentação de despertares. As duas
localizações de `sched_wakeup` retornaram `Permission denied` e o
`kernel.sched_schedstats` estava em `0`.

- [Execução em 1280×800](../../../build/mutter-devkit/1280x800/check.log)
- [Execução em 1024×720](../../../build/mutter-devkit/1024x720/check.log)
- [Redimensionamento e fechamento](../../../build/mutter-devkit/live-resize.log)
- [Ambiente e diagnóstico do kernel](../../../build/mutter-devkit/environment.log)
- [Verificador estrito](../../../build/mutter-devkit/tools-check-final.log)
