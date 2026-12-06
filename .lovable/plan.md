# Formulários de movimentos adaptados ao telemóvel

## Problemas confirmados no código
- **Adicionar Vários** usa uma grelha com sete colunas e larguras fixas, demasiado larga para um ecrã de 360 px.
- **Adicionar Rápido** apresenta os campos numa linha da tabela, também com larguras fixas.
- **Novo/Editar Movimento** ocupa apenas 75% da largura do telemóvel, reduzindo o espaço disponível para preencher os campos.
- Os botões no topo de Movimentos estão numa única linha, sem adaptação para ecrãs estreitos.

## Alterações propostas
1. **Novo/Editar Movimento:** aproveitar a largura do telemóvel, permitir deslocação vertical e manter todos os campos e os botões Guardar/Cancelar acessíveis.
2. **Adicionar Vários:** mostrar cada movimento como um bloco com campos identificados, organizados verticalmente no telemóvel; manter a apresentação em linhas no computador. Adaptar também o pré-preenchimento e os botões finais.
3. **Adicionar Rápido:** apresentar um formulário vertical fora da tabela no telemóvel, mantendo a introdução em linha no computador.
4. **Duplicar Movimento:** ajustar a distribuição dos campos Data/Valor e os botões para evitar cortes em ecrãs pequenos e permitir deslocação vertical quando existirem muitas linhas.
5. **Acesso aos formulários:** reorganizar os botões e a data de atualização no topo para que caibam no ecrã.

## Comportamento preservado
- Não alterar valores, categorias, cartões, gravação ou regras de negócio.
- Manter os controlos para avançar/recuar dias, a propagação da data às linhas seguintes e a herança da data da última linha ao adicionar outra.
- Preservar as preferências de data e a apresentação atual no computador.

## Verificação
- Experimentar os quatro formulários a 360 × 602 px e num telemóvel mais largo, incluindo listas de opções e várias linhas.
- Confirmar que os campos não ficam cortados nem exigem deslocação horizontal, e que os botões continuam acessíveis.
- Com uma conta de teste, criar movimentos e confirmar que aparecem na lista; verificar também o funcionamento no computador.

## Detalhes técnicos
Limitar as alterações à apresentação em `MovimentosPage.tsx`, `BulkAddDialog.tsx` e `DuplicateDialog.tsx`. Aplicar os ajustes de largura e altura localmente, sem alterar os formulários das restantes páginas nem os componentes partilhados de toda a aplicação.
