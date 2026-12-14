# WhatsApp Desktop

Aplicativo Electron para abrir várias sessões independentes do WhatsApp Web, cada uma protegida pelo seu próprio PIN.

## Executar

```powershell
npm install
npm start
```

Também há arquivos `.cmd` na raiz para executar no Windows:

- `iniciar-dev.cmd` — inicia o app em modo de desenvolvimento.
- `gerar-instalador-avancado.cmd` — gera o instalador NSIS com opção de escolher o diretório de instalação.
- `gerar-portable.cmd` — gera a versão portable.
- `gerar-win-unpacked.cmd` — gera os arquivos descompactados em `dist\win-unpacked`.

Os builds são gravados em `dist`. Execute `npm install` antes do primeiro build para instalar o Electron Builder.

Na janela do WhatsApp, o app envia um user-agent no formato padrão do Google Chrome, mantendo a versão real do Chromium embutido e omitindo a identificação do Electron. Não é necessário instalar o Google Chrome separadamente. Mantenha o app atualizado para receber versões recentes do Chromium.

Pressione **F12** em qualquer janela do app para abrir ou fechar as ferramentas de desenvolvedor.

O botão direito do mouse abre o menu de contexto na interface do app e no WhatsApp Web, com as ações de edição disponíveis no local clicado (desfazer, refazer, recortar, copiar, colar, excluir e selecionar tudo), copiar imagem, copiar link, abrir link no navegador padrão, inspecionar elemento e recarregar. O menu próprio do WhatsApp, usado para agir sobre uma mensagem, continua funcionando como antes.

Por padrão, a aparência do aplicativo acompanha o tema do sistema operacional e se atualiza quando ele muda. Use **Modo escuro** ou **Modo claro** no menu de contas ou na barra da sessão para escolher manualmente; essa preferência fica salva para as próximas vezes que o app for aberto.

Ao adicionar uma conta, informe um nome para identificá-la e crie seu próprio PIN numérico de 4 a 12 dígitos. O nome pode ser editado na lista de contas e aparece na barra superior da sessão. O WhatsApp Web abre dentro da janela principal; use **Voltar ao menu** para retornar à lista de contas. Os controles de navegação permitem avançar e voltar nas páginas do WhatsApp Web. O PIN é solicitado quando a conta é acessada; contas diferentes podem ter PINs diferentes. O PIN não é solicitado para remover uma conta.

Por padrão, uma sessão solicita o PIN novamente após 30 minutos sem interação. Também é possível usar **Bloquear** na barra da sessão para solicitar o PIN imediatamente. Use **Configurações** na lista de contas ou na barra da sessão para alterar o prazo de inatividade, de 1 a 1440 minutos.

A barra superior mostra o uso agregado de CPU e memória RAM dos processos do aplicativo, atualizado a cada dois segundos.

## Chat IA

Durante uma sessão, abra **Chat IA** na lateral direita para conversar, obter insights ou pedir sugestões de resposta sobre a conversa aberta no WhatsApp. O botão **Contexto** abre um modal com o texto que será enviado; ele pode ser atualizado do WhatsApp ou editado antes do envio. O contexto pode ficar vazio sem impedir o chat. O chat não envia mensagens nem interage com o WhatsApp. A cada pergunta, o aplicativo envia o contexto atual junto ao histórico do chat ao provedor padrão configurado. As conversas ficam salvas por conta no banco local e podem ser reabertas pelo seletor do chat; o painel sempre inicia em uma tela inicial, sem abrir conversas automaticamente, e **Nova conversa** inicia outro histórico sem apagar os anteriores. Com nenhuma conversa selecionada, o campo de mensagem e o seletor de agente já ficam disponíveis: ao enviar a primeira mensagem, uma nova conversa é criada automaticamente, com o agente escolhido no momento. Digite **/** no campo de mensagem para filtrar e selecionar um prompt salvo; o texto do prompt é inserido na mensagem e pode ser editado antes do envio. Enquanto a resposta é preparada, a conversa exibe uma bolha de status animada com a etapa atual, e eventuais falhas também aparecem na própria conversa.

No painel lateral, **Anotações da conversa** continua salvando notas separadas para cada conversa aberta. A aba **Anotações gerais** mostra a lista de notas da conta com seus títulos; clique em uma nota para abrir e editar o título e o texto, e use **← Voltar** para retornar à lista. Use **+ Adicionar nota** para criar quantas precisar e **Remover** para excluir a nota aberta.

Em **Configurações > Provedores de IA**, cadastre cada provedor com nome, URL base compatível com OpenAI Chat Completions, chave de API e modelos informados manualmente. Escolha um modelo e provedor padrão para o chat. As chaves são criptografadas pelo armazenamento seguro do Windows. URLs remotas precisam usar HTTPS; HTTP é permitido apenas para serviços locais. O provedor padrão de chat processa o contexto enviado conforme seus próprios termos e sua política de privacidade.

Na aba **Agentes** das configurações, cadastre perfis com instruções personalizadas. Selecione o agente no chat; essa escolha fica salva para cada conversa e suas instruções são enviadas ao provedor junto à pergunta.

Na aba **Prompts** das configurações, cadastre, edite e remova textos reutilizáveis para inserir rapidamente no chat IA.

## Mensagens rápidas

Na aba **Mensagens rápidas** das configurações, crie modelos com nome interno (visível apenas para o atendente), categoria e um único bloco. O bloco pode ser texto, áudio, imagem, vídeo ou documento PDF, com legenda opcional nos blocos de mídia. Textos e legendas usam um editor com a formatação nativa do WhatsApp — negrito (`*texto*`), itálico (`_texto_`), tachado (`~texto~`), monoespaçado (` ```texto``` `) e citação (`> texto`) — com barra de ferramentas, atalhos e prévia formatada; as quebras de linha são preservadas ao inserir no chat. Os modelos ficam disponíveis no botão de raio ao lado do botão de anexo, no campo de mensagem da conversa aberta; o menu permite buscar por nome ou categoria.

Ao acionar um modelo, nada é enviado automaticamente: o texto é inserido no campo de mensagem do WhatsApp Web e, no caso de imagens (ou outro arquivo), os arquivos são anexados ao compositor aguardando a revisão e o envio manual do atendente. O menu permanece disponível: é possível selecionar outro modelo assim que a mensagem anterior for enviada, sem intervalo ou limite de seleções. Somente o conteúdo do bloco é inserido; o nome interno e a categoria nunca aparecem na conversa, e não há marcações de resposta pronta, identificação de bot ou assinatura de terceiros. Arquivos de mídia ficam em `%USERPROFILE%\Documents\WhatsApp Desktop\QuickMessages`, com nome gerado pelo app e limite de 16 MB por arquivo. O conteúdo e o tipo real do arquivo são validados no processo principal antes de serem inseridos. A lista de modelos também fica disponível para os futuros módulos de automação e agendamento por meio do identificador interno de cada mensagem rápida.

Na aba **Mensagens rápidas**, use **Exportar mensagens rápidas (.zip)** para gerar um pacote com todas as mensagens. O ZIP contém `mensagens-rapidas.json` (nome, categoria, texto/legenda) e os arquivos de mídia reais na pasta `arquivos`, prontos para abrir fora do app. Por segurança, o manifesto não inclui os identificadores internos. **Importar mensagens rápidas** lê esse ZIP (ou um JSON de versões anteriores), valida cada mensagem com as mesmas regras do formulário e cria novos modelos com novos identificadores — as mensagens existentes não são apagadas, substituídas nem renomeadas. Cada arquivo de mídia é gravado novamente na pasta `QuickMessages`, respeitando o limite de 16 MB. Mensagens cujo arquivo esteja ausente ou inválido são ignoradas e informadas no resumo; as demais são exportadas/importadas normalmente.

## Transcrição de áudio

Nas mensagens de voz recebidas, cada bolha mostra o botão **Transcrever**. Durante o processamento aparece o estado **Transcrevendo…**; ao concluir, um cartão exibe o texto transcrito com a opção **Copiar**. Em caso de falha, o botão muda para **Tentar novamente** com a mensagem de erro tratada. O texto fica salvo no banco local por conta e por mensagem, portanto a mesma bolha não é reenviada ao serviço de transcrição.

Para usar o recurso, cadastre em **Configurações > Provedores de IA** um provedor com **Modelo de transcrição de áudio** e clique em **Usar na transcrição**. O endpoint usado é `<URL base>/audio/transcriptions`, compatível com OpenAI Whisper e serviços que seguem a mesma API. A chave de API usa o armazenamento seguro do Windows. O áudio (OGG/Opus do WhatsApp, MP3 ou WAV) é enviado apenas ao provedor de transcrição selecionado, que o processa conforme seus próprios termos e política de privacidade.

## Leitura do código do card

Ao abrir uma imagem no visualizador do WhatsApp, aparece o botão **Ler código de barras**. Ele lê o Code128 estampado no card do produto, localiza o SKU no catálogo sincronizado e adiciona o produto ao rascunho da conversa aberta (se já estiver no pedido, a quantidade aumenta). Se a conversa estiver com o editor de pedido aberto, a lista de itens é atualizada na hora. Nada é enviado ao WhatsApp: o produto entra apenas no pedido local, que continua dependendo da confirmação e do envio manuais.

A leitura funciona com o card aberto em tamanho razoável e com o catálogo sincronizado. Se o código não for reconhecido, aparece uma mensagem na própria janela do WhatsApp para tentar novamente. Produtos com o mesmo SKU cadastrado no ERP são identificados de forma exata; cards antigos sem o código no rodapé não podem ser lidos.

## Conexão com ERP

Em **Configurações > ERP**, a aba **Conexão** define o tipo de ERP, endereço da API, token (criptografado no computador), intervalo de sincronização e o que fazer ao confirmar um pedido. A aba **API / Tarefas** permite configurar cada chamada separadamente — buscar produtos, buscar contatos, enviar pedidos, consultar/cancelar pedidos etc. — incluindo método, caminho, parâmetros, cabeçalhos e o vínculo entre os campos do app e os campos da requisição ou da resposta. A prévia mostra a chamada montada com dados de exemplo e o token oculto; nada é enviado ao WhatsApp automaticamente. O detalhamento está em `ADAPTADOR.md`.

## Dados locais

O banco SQLite (incluindo configurações e chaves de provedores criptografadas, anotações gerais, mensagens rápidas, transcrições em cache e todas as conversas do chat IA), os arquivos das mensagens rápidas, os perfis persistentes do WhatsApp Web, caches e temporários configuráveis do Electron ficam em:

```text
%USERPROFILE%\Documents\WhatsApp Desktop
```

Uma remoção de conta pode ser feita sem informar o PIN e apaga os dados locais da sessão. Contas existentes da versão anterior aparecem sem PIN individual e pedem que um PIN seja criado antes do primeiro acesso.

## Segurança e limitações

Cada verificador de PIN é derivado com scrypt e sal aleatório, guardados individualmente no registro da conta. O processo principal valida o PIN específico antes de abrir a sessão. O botão **Voltar ao menu** encerra a sessão exibida e retorna à lista de contas.

O PIN protege o acesso pela interface do app, mas não criptografa a base de perfil criada pelo WhatsApp Web nem protege arquivos que alguém possa abrir diretamente na conta do Windows. O Electron e o WhatsApp também podem manter dados fora da pasta configurada; portanto, não é possível garantir que absolutamente todos os arquivos temporários do sistema fiquem em Documentos. Proteja a conta do Windows e o dispositivo com criptografia de disco e senha.

Arquivos de mensagens rápidas e áudios transcritos são acessíveis a qualquer pessoa com acesso à conta do Windows. A transcrição só é solicitada quando o atendente clica em **Transcrever**, e o áudio daquela mensagem é enviado ao provedor configurado; o texto resultante fica no banco local e não é reenviado. As mensagens rápidas ficam disponíveis para todas as contas do app, assim como os provedores e prompts; as transcrições ficam separadas por conta e uma sessão não acessa o cache de outra. Excluir uma mensagem rápida também remove o arquivo associado do disco. Para reduzir exposição, use provedores de transcrição com política de retenção adequada e remova modelos que não forem mais necessários.
