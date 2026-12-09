# Elfvision 0.4.0 para GNOME e Plasma

> **Execução por agentes:** usar subagent-driven-development com revisão independente. As etapas registram entregas verificáveis.

**Objetivo.** Entregar a primeira versão estável com os dois desktops e preservar os releases GNOME anteriores. A publicação aguarda a aprovação do PR.

**Arquitetura.** O pacote GNOME usa o instalador de extensões da sessão. O pacote KDE compila o widget C++ com o SDK do Plasma local, seguindo a ABI do sistema. Ambos instalam no espaço do usuário e compartilham o formato de perfil.

## Pacotes

- [x] Alinhar as versões de GNOME e KDE em 0.4.0.
- [x] Gerar arquivos do GNOME e KDE com instaladores por sessão, além do ZIP GNOME e somas SHA-256.
- [x] Validar ajuda, incompatibilidade de sessão e instalação em prefixos isolados. Conferir presença do widget, extensão e serviço.

## Documentação

- [x] Atualizar README, instalação, primeiro uso, upgrade, migração, solução de problemas e guia de releases.
- [x] Capturar os dois desktops e as telas de configuração com dados Demo. Conferir tamanho, conteúdo e links.
- [x] Registrar requisitos de execução e de compilação do Plasma e os passos para remover cada integração.

## Entrega

- [x] Rodar as verificações do repositório e testes do KDE. Revisar instaladores, documentação e capturas.
- [ ] Fazer o commit, gerar os artefatos do commit e conferir ZIP e hashes.
- [ ] Abrir o PR contra main e preparar o rascunho da release.
- [ ] Após aprovação e merge, gerar os artefatos no commit de main e publicar a tag v0.4.0.
